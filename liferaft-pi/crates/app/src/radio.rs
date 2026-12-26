//! The part that looks after LoRa radios at the USB sockets.
//!
//! It finds out what is plugged in, keeps copies, writes new software and
//! passes on messages. It has a user of its own, with access to the USB
//! sockets and to its own folder. The dashboard and the screen send it
//! requests, and it never starts a change by itself. What it says over the air
//! without being told each time is in [`air`], [`group`] and [`repeat`].

pub mod air;
pub mod gadget;
mod group;
pub mod hardware;
mod job;
mod loader;
mod messages;
pub mod pretend;
mod repeat;
mod rom;
mod talk;
#[cfg(test)]
pub mod tests;
pub mod usb;
#[cfg(test)]
mod wired;

use air::{Air, OnAir, Voice};
use hardware::{Hardware, Plugged, Port};
use job::{Order, Worker, drive_found};
use liferaft_core::bands::Band;
use liferaft_core::chat::{Channel, Person, Store, Traffic};
use liferaft_core::control::{Caller, Secret, Status};
use liferaft_core::health;
use liferaft_core::keep;
use liferaft_core::radio::{Chip, Firmware, Found, Kept, Library, Plan, Running, Saved, Source, Stop, Way};
use liferaft_core::radios::{
    Answer, Ask, Door, First, Job, LATELY, Link, No, Offer, Proposal, Seen, Signs, Silence, State, Step, Stock, Then,
    Unfinished, View, Work,
};
use liferaft_core::repeat::Repeat;
use liferaft_core::roll::Roll;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use talk::{Settings, Talk, Tuned};

/// What always stays free on the memory card.
const ROOM: u64 = 200_000_000;
/// How long to wait for the device part when something depends on what it
/// says, and when the next look can ask again.
const LONG: Duration = Duration::from_secs(120);
const SOON: Duration = Duration::from_secs(5);

/// What the dashboard needs to reach this part.
#[derive(Clone)]
pub enum Line {
    Here(Arc<Radios>),
    Socket(PathBuf),
    /// As the hub's own screen reaches it.
    #[cfg(test)]
    Screen(Arc<Radios>),
}

impl Line {
    pub fn ask(&self, ask: Ask) -> Answer {
        match self {
            #[cfg(test)]
            Line::Screen(radios) => radios.answer_to(Caller::Screen, ask),
            Line::Here(radios) => radios.answer(ask),
            Line::Socket(path) => crate::line::call(path, &ask, Duration::from_secs(60)).unwrap_or_else(|e| {
                eprintln!("the radio part did not answer: {e}");
                Answer::No { why: No::Silent }
            }),
        }
    }

    /// For somebody who asks every few seconds, and can do without an answer.
    pub fn glance(&self, ask: &Ask) -> Answer {
        match self {
            #[cfg(test)]
            Line::Screen(radios) => radios.answer_to(Caller::Screen, ask.clone()),
            Line::Here(radios) => radios.answer(ask.clone()),
            Line::Socket(path) => {
                crate::line::call(path, ask, Duration::from_secs(5)).unwrap_or(Answer::No { why: No::Silent })
            }
        }
    }

    pub async fn ask_from_page(&self, ask: Ask) -> Answer {
        let line = self.clone();
        tokio::task::spawn_blocking(move || line.ask(ask)).await.unwrap_or(Answer::No { why: No::Silent })
    }
}

/// Answers the dashboard and the screen until the program ends.
pub fn listen(radios: Arc<Radios>, path: &Path) -> io::Result<()> {
    let answer = move |who: Caller, line: &str| {
        let ask: Ask = serde_json::from_str(line).ok()?;
        serde_json::to_vec(&radios.answer_to(who, ask)).ok()
    };
    crate::line::open(path, Arc::new(answer))
}

/// Waits until no radio is half written. The hub asks this before it shuts
/// down.
pub fn wait(path: &Path) {
    let line = Line::Socket(path.into());
    while let Answer::View(view) = line.ask(Ask::View) {
        if !view.job.is_some_and(|j| j.end.is_none() && !j.harmless) {
            break;
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// The line to one radio. One at a time can use it, and whoever listens gives
/// way to work.
#[derive(Default)]
struct Wire {
    lock: Mutex<()>,
    wanted: AtomicUsize,
}

impl Wire {
    fn take(&self) -> MutexGuard<'_, ()> {
        self.wanted.fetch_add(1, Ordering::SeqCst);
        let guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        self.wanted.fetch_sub(1, Ordering::SeqCst);
        guard
    }

    fn wanted(&self) -> bool {
        self.wanted.load(Ordering::SeqCst) > 0
    }
}

struct Radio {
    plugged: Plugged,
    state: State,
    name: Option<String>,
    running: Option<Running>,
    found: Option<Found>,
    tuned: Option<Tuned>,
    /// Its own number, if it can be used for messages.
    id: Option<String>,
    channels: Vec<Channel>,
    /// What others need to join each of the channels.
    links: Vec<Option<Secret>>,
    card: Option<String>,
    /// Another channel fits in.
    places: bool,
    people: Vec<Person>,
    /// Bytes that fit into a text for a channel, and into one for a person.
    room: (usize, usize),
    /// How it didn't answer, if it didn't.
    silence: Option<Silence>,
    /// When it last said something that the hub understood.
    answered: Option<i64>,
    /// It answered everything that the hub asked.
    whole: bool,
    sends: Option<bool>,
    speed: Option<String>,
    /// How the line for messages is, if the owner uses it.
    link: Link,
    /// Somebody looks after its messages.
    carried: bool,
    /// Goes to them.
    errands: Option<Sender<Errand>>,
    /// The line failed. Nobody opens it again before that.
    rest: Option<Instant>,
    /// The number it was used under before a job. What is on it now takes its
    /// place.
    follows: Option<String>,
    wire: Arc<Wire>,
    /// Since when nothing is in the socket. Radios leave for a moment when
    /// they restart.
    gone: Option<Instant>,
    /// How long it was away the last time.
    gap: Duration,
}

impl Radio {
    fn new(plugged: Plugged) -> Radio {
        Radio {
            state: if plugged.drive.is_some() { State::Drive } else { State::Unasked },
            plugged,
            name: None,
            running: None,
            found: None,
            tuned: None,
            id: None,
            channels: vec![],
            links: vec![],
            card: None,
            places: false,
            people: vec![],
            room: (0, 0),
            silence: None,
            answered: None,
            whole: false,
            sends: None,
            speed: None,
            link: Link::Opening,
            carried: false,
            errands: None,
            rest: None,
            follows: None,
            wire: Arc::default(),
            gone: None,
            gap: Duration::ZERO,
        }
    }

    fn label(&self) -> String {
        let board = self.running.as_ref().and_then(|r| r.board.clone());
        self.name.clone().or(board).unwrap_or_else(|| self.plugged.name.clone())
    }

    fn signs(&self, texts: Traffic, now: i64) -> Signs {
        // A clock that is ahead proves nothing.
        let heard: Vec<i64> = self.people.iter().filter_map(|p| p.heard).filter(|at| *at <= now + 60).collect();
        Signs {
            silence: self.silence.filter(|_| self.state == State::Quiet),
            answered: self.answered,
            whole: self.whole,
            sends: self.sends,
            speed: self.speed.clone(),
            others: self.people.len(),
            near: heard.iter().filter(|at| now - **at <= LATELY).count(),
            heard: heard.into_iter().max().max(texts.came),
            texts,
        }
    }

    /// Its line stayed closed, which can pass.
    fn may_open_later(&self) -> bool {
        let closed = matches!(self.silence, Some(Silence::Denied | Silence::Taken | Silence::Broken));
        closed && self.state == State::Quiet && self.rest.is_none_or(|until| until <= Instant::now())
    }
}

/// Remembers what comes over a line, for a radio that nobody understands.
struct Ear {
    port: Box<dyn Port>,
    heard: Arc<Mutex<Vec<u8>>>,
}

/// More than any chip says while it starts.
const MOST_HEARD: usize = 4096;

impl Port for Ear {
    fn hear(&mut self, wait: Duration) -> io::Result<Vec<u8>> {
        let bytes = self.port.hear(wait)?;
        let mut heard = self.heard.lock().unwrap_or_else(|e| e.into_inner());
        let room = MOST_HEARD.saturating_sub(heard.len()).min(bytes.len());
        heard.extend(&bytes[..room]);
        Ok(bytes)
    }

    fn say(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.port.say(bytes)
    }
}

/// Something for the radio itself to do, over a line that is open already.
struct Errand {
    what: messages::What,
    answer: Sender<Result<(), No>>,
}

/// What has to survive a power cut.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Notes {
    unfinished: Vec<Unfinished>,
    /// The radios that the owner uses for messages, by their own numbers.
    used: BTreeSet<String>,
    /// The owner doesn't want messages on the hub's own screen at all, not even
    /// with the password.
    no_screen_messages: bool,
    /// What the hub may say over them by itself.
    air: BTreeMap<String, OnAir>,
    /// The people whom the owner asks whether they are OK.
    roll: Roll,
    /// The announcements that go out again and again.
    repeats: Vec<Repeat>,
}

#[derive(Default)]
struct Inner {
    radios: BTreeMap<String, Radio>,
    /// When the radios that aren't plugged in any more last answered, by their
    /// own numbers.
    contact: BTreeMap<String, i64>,
    job: Option<Job>,
    copies: Vec<Kept>,
    notes: Notes,
    /// Whether messages are open on the hub's own screen.
    door: Door,
    /// The part of the air that is meant for radios like these where the hub
    /// is, once the owner has said that. Looked up every few seconds.
    here: Option<&'static Band>,
}

impl Inner {
    /// Whether a radio is set up for the air around here. `None` if it doesn't
    /// say, or if nobody has said where the hub is.
    fn region(&self, radio: &Radio) -> Option<bool> {
        radio.tuned?.fits(self.here)
    }
}

/// Asks the device part how things are, and waits this long for an answer.
type Hub = Box<dyn Fn(Duration) -> Option<Status> + Send + Sync>;
/// Seconds since 1970.
type Now = Box<dyn Fn() -> i64 + Send + Sync>;

pub struct Radios {
    hardware: Box<dyn Hardware>,
    library: Option<Library>,
    folder: PathBuf,
    hub: Hub,
    voice: Voice,
    now: Now,
    inner: Mutex<Inner>,
    /// Never locked together with `inner`.
    store: Mutex<Store>,
    /// Never locked by somebody who holds one of these two.
    air: Mutex<Air>,
    stop: AtomicBool,
}

impl Radios {
    pub fn open(
        hardware: Box<dyn Hardware>,
        library: Option<Library>,
        folder: &Path,
        hub: Hub,
        voice: Voice,
        now: impl Fn() -> i64 + Send + Sync + 'static,
    ) -> io::Result<Radios> {
        std::fs::create_dir_all(folder.join("copies"))?;
        let notes: Notes = keep::load_json(&folder.join("notes.json"))?.into_option().unwrap_or_default();
        let store = Store::open(&folder.join("messages")).with_pace(hardware.second());
        let here = voice.site().content.locale.band();
        let radios = Radios {
            hardware,
            library,
            folder: folder.into(),
            hub,
            voice,
            now: Box::new(now),
            air: Mutex::new(Air::new(&notes.roll)),
            inner: Mutex::new(Inner { notes, here, ..Inner::default() }),
            store: Mutex::new(store),
            stop: AtomicBool::new(false),
        };
        radios.read_copies();
        Ok(radios)
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        // Nothing in here is ever half changed.
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn library(&self) -> Option<&Library> {
        self.library.as_ref()
    }

    fn here(&self) -> Option<&'static Band> {
        self.voice.site().content.locale.band()
    }

    /// The dashboard may do everything. The screen gets messages only while the
    /// password has opened them, no matter what it asks for or shows.
    pub fn answer_to(self: &Arc<Self>, who: Caller, ask: Ask) -> Answer {
        let open = || self.lock().door.is_open(Instant::now());
        match (who, &ask) {
            (Caller::Dashboard | Caller::Device, _) | (Caller::Screen, Ask::ScreenLock) => self.answer(ask),
            (Caller::Screen, Ask::View) if !open() => match self.answer(ask) {
                Answer::View(view) => Answer::View(Box::new(view.for_a_stranger())),
                other => other,
            },
            (Caller::Screen, ask_of) if (ask_of.for_the_screen() || *ask_of == Ask::ScreenStay) && open() => {
                self.answer(ask)
            }
            _ => Answer::No { why: No::NotYours },
        }
    }

    /// `false` if the card didn't take them.
    fn save_notes(&self, inner: &Inner) -> bool {
        let saved = keep::save_json(&self.folder.join("notes.json"), &inner.notes, true);
        saved.inspect_err(|e| eprintln!("a note could not be saved: {e}")).is_ok()
    }

    // --------------------------------------------------------- the sockets

    /// Looks at the USB sockets and gets to know what is new there. Runs
    /// every few seconds.
    pub fn look(self: &Arc<Self>) {
        let all = self.hardware.plugged();
        let (second, here) = (self.hardware.second(), self.here());
        let mut greet = Vec::new();
        {
            let mut inner = self.lock();
            inner.here = here;
            for plugged in all.iter() {
                let new = Radio::new(plugged.clone());
                let radio = match inner.radios.get_mut(&plugged.at) {
                    // Another make means another device.
                    Some(old) if old.plugged.maker == plugged.maker || old.state == State::Busy => old,
                    _ => {
                        inner.radios.insert(plugged.at.clone(), new);
                        inner.radios.get_mut(&plugged.at).expect("just put there")
                    }
                };
                if let Some(since) = radio.gone.take() {
                    radio.gap = since.elapsed();
                }
                let same = (radio.plugged.turn, &radio.plugged.line, &radio.plugged.drive)
                    == (plugged.turn, &plugged.line, &plugged.drive);
                radio.plugged = plugged.clone();
                if radio.state == State::Busy {
                    continue;
                }
                if !same {
                    radio.state = if plugged.drive.is_some() { State::Drive } else { State::Unasked };
                }
                let new = radio.state == State::Unasked && plugged.likely();
                if (new || radio.may_open_later()) && plugged.line.is_some() {
                    radio.state = State::Asking;
                    greet.push(plugged.at.clone());
                }
            }
            for radio in inner.radios.values_mut().filter(|r| !all.iter().any(|p| p.at == r.plugged.at)) {
                radio.gone.get_or_insert_with(Instant::now);
            }
            let Inner { radios, contact, .. } = &mut *inner;
            radios.retain(|_, r| {
                let stays = r.state == State::Busy || r.gone.is_none_or(|g| g.elapsed() < second * 10);
                if !stays && let (Some(id), Some(at)) = (&r.id, r.answered) {
                    contact.insert(id.clone(), at);
                }
                stays
            });
        }
        for at in greet {
            self.spawn("greet", move |radios| radios.greet(&at));
        }
        self.connect();
        self.speak();
        self.say_again();
    }

    fn spawn(self: &Arc<Self>, name: &str, work: impl FnOnce(Arc<Radios>) + Send + 'static) {
        let radios = Arc::clone(self);
        if let Err(e) = std::thread::Builder::new().name(name.into()).spawn(move || work(radios)) {
            eprintln!("no room for more work: {e}");
        }
    }

    /// Asks a radio who it is.
    fn greet(&self, at: &str) {
        let Some((plugged, wire)) = self.lock().radios.get(at).map(|r| (r.plugged.clone(), Arc::clone(&r.wire))) else {
            return;
        };
        let guard = wire.take();
        // A radio that was just plugged in is still starting.
        let go_on = || !wire.wanted();
        let second = self.hardware.second();
        let heard = Arc::new(Mutex::new(Vec::new()));
        let line = self.hardware.line(&plugged).map(|port| Box::new(Ear { port, heard: Arc::clone(&heard) }));
        let mut talk = line.and_then(|port| Talk::start(port, second, 12, &go_on));
        if let Ok(Some(talk)) = &mut talk {
            self.keep(talk);
        }
        let mut inner = self.lock();
        let Some(radio) = inner.radios.get_mut(at).filter(|r| r.state == State::Asking) else { return };
        match talk {
            Ok(Some(talk)) => {
                radio.state = State::Known;
                self.remember(radio, &talk);
                self.follow(&mut inner, at);
                inner.radios.get_mut(at).into_iter().for_each(|r| r.follows = None);
            }
            // Somebody else needed the line. The next look asks again.
            _ if wire.wanted() => radio.state = State::Unasked,
            Ok(None) => {
                let silence = Silence::of(&heard.lock().unwrap_or_else(|e| e.into_inner()));
                (radio.state, radio.silence) = (State::Quiet, Some(silence));
            }
            Err(e) => {
                eprintln!("a line at a USB socket: {e}");
                let silence = match e.kind() {
                    io::ErrorKind::PermissionDenied => Silence::Denied,
                    io::ErrorKind::ResourceBusy => Silence::Taken,
                    _ => Silence::Broken,
                };
                (radio.state, radio.silence) = (State::Quiet, Some(silence));
                radio.rest = Some(Instant::now() + second * 30);
            }
        }
        drop(guard);
    }

    fn remember(&self, radio: &mut Radio, talk: &Talk) {
        let running = talk.running();
        (radio.name, radio.tuned) = (talk.name(), talk.tuned());
        (radio.id, radio.channels, radio.people) = (talk.id(), talk.channels(), talk.people());
        radio.links = radio.channels.iter().map(|c| talk.link(&c.chat).map(Secret)).collect();
        (radio.card, radio.places) = (talk.card(), talk.has_place());
        radio.room = (talk.room(""), talk.room("p"));
        (radio.whole, radio.sends, radio.speed) = (talk.is_whole(), talk.may_send(), talk.speed());
        (radio.silence, radio.answered) = (None, Some((self.now)()));
        if let Some(found) = &mut radio.found {
            found.running = Some(running.clone());
        } else if let Some(chip) = self.chip_of(&radio.plugged, Some(&running))
            && chip.way() == Way::Drive
        {
            radio.found = Some(drive_found(&radio.plugged, chip, None, Some(running.clone())));
        }
        radio.running = Some(running);
    }

    /// The chip, if anything tells it for certain.
    fn chip_of(&self, plugged: &Plugged, running: Option<&Running>) -> Option<Chip> {
        let library = self.library()?;
        let named = running.and_then(|r| library.named(r)).and_then(|b| library.boards.get(&b)).map(|b| b.chip);
        named.or(match plugged.maker {
            // This maker of loaders only made them for one chip with radio.
            0x239A => Some(Chip::Nrf52840),
            _ => None,
        })
    }

    fn chip(&self, at: &str, running: Option<&Running>) -> Option<Chip> {
        let inner = self.lock();
        let radio = inner.radios.get(at)?;
        radio.found.as_ref().map(|f| f.chip).or_else(|| self.chip_of(&radio.plugged, running))
    }

    /// How this radio takes new software, as far as anybody can tell.
    fn way(&self, at: &str, running: Option<&Running>) -> Option<Way> {
        if let Some(chip) = self.chip(at, running) {
            return Some(chip.way());
        }
        way_by_usb(&self.lock().radios.get(at)?.plugged)
    }

    fn gap(&self, at: &str) -> Duration {
        self.lock().radios.get(at).map_or(Duration::MAX, |r| r.gap)
    }

    fn name_of(&self, at: &str) -> String {
        self.lock().radios.get(at).map(Radio::label).unwrap_or_default()
    }

    /// The owner uses this radio for messages, and still does with whatever a
    /// job has put on it.
    fn follow(&self, inner: &mut Inner, at: &str) {
        let Some(radio) = inner.radios.get_mut(at) else { return };
        let (Some(old), Some(new)) = (radio.follows.clone(), radio.id.clone()) else { return };
        if old != new {
            radio.follows = Some(new.clone());
            inner.notes.used.remove(&old);
            inner.notes.used.insert(new.clone());
            if let Some(on) = inner.notes.air.remove(&old) {
                let same = firmware_of(&old) == firmware_of(&new);
                inner.notes.air.insert(new, if same { on } else { on.without_anybody() });
            }
            self.save_notes(inner);
        }
    }

    /// A job has talked to it, so nobody has to ask it again.
    fn met(&self, plugged: &Plugged, talk: &Talk) {
        let mut inner = self.lock();
        if let Some(radio) = inner.radios.get_mut(&plugged.at) {
            radio.plugged = plugged.clone();
            self.remember(radio, talk);
            self.follow(&mut inner, &plugged.at);
        }
    }

    /// What was on it is gone from here on.
    fn replaced(&self, at: &str) {
        if let Some(radio) = self.lock().radios.get_mut(at) {
            (radio.name, radio.running, radio.tuned) = (None, None, None);
            (radio.channels, radio.people, radio.links) = (vec![], vec![], vec![]);
            (radio.whole, radio.sends, radio.speed) = (false, None, None);
            radio.found.iter_mut().for_each(|f| f.running = None);
        }
    }

    /// A job has seen the chip itself.
    fn looked(&self, at: &str, found: Found) {
        if let Some(radio) = self.lock().radios.get_mut(at) {
            radio.found = Some(found);
        }
    }

    // --------------------------------------------------------------- copies

    fn read_copies(&self) {
        let mut copies: Vec<Kept> = Vec::new();
        for entry in std::fs::read_dir(self.folder.join("copies")).into_iter().flatten().flatten() {
            let about = std::fs::read(entry.path().join("about.json")).ok();
            match about.and_then(|t| serde_json::from_slice::<Kept>(&t).ok()) {
                Some(kept) if entry.file_name().to_str() == Some(&kept.key) => copies.push(kept),
                // Cut off while it was made. It never counted.
                _ => drop(std::fs::remove_dir_all(entry.path())),
            }
        }
        copies.sort_by_key(|k| std::cmp::Reverse((k.made, k.key.clone())));
        self.lock().copies = copies;
    }

    fn free(&self) -> u64 {
        rustix::fs::statvfs(&self.folder).map_or(0, |s| s.f_bavail * s.f_frsize)
    }

    /// A place for a new copy. It counts once `done` was called.
    fn new_copy(self: &Arc<Self>, bytes: u64) -> io::Result<NewCopy> {
        if self.free() < bytes + ROOM {
            return Err(io::Error::other("the memory card is full"));
        }
        let made = (self.now)();
        let key = format!("{made:x}-{}", liferaft_core::hex(&liferaft_core::random::<3>()));
        let path = self.folder.join("copies").join(&key);
        std::fs::create_dir(&path)?;
        Ok(NewCopy { radios: Arc::clone(self), key, path, made, done: false })
    }

    fn copy(&self, key: &str) -> Option<Kept> {
        self.lock().copies.iter().find(|k| k.key == key).cloned()
    }

    fn file_of(&self, kept: &Kept, saved: &Saved) -> PathBuf {
        self.folder.join("copies").join(&kept.key).join(&saved.file)
    }

    /// The file of a copy, after making sure that it is still whole.
    fn checked(&self, kept: &Kept, saved: &Saved) -> Result<PathBuf, Stop> {
        let path = self.file_of(kept, saved);
        let whole = || -> io::Result<bool> {
            let mut file = std::fs::File::open(&path)?;
            let (mut hash, mut piece, mut bytes) = (Sha256::new(), vec![0; 1 << 20], 0u64);
            loop {
                match file.read(&mut piece)? {
                    0 => break,
                    n => {
                        hash.update(&piece[..n]);
                        bytes += n as u64;
                    }
                }
            }
            Ok(bytes == saved.bytes && liferaft_core::hex(&hash.finalize()) == saved.sha256)
        };
        if whole().unwrap_or(false) { Ok(path) } else { Err(Stop::BadCopy) }
    }

    fn settings_of(&self, kept: &Kept) -> Option<Settings> {
        let path = self.checked(kept, kept.settings.as_ref()?).ok()?;
        Settings::read(&std::fs::read(path).ok()?)
    }

    fn note_unfinished(&self, note: Unfinished) -> io::Result<()> {
        let mut inner = self.lock();
        // Of several cut-off tries, the first copy is the one that counts:
        // the later ones already show a half written radio.
        let first = inner.notes.unfinished.iter().find(|u| u.id == note.id).cloned();
        let note = match first {
            Some(old) => Unfinished { copy: old.copy.or(note.copy), name: old.name, found: old.found, ..note },
            None => note,
        };
        inner.notes.unfinished.retain(|u| u.id != note.id);
        inner.notes.unfinished.push(note);
        keep::save_json(&self.folder.join("notes.json"), &inner.notes, true)
    }

    fn note_finished(&self, id: &str) {
        let mut inner = self.lock();
        inner.notes.unfinished.retain(|u| u.id != id);
        self.save_notes(&inner);
    }

    // ----------------------------------------------------------------- jobs

    fn job(&self, change: impl FnOnce(&mut Job)) {
        if let Some(job) = &mut self.lock().job {
            change(job);
        }
    }

    fn stopping(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
    }

    fn start(self: &Arc<Self>, at: &str, work: Work, order: Order) -> Result<(), No> {
        // The answer takes a moment, so it is fetched before anything is locked.
        let hub = (self.hub)(LONG);
        if let Some(status) = &hub {
            if !health::lasts(&status.health) {
                return Err(No::Battery);
            }
            if status.updates.as_ref().is_some_and(|u| u.on_trial) {
                return Err(No::Trial);
            }
        }
        if self.free() < ROOM {
            return Err(No::Full);
        }
        let mut inner = self.lock();
        if inner.job.as_ref().is_some_and(|j| j.end.is_none()) {
            return Err(No::Busy);
        }
        let Inner { radios, notes, .. } = &mut *inner;
        let radio = radios.get_mut(at).filter(|r| r.gone.is_none()).ok_or(No::Gone)?;
        radio.state = State::Busy;
        radio.follows = radio.id.clone().filter(|id| notes.used.contains(id)).or(radio.follows.take());
        let (name, wire) = (radio.label(), Arc::clone(&radio.wire));
        self.stop.store(false, Ordering::SeqCst);
        inner.job =
            Some(Job { radio: at.into(), name, work, step: Step::Settings, percent: None, harmless: true, end: None });
        drop(inner);
        let at = at.to_string();
        self.spawn("radio job", move |radios| {
            let guard = wire.take();
            let work = std::panic::AssertUnwindSafe(|| Worker::new(Arc::clone(&radios), &at).run(order));
            let (end, met) = std::panic::catch_unwind(work).unwrap_or_else(|_| {
                let changed = !radios.lock().job.as_ref().is_some_and(|j| j.harmless);
                let why = liferaft_core::radios::Trouble::Storage;
                (liferaft_core::radios::End::Failed { why, changed, copy: None }, false)
            });
            drop(guard);
            let mut inner = radios.lock();
            if let Some(job) = &mut inner.job {
                (job.end, job.percent) = (Some(end), None);
            }
            match inner.radios.get_mut(&at) {
                Some(radio) if met => (radio.state, radio.follows) = (State::Known, None),
                // The next look gets to know it again.
                Some(radio) => {
                    radio.state = State::Unasked;
                    radio.gone.get_or_insert_with(Instant::now);
                }
                None => {}
            }
        });
        Ok(())
    }

    // -------------------------------------------------------------- requests

    pub fn answer(self: &Arc<Self>, ask: Ask) -> Answer {
        match self.try_answer(ask) {
            Ok(answer) => answer,
            Err(why) => Answer::No { why },
        }
    }

    fn try_answer(self: &Arc<Self>, ask: Ask) -> Result<Answer, No> {
        match ask {
            Ask::View => return Ok(Answer::View(Box::new(self.view()))),
            Ask::Greet { radio } => {
                let mut inner = self.lock();
                let known = inner.radios.get_mut(&radio).filter(|r| r.gone.is_none()).ok_or(No::Gone)?;
                if known.state == State::Busy {
                    return Err(No::Busy);
                }
                if known.plugged.line.is_some() && known.state != State::Asking {
                    known.state = State::Asking;
                    drop(inner);
                    self.spawn("greet", move |radios| radios.greet(&radio));
                }
            }
            Ask::Inspect { radio } => self.start(&radio, Work::Inspect, Order::Inspect)?,
            Ask::Save { radio } => self.start(&radio, Work::Save, Order::Save)?,
            Ask::SaveSettings { radio } => self.start(&radio, Work::Save, Order::SaveSettings)?,
            Ask::ScreenMessages { on } => {
                let mut inner = self.lock();
                let before = std::mem::replace(&mut inner.notes.no_screen_messages, !on);
                if !self.save_notes(&inner) {
                    inner.notes.no_screen_messages = before;
                    return Err(No::Full);
                }
                inner.door.lock();
            }
            Ask::ScreenOpen => {
                let mut inner = self.lock();
                if inner.notes.no_screen_messages {
                    return Err(No::NotYours);
                }
                inner.door.open(Instant::now());
            }
            Ask::ScreenStay => self.lock().door.stay(Instant::now()),
            Ask::ScreenLock => self.lock().door.lock(),
            Ask::Boards { radio } => {
                let library = self.library().ok_or(No::NoLibrary)?;
                let (plugged, running, found) = self.about(&radio)?;
                let boards = match found {
                    Some(found) => library.boards(&found),
                    None => library.any_boards(way_by_usb(&plugged), running.as_ref()),
                };
                return Ok(Answer::Boards { boards });
            }
            Ask::Images { radio, board } => {
                let found = self.found_as(&radio, &board)?;
                let library = self.library().ok_or(No::NoLibrary)?;
                let images = library.images_for(&board, &found).map(Offer::from).collect();
                return Ok(Answer::Images { images });
            }
            Ask::Plan { radio, board, image } => {
                let plan = self.plan(&radio, &board, &image)?;
                return Ok(Answer::Plan(Box::new(self.proposal(&plan))));
            }
            Ask::PlanBack { radio, copy } => {
                let plan = self.plan_back(&radio, &copy)?;
                return Ok(Answer::Plan(Box::new(self.proposal(&plan))));
            }
            Ask::Write { radio, board, image, typed, lose, then } => {
                let agreed = Box::new(self.plan(&radio, &board, &image)?.agree(&typed, lose)?);
                let Source::Library(image) = agreed.source() else { return Err(No::NoLibrary) };
                self.check_then(&then, image.firmware, image.role)?;
                self.start(&radio, Work::Write, Order::Change { agreed, then })?;
            }
            Ask::Back { radio, copy, typed, lose } => {
                let agreed = Box::new(self.plan_back(&radio, &copy)?.agree(&typed, lose)?);
                self.start(&radio, Work::Back, Order::Change { agreed, then: Then::Nothing })?;
            }
            Ask::SetUp { radio, first } => {
                let (_, running, _) = self.about(&radio)?;
                let running = running.ok_or(No::Silent)?;
                self.check_first(&first, running.firmware, running.role)?;
                self.start(&radio, Work::SetUp, Order::SetUp { first })?;
            }
            Ask::Cancel => {
                let inner = self.lock();
                if !inner.job.as_ref().is_some_and(|j| j.end.is_none() && j.harmless) {
                    return Err(No::Late);
                }
                self.stop.store(true, Ordering::SeqCst);
            }
            Ask::Noted => {
                let mut inner = self.lock();
                if inner.job.as_ref().is_some_and(|j| j.end.is_some()) {
                    inner.job = None;
                }
            }
            Ask::Forget { copy } => self.forget(&copy)?,
            about_messages => return self.about_messages(about_messages),
        }
        Ok(Answer::Done)
    }

    fn view(&self) -> View {
        let (unread, newest, traffic) = {
            let store = self.store();
            (store.unread(), store.newest(), store.traffic())
        };
        let (usb, now) = (self.hardware.sockets(), (self.now)());
        let inner = self.lock();
        let seen = |r: &Radio| Seen {
            at: r.plugged.at.clone(),
            usb: r.plugged.name.clone(),
            state: r.state,
            name: r.name.clone(),
            running: r.running.clone(),
            found: r.found.clone(),
            way: r.found.as_ref().map(|f| f.chip.way()).or(way_by_usb(&r.plugged)),
            board: r.running.as_ref().and_then(|run| {
                let library = self.library()?;
                Some(library.boards.get(&library.named(run)?)?.name.clone())
            }),
            channels: r.channels.clone(),
            region: inner.region(r),
            id: r.id.clone().filter(|_| r.state == State::Known),
            link: inner.link(r),
            room: r.room.0,
            signs: r.signs(r.id.as_ref().and_then(|id| traffic.get(id)).copied().unwrap_or_default(), now),
        };
        let busy = inner.job.as_ref().filter(|j| j.end.is_none()).map(|j| j.radio.as_str());
        let there = |r: &&Radio| r.gone.is_none() || busy == Some(&r.plugged.at);
        let version = |library: &Library, firmware: Firmware| {
            library.images.iter().find(|i| i.firmware == firmware).map(|i| i.version.clone()).unwrap_or_default()
        };
        View {
            radios: inner.radios.values().filter(there).map(seen).collect(),
            job: inner.job.clone(),
            copies: inner.copies.clone(),
            unread,
            newest,
            group: inner.notes.roll.tally(),
            usb,
            now,
            screen_messages: !inner.notes.no_screen_messages,
            screen_open: inner.door.is_open(Instant::now()),
            unfinished: inner.notes.unfinished.clone(),
            stock: self.library().map(|l| Stock {
                boards: l.boards.len(),
                meshtastic: version(l, Firmware::Meshtastic),
                meshcore: version(l, Firmware::MeshCore),
            }),
        }
    }

    fn about(&self, at: &str) -> Result<(Plugged, Option<Running>, Option<Found>), No> {
        let inner = self.lock();
        let radio = inner.radios.get(at).filter(|r| r.gone.is_none()).ok_or(No::Gone)?;
        Ok((radio.plugged.clone(), radio.running.clone(), radio.found.clone()))
    }

    /// What is known about a radio, taking the owner's word for the board. The
    /// chip is asked again before anything is written.
    fn found_as(&self, at: &str, board: &str) -> Result<Found, No> {
        let (plugged, running, found) = self.about(at)?;
        if let Some(found) = found {
            return Ok(found);
        }
        let library = self.library().ok_or(No::NoLibrary)?;
        let chip = library.boards.get(board).ok_or(Stop::WrongBoard)?.chip;
        if way_by_usb(&plugged).is_some_and(|way| way != chip.way()) {
            return Err(Stop::WrongBoard.into());
        }
        Ok(drive_found(&plugged, chip, None, running))
    }

    fn plan(&self, at: &str, board: &str, image: &str) -> Result<Plan, No> {
        let found = self.found_as(at, board)?;
        Ok(Plan::new(self.library().ok_or(No::NoLibrary)?, &found, board, image)?)
    }

    fn plan_back(&self, at: &str, copy: &str) -> Result<Plan, No> {
        let (plugged, running, found) = self.about(at)?;
        let kept = self.copy(copy).ok_or(No::NoCopy)?;
        let found = match found {
            Some(found) => found,
            None if kept.found.chip.way() == Way::Drive => drive_found(&plugged, kept.found.chip, None, running),
            None => return Err(Stop::LookFirst.into()),
        };
        Ok(Plan::back(&found, &kept)?)
    }

    fn proposal(&self, plan: &Plan) -> Proposal {
        let library = self.library();
        let (offer, board, fits) = match plan.source() {
            Source::Library(image) => {
                let board = library.and_then(|l| l.boards.get(&image.board)).map(|b| b.name.clone());
                (Some(Offer::from(image)), board, Some((image.firmware, image.role)))
            }
            Source::Copy(_) => (None, None, None),
        };
        let running = plan.found().running.as_ref();
        let keeps = fits.is_some_and(|(firmware, role)| {
            running.is_some_and(|r| {
                let same_language = match (role, r.role) {
                    (_, None) => true,
                    (new, Some(old)) => language(new) == language(old),
                };
                r.firmware == firmware && same_language && language(role).is_some()
            })
        });
        let mut copies = Vec::new();
        if let Some((firmware, role)) = fits {
            let inner = self.lock();
            // A copy of only the settings may go by the radio's own number.
            let own = inner.radios.values().find(|r| r.found.as_ref().is_some_and(|f| f.id == plan.found().id));
            let own = own.and_then(|r| r.id.as_deref()).map(by_own_number);
            let same = |k: &Kept| k.found.id == plan.found().id || Some(&k.found.id) == own.as_ref();
            let list: Vec<Kept> = inner.copies.iter().filter(|k| same(k)).cloned().collect();
            drop(inner);
            for kept in &list {
                if self.settings_of(kept).is_some_and(|s| s.fit(firmware, role)) {
                    copies.push((kept.key.clone(), kept.made));
                }
            }
        }
        Proposal {
            offer,
            board,
            phrase: plan.phrase(),
            way: plan.found().chip.way(),
            clears: plan.clears(),
            keeps,
            copies,
        }
    }

    fn check_then(&self, then: &Then, firmware: Firmware, role: liferaft_core::radio::Role) -> Result<(), No> {
        match then {
            Then::First(first) => self.check_first(first, firmware, Some(role)),
            Then::Copy { key } => {
                let kept = self.copy(key).ok_or(No::NoCopy)?;
                let fits = self.settings_of(&kept).is_some_and(|s| s.fit(firmware, role));
                if fits { Ok(()) } else { Err(Stop::BadCopy.into()) }
            }
            Then::Keep | Then::Nothing => Ok(()),
        }
    }

    /// Whether a radio can begin with this.
    fn check_first(
        &self,
        first: &First,
        firmware: Firmware,
        role: Option<liferaft_core::radio::Role>,
    ) -> Result<(), No> {
        // Meshtastic would stay silent without a region.
        if firmware == Firmware::Meshtastic && self.here().is_none() {
            return Err(No::Region);
        }
        check_first(first, firmware, role)
    }

    fn forget(&self, key: &str) -> Result<(), No> {
        let mut inner = self.lock();
        if inner.job.as_ref().is_some_and(|j| j.end.is_none()) {
            return Err(No::Busy);
        }
        // The only way back for a radio that is half written.
        if inner.notes.unfinished.iter().any(|u| u.copy.as_deref() == Some(key)) {
            return Err(Stop::NoWayBack.into());
        }
        let before = inner.copies.len();
        inner.copies.retain(|k| k.key != key);
        if inner.copies.len() == before {
            return Err(No::NoCopy);
        }
        let _ = std::fs::remove_dir_all(self.folder.join("copies").join(key));
        Ok(())
    }
}

/// How a copy says whose it is when nobody has looked at the chip. Neither the
/// name nor the number of the USB chip would do: many radios share those, and a
/// copy has the keys of one radio in it.
pub fn by_own_number(id: &str) -> String {
    format!("radio {id}")
}

/// Which software gives itself numbers like this one.
fn firmware_of(id: &str) -> Firmware {
    if id.starts_with('c') { Firmware::MeshCore } else { Firmware::Meshtastic }
}

/// Which settings a program understands. `None` for one without a line.
fn language(role: liferaft_core::radio::Role) -> Option<u8> {
    use liferaft_core::radio::Role;
    match role {
        Role::Node => Some(0),
        Role::CompanionUsb => Some(1),
        Role::Repeater | Role::RoomServer => Some(2),
        Role::CompanionBluetooth => None,
    }
}

fn check_first(first: &First, firmware: Firmware, role: Option<liferaft_core::radio::Role>) -> Result<(), No> {
    use liferaft_core::radio::Role;
    let plain = |t: &str, most: usize| {
        let t = t.trim();
        (1..=most).contains(&t.len()) && !t.chars().any(char::is_control)
    };
    let most = if firmware == Firmware::Meshtastic { 36 } else { 31 };
    if !plain(&first.name, most) || (firmware == Firmware::Meshtastic && !plain(&first.short, 4)) {
        return Err(No::Name);
    }
    if matches!(role, Some(Role::Repeater | Role::RoomServer)) {
        let good = first.password.as_ref().is_some_and(|p| plain(&p.0, 15) && p.0.trim().len() >= 8);
        return if good { Ok(()) } else { Err(No::Password) };
    }
    Ok(())
}

/// How something with this USB number takes new software. The makers of whole
/// boards use both kinds of chips.
fn way_by_usb(plugged: &Plugged) -> Option<Way> {
    match plugged.maker {
        _ if plugged.bridge() || plugged.maker == 0x303A => Some(Way::Loader),
        _ if plugged.drive.is_some() => Some(Way::Drive),
        0x239A | 0x2E8A | 0x1915 => Some(Way::Drive),
        _ => None,
    }
}

/// A copy in the making.
struct NewCopy {
    radios: Arc<Radios>,
    key: String,
    path: PathBuf,
    made: i64,
    done: bool,
}

struct NewFile(std::fs::File);

impl NewFile {
    fn add(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.0.write_all(bytes)
    }

    fn finish(self) -> io::Result<()> {
        self.0.sync_all()
    }
}

impl NewCopy {
    fn file(&self, name: &str) -> io::Result<NewFile> {
        // The dashboard is in the group of the folder, and guests aren't.
        std::fs::File::create_new(self.path.join(name)).map(NewFile)
    }

    fn whole(&self, name: &str, bytes: &[u8]) -> io::Result<Saved> {
        let mut file = self.file(name)?;
        file.add(bytes)?;
        file.finish()?;
        let sha256 = liferaft_core::hex(&Sha256::digest(bytes));
        Ok(Saved { file: name.into(), bytes: bytes.len() as u64, sha256, blank: false })
    }

    fn done(
        mut self,
        name: Option<String>,
        found: &Found,
        memory: Option<Saved>,
        program: Option<Saved>,
        settings: Option<Saved>,
    ) -> io::Result<Kept> {
        let kept =
            Kept { key: self.key.clone(), made: self.made, name, found: found.clone(), memory, program, settings };
        self.whole("about.json", &serde_json::to_vec_pretty(&kept)?)?;
        std::fs::File::open(&self.path)?.sync_all()?;
        std::fs::File::open(self.radios.folder.join("copies"))?.sync_all()?;
        self.radios.lock().copies.insert(0, kept.clone());
        self.done = true;
        Ok(kept)
    }
}

impl Drop for NewCopy {
    fn drop(&mut self) {
        if !self.done {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}
