//! A conversation with a radio over its serial line, in the language that it
//! speaks: Meshtastic, MeshCore for apps, or MeshCore's lines for repeaters.

use super::hardware::Port;
use liferaft_core::bands::Band;
use liferaft_core::chat::{Channel, Event, Fate, Person, Why, clean_name, on_channel, person_in};
use liferaft_core::companion::{self, Air, Companion, LineReader, Repeater, Said};
use liferaft_core::control::Secret;
use liferaft_core::mesh::{self, Meshtastic};
use liferaft_core::radio::{Firmware, Role, Running};
use liferaft_core::radios::{First, No};
use serde::Serialize;
use std::io::{self, ErrorKind};
use std::time::{Duration, Instant};

/// Looks up now and then whether to go on.
pub type GoOn<'a> = &'a dyn Fn() -> bool;

enum Kind {
    Meshtastic(Box<Meshtastic>, mesh::Frames),
    Companion(Box<Companion>, companion::Frames),
    Repeater(Box<Repeater>, LineReader),
}

pub struct Talk {
    port: Box<dyn Port>,
    kind: Kind,
    /// How long a second is. Tests have short ones.
    second: Duration,
    /// When the radio was last asked for a sign of life.
    asked: Instant,
    /// The answer to that is still due.
    due: bool,
    /// It has said something since somebody last wanted to know.
    alive: bool,
    aside: Aside,
}

/// Where in the air a radio sends, as far as it says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tuned {
    /// Meshtastic knows its region by name, or has none yet.
    Region(bool),
    /// MeshCore only knows its frequency, in kilohertz.
    At(u32),
}

impl Tuned {
    /// Whether that is right around here. `None` if nobody has said where the
    /// hub is.
    pub fn fits(self, here: Option<&Band>) -> Option<bool> {
        match self {
            Tuned::Region(any) => Some(any),
            Tuned::At(frequency) => here.map(|band| band.holds(frequency)),
        }
    }
}

/// What came in while this waited for something else.
#[derive(Default)]
struct Aside {
    events: Vec<Event>,
    /// A MeshCore radio keeps messages until somebody asks for them.
    mail: bool,
    /// Keys of people about whom the radio knows something new.
    about: Vec<Vec<u8>>,
}

/// `None` if the radio didn't say anything that made sense.
type Unknown = Option<(Kind, Aside)>;

/// What a radio made of a text for the air.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Took {
    /// This conversation isn't there, or the text doesn't fit.
    Never,
    /// It is on its way. News about it come under this number. With a `wait`,
    /// the other radio confirms it within that time, or it hasn't got it.
    Sent {
        number: Option<u32>,
        wait: Option<Duration>,
    },
    Lost {
        number: Option<u32>,
        why: Why,
    },
}

impl Talk {
    /// Finds out which language a radio speaks and lets it tell everything
    /// about itself. `None` if nothing answers. A radio that has just been
    /// switched on needs a moment, so this asks again until `seconds` are up.
    pub fn start(mut port: Box<dyn Port>, second: Duration, seconds: u32, go_on: GoOn) -> io::Result<Option<Talk>> {
        let until = Instant::now() + second * seconds;
        while go_on() {
            let mut found = meshtastic(&mut *port, second, go_on)?;
            if found.is_none() && go_on() {
                found = companion(&mut *port, second)?;
            }
            if found.is_none() && go_on() {
                found = repeater(&mut *port, second)?;
            }
            if let Some((kind, aside)) = found {
                let asked = Instant::now();
                return Ok(Some(Talk { port, kind, second, asked, due: false, alive: true, aside }));
            }
            if Instant::now() > until {
                break;
            }
        }
        Ok(None)
    }

    pub fn running(&self) -> Running {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.running(),
            Kind::Companion(r, _) => r.running(),
            Kind::Repeater(r, _) => r.running(),
        }
    }

    pub fn name(&self) -> Option<String> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.name(),
            Kind::Companion(r, _) => r.name.clone(),
            Kind::Repeater(r, _) => r.name(),
        }
    }

    /// The name of this radio in the hub's files. `None` if it can't be used
    /// for messages.
    pub fn id(&self) -> Option<String> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.id(),
            Kind::Companion(r, _) => r.id(),
            Kind::Repeater(..) => None,
        }
    }

    pub fn channels(&self) -> Vec<Channel> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.channels(),
            Kind::Companion(r, _) => r.channels(),
            Kind::Repeater(..) => vec![],
        }
    }

    /// Everybody that the radio knows.
    pub fn people(&self) -> Vec<Person> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.people(),
            Kind::Companion(r, _) => r.people(),
            Kind::Repeater(..) => vec![],
        }
    }

    /// Bytes that fit into one text for a conversation.
    pub fn room(&self, chat: &str) -> usize {
        match &self.kind {
            Kind::Meshtastic(..) => mesh::LONGEST_TEXT,
            Kind::Companion(r, _) => r.room(chat),
            Kind::Repeater(..) => 0,
        }
    }

    /// What others need to join a channel.
    pub fn link(&self, chat: &str) -> Option<String> {
        match &self.kind {
            Kind::Meshtastic(r, _) => mesh::channel_link(r, chat),
            Kind::Companion(r, _) => companion::channel_link(r, chat),
            Kind::Repeater(..) => None,
        }
    }

    /// What the app on a phone needs to know this radio.
    pub fn card(&self) -> Option<String> {
        match &self.kind {
            Kind::Meshtastic(r, _) => mesh::card(r),
            Kind::Companion(r, _) => companion::card(r),
            Kind::Repeater(..) => None,
        }
    }

    /// Whether another channel fits in.
    pub fn has_place(&self) -> bool {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.free_place().is_some(),
            Kind::Companion(r, _) => r.free_place().is_some(),
            Kind::Repeater(..) => false,
        }
    }

    pub fn tuned(&self) -> Option<Tuned> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.told.map(|_| Tuned::Region(r.has_region())),
            Kind::Companion(r, _) => r.frequency().map(Tuned::At),
            Kind::Repeater(r, _) => r.frequency().map(Tuned::At),
        }
    }

    /// Its own switch for sending, if it has one and told how that stands.
    pub fn may_send(&self) -> Option<bool> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.may_send(),
            Kind::Companion(..) | Kind::Repeater(..) => None,
        }
    }

    /// What others have to set as well to hear it.
    pub fn speed(&self) -> Option<String> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.speed(),
            Kind::Companion(r, _) => r.speed(),
            Kind::Repeater(r, _) => r.speed(),
        }
    }

    /// Whether it answered everything that the hub asks a radio.
    pub fn is_whole(&self) -> bool {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.is_whole(),
            Kind::Companion(r, _) => r.is_whole(),
            Kind::Repeater(r, _) => r.is_whole(),
        }
    }

    /// Whether it has said anything since this was asked the last time.
    pub fn is_alive(&mut self) -> bool {
        std::mem::take(&mut self.alive)
    }

    pub fn settings(&self) -> Option<Settings> {
        match &self.kind {
            Kind::Meshtastic(r, _) => r.settings().map(Settings::Meshtastic),
            Kind::Companion(r, _) => r.settings().map(Settings::Companion),
            Kind::Repeater(r, _) => r.settings().map(Settings::Repeater),
        }
    }

    /// What to send for these settings. `None` if this radio speaks another
    /// language.
    pub fn orders(&self, settings: &Settings) -> Option<Vec<Vec<u8>>> {
        match (&self.kind, settings) {
            (Kind::Meshtastic(r, _), Settings::Meshtastic(s)) => s.put_back(r.number?),
            (Kind::Companion(..), Settings::Companion(s)) => s.put_back(),
            (Kind::Repeater(..), Settings::Repeater(s)) => Some(s.put_back()),
            _ => None,
        }
    }

    /// What to send to give a new radio its name and the rules for the air
    /// around here. MeshCore only says what those are for some countries.
    /// Elsewhere such a radio gets its name alone.
    pub fn first(&self, first: &First, here: Option<&Band>) -> Option<Vec<Vec<u8>>> {
        let air = here.and_then(Air::first);
        match &self.kind {
            Kind::Meshtastic(r, _) => mesh::first_settings(r, &first.name, &first.short, here?),
            Kind::Companion(..) => companion::first_settings(&first.name, air),
            Kind::Repeater(..) => {
                let Secret(password) = first.password.as_ref()?;
                companion::first_lines(&first.name, password, air)
            }
        }
    }

    /// Whether a radio has all of that after its restart.
    pub fn has_first(&self, first: &First, here: Option<&Band>) -> bool {
        let name_alone = !matches!(self.kind, Kind::Meshtastic(..)) && here.and_then(Air::first).is_none();
        let tuned = || self.tuned().and_then(|t| t.fits(here)) == Some(true);
        self.name().as_deref() == Some(first.name.trim()) && (name_alone || tuned())
    }

    /// Sends orders, each after the answer to the one before. The radio starts
    /// again after the last one, so nothing is expected then.
    pub fn send(&mut self, orders: &[Vec<u8>]) -> io::Result<()> {
        let second = self.second;
        let Some((last, others)) = orders.split_last() else { return Ok(()) };
        for order in others {
            self.port.say(order)?;
            match &mut self.kind {
                // It doesn't answer these. Its own tools wait half a second.
                Kind::Meshtastic(radio, frames) => quiet(&mut *self.port, second / 2, |bytes| {
                    self.aside.events.extend(frames.feed(bytes).iter().filter_map(|f| radio.hear(f)));
                })?,
                Kind::Companion(radio, frames) => {
                    answer(&mut *self.port, radio, frames, &mut self.aside, second * 3)?;
                }
                Kind::Repeater(_, lines) => {
                    let mut said = false;
                    let until = Instant::now() + second * 3;
                    while !said && Instant::now() < until {
                        let bytes = self.port.hear(second / 5)?;
                        said = lines.feed(&bytes).iter().any(|l| l.contains("-> "));
                    }
                }
            }
        }
        self.port.say(last)?;
        // The line goes away sooner or later.
        let _ = quiet(&mut *self.port, second, |_| {});
        Ok(())
    }

    /// Asks the radio to show its drive. `false` if it can't be asked.
    pub fn open_drive(&mut self) -> io::Result<bool> {
        let Kind::Meshtastic(radio, _) = &self.kind else { return Ok(false) };
        let Some(order) = mesh::open_drive(radio) else { return Ok(false) };
        self.port.say(&order)?;
        let _ = quiet(&mut *self.port, self.second, |_| {});
        Ok(true)
    }

    /// Radios have no clock of their own that goes on without power.
    pub fn set_time(&mut self, now: i64) -> io::Result<()> {
        let Ok(now) = u32::try_from(now) else { return Ok(()) };
        match &mut self.kind {
            Kind::Meshtastic(radio, _) => mesh::set_time(radio, now).map_or(Ok(()), |order| self.port.say(&order)),
            Kind::Companion(radio, frames) => {
                self.port.say(&Companion::set_time(now))?;
                answer(&mut *self.port, radio, frames, &mut self.aside, self.second * 3).map(drop)
            }
            Kind::Repeater(..) => Ok(()),
        }
    }

    /// Sends a text for a conversation. `time` is when it was written, and
    /// `attempt` counts up from 0 when it goes out again. With `once`, a
    /// Meshtastic radio asks nobody to confirm it. MeshCore always does.
    pub fn text(&mut self, chat: &str, text: &str, time: i64, attempt: u8, once: bool) -> io::Result<Took> {
        match &mut self.kind {
            Kind::Meshtastic(radio, frames) => {
                let number = u32::from_le_bytes(liferaft_core::random()).max(1);
                let Some(order) = mesh::say(radio, chat, text, number, !once) else { return Ok(Took::Never) };
                self.port.say(&order)?;
                let until = Instant::now() + self.second * 5;
                let mut fate = None;
                while fate.is_none() && Instant::now() < until {
                    for frame in frames.feed(&self.port.hear(self.second / 5)?) {
                        match radio.hear(&frame) {
                            Some(Event::Fate(n, news)) if n == number && fate.is_none() => fate = Some(news),
                            event => self.aside.events.extend(event),
                        }
                    }
                }
                let number = Some(number);
                Ok(match fate {
                    Some(Fate::Lost(why)) => Took::Lost { number, why },
                    Some(_) => Took::Sent { number, wait: None },
                    None => Took::Lost { number, why: Why::Away },
                })
            }
            Kind::Companion(radio, frames) => {
                let time = u32::try_from(time).unwrap_or(0);
                let Some(order) = companion::say(radio, chat, text, time, attempt) else { return Ok(Took::Never) };
                self.port.say(&order)?;
                Ok(match answer(&mut *self.port, radio, frames, &mut self.aside, self.second * 5)? {
                    Some(Said::Sent { ack, wait, .. }) => {
                        // The radio's own guess is a tight one.
                        let wait = self.second.mul_f64((f64::from(wait.min(120_000)) * 1.2 + 500.0) / 1000.0);
                        Took::Sent { number: Some(ack), wait: Some(wait) }
                    }
                    Some(Said::Done) => Took::Sent { number: None, wait: None },
                    Some(_) => Took::Lost { number: None, why: Why::Refused },
                    None => Took::Lost { number: None, why: Why::Away },
                })
            }
            Kind::Repeater(..) => Ok(Took::Never),
        }
    }

    /// The next text to somebody goes everywhere, because the known way to
    /// them didn't work. Meshtastic does that by itself.
    pub fn forget_way(&mut self, chat: &str) -> io::Result<()> {
        let Kind::Companion(radio, _) = &self.kind else { return Ok(()) };
        let Some(order) = person_in(chat).and_then(|_| radio.forget_way(chat)) else { return Ok(()) };
        self.ask(&order).map(drop)
    }

    /// Lets the radio tell the others who it is.
    pub fn hello(&mut self) -> io::Result<bool> {
        match &self.kind {
            Kind::Meshtastic(..) => self.port.say(&mesh::hello()).map(|()| true),
            Kind::Companion(..) => Ok(self.ask(&Companion::hello_all())? == Said::Done),
            Kind::Repeater(..) => Ok(false),
        }
    }

    /// Asks a MeshCore radio something that it answers in any case.
    fn ask(&mut self, order: &[u8]) -> io::Result<Said> {
        let Kind::Companion(radio, frames) = &mut self.kind else { return Err(ErrorKind::Unsupported.into()) };
        // One answer can get lost in the noise on the line.
        for _ in 0..2 {
            self.port.say(order)?;
            if let Some(said) = answer(&mut *self.port, radio, frames, &mut self.aside, self.second * 3)? {
                self.alive = true;
                return Ok(said);
            }
        }
        Err(ErrorKind::TimedOut.into())
    }

    /// Makes a channel out of a name, or joins the ones in a link.
    pub fn add_channel(&mut self, typed: &str) -> io::Result<Result<(), No>> {
        let link = typed.contains("://");
        let name = clean_name(typed);
        let new = match &self.kind {
            Kind::Meshtastic(..) if link => mesh::read_channel_link(typed),
            Kind::Companion(..) if link => companion::read_channel_link(typed).map(|one| vec![one]),
            Kind::Meshtastic(..) => Some(vec![(name, liferaft_core::random::<32>().to_vec())]),
            Kind::Companion(..) => Some(vec![(name.clone(), companion::new_key(&name).to_vec())]),
            Kind::Repeater(..) => None,
        };
        let Some(new) = new else { return Ok(Err(No::Channel)) };
        for (name, key) in new {
            let chat = on_channel(&name, &key);
            let there = |talk: &Talk| talk.channels().iter().any(|c| c.chat == chat);
            if there(self) {
                continue;
            }
            if !self.has_place() {
                return Ok(Err(No::Places));
            }
            let change = match &self.kind {
                Kind::Meshtastic(r, _) => mesh::add_channel(r, &name, &key).map(|o| (0, vec![o])),
                Kind::Companion(r, _) => companion::add_channel(r, &name, &key).map(|(place, o)| (place, vec![o])),
                Kind::Repeater(..) => None,
            };
            let Some((place, orders)) = change else { return Ok(Err(No::Channel)) };
            self.change_channels(place, &orders)?;
            if !there(self) {
                return Ok(Err(No::Refused));
            }
        }
        Ok(Ok(()))
    }

    pub fn remove_channel(&mut self, chat: &str) -> io::Result<Result<(), No>> {
        let change = match &self.kind {
            Kind::Meshtastic(r, _) => mesh::remove_channel(r, chat).map(|orders| (0, orders)),
            Kind::Companion(r, _) => companion::remove_channel(r, chat).map(|(place, o)| (place, vec![o])),
            Kind::Repeater(..) => None,
        };
        let Some((place, orders)) = change else { return Ok(Err(No::NoChat)) };
        self.change_channels(place, &orders)?;
        Ok(if self.channels().iter().any(|c| c.chat == chat) { Err(No::Refused) } else { Ok(()) })
    }

    /// Sends these orders, and lets the radio tell what its channels are now.
    fn change_channels(&mut self, place: u8, orders: &[Vec<u8>]) -> io::Result<()> {
        let second = self.second;
        match &mut self.kind {
            Kind::Meshtastic(radio, frames) => {
                let mut hear = |radio: &mut Meshtastic, bytes: &[u8]| {
                    self.aside.events.extend(frames.feed(bytes).iter().filter_map(|f| radio.hear(f)));
                };
                for order in orders {
                    self.port.say(order)?;
                    quiet(&mut *self.port, second / 2, |bytes| hear(radio, bytes))?;
                }
                radio.told = None;
                self.port.say(&mesh::tell_everything(mesh::ONLY_SETTINGS))?;
                let until = Instant::now() + second * 10;
                while radio.told.is_none() && Instant::now() < until {
                    let bytes = self.port.hear(second / 5)?;
                    hear(radio, &bytes);
                }
            }
            Kind::Companion(..) => {
                for order in orders {
                    self.ask(order)?;
                }
                let Kind::Companion(radio, _) = &mut self.kind else { return Ok(()) };
                let question = radio.channel(place);
                self.ask(&question)?;
            }
            Kind::Repeater(..) => {}
        }
        Ok(())
    }

    /// What came in while this was about something else.
    pub fn early(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.aside.events)
    }

    /// Makes sure now and then that the radio is still there and still knows
    /// this line. After an error the line has to be opened again.
    fn check(&mut self) -> io::Result<()> {
        if let Kind::Meshtastic(radio, _) = &self.kind
            && radio.told.is_none()
        {
            return Err(ErrorKind::ConnectionReset.into());
        }
        if self.due && self.asked.elapsed() > self.second * 10 {
            return Err(ErrorKind::TimedOut.into());
        }
        if self.asked.elapsed() > self.second * 60 {
            self.asked = Instant::now();
            match self.kind {
                Kind::Meshtastic(..) => {
                    self.port.say(&mesh::still_here())?;
                    self.due = true;
                }
                // It answers that in any case.
                Kind::Companion(..) => self.aside.mail = true,
                Kind::Repeater(..) => {}
            }
        }
        Ok(())
    }

    /// Waits a moment for news from the air.
    pub fn listen(&mut self) -> io::Result<Vec<Event>> {
        self.check()?;
        let bytes = self.port.hear(self.second / 2)?;
        match &mut self.kind {
            Kind::Meshtastic(radio, frames) => {
                for frame in frames.feed(&bytes) {
                    (self.due, self.alive) = (false, true);
                    self.aside.events.extend(radio.hear(&frame));
                }
            }
            Kind::Companion(radio, frames) => {
                for frame in frames.feed(&bytes) {
                    self.alive = true;
                    self.aside.take(radio.hear(&frame));
                }
                self.fetch()?;
            }
            Kind::Repeater(..) => {}
        }
        Ok(self.early())
    }

    /// Gets what a MeshCore radio has only announced.
    fn fetch(&mut self) -> io::Result<()> {
        // No radio keeps more messages than this.
        for _ in 0..256 {
            if !std::mem::take(&mut self.aside.mail) {
                break;
            }
            if let Said::Text(heard) = self.ask(&Companion::any_messages())? {
                self.aside.events.push(Event::Text(heard));
                self.aside.mail = true;
            }
        }
        for key in std::mem::take(&mut self.aside.about) {
            let Kind::Companion(radio, _) = &mut self.kind else { break };
            let question = radio.about(&key);
            if self.ask(&question)? == Said::Done {
                self.aside.events.push(Event::People);
            }
        }
        Ok(())
    }
}

impl Aside {
    /// Puts away what nobody has asked for, and hands on the rest.
    fn take(&mut self, said: Said) -> Option<Said> {
        match said {
            Said::Nothing => {}
            Said::MessageWaits => self.mail = true,
            Said::News(event) => self.events.push(event),
            Said::AskAbout(key) => {
                if self.about.len() < 100 && !self.about.contains(&key) {
                    self.about.push(key);
                }
            }
            said => return Some(said),
        }
        None
    }
}

impl Drop for Talk {
    fn drop(&mut self) {
        if let Kind::Meshtastic(..) = self.kind {
            let _ = self.port.say(&mesh::goodbye());
        }
    }
}

/// Takes in whatever comes for a while.
fn quiet(port: &mut dyn Port, wait: Duration, mut take: impl FnMut(&[u8])) -> io::Result<()> {
    let until = Instant::now() + wait;
    while let Some(left) = until.checked_duration_since(Instant::now()).filter(|l| !l.is_zero()) {
        take(&port.hear(left)?);
    }
    Ok(())
}

fn meshtastic(port: &mut dyn Port, second: Duration, go_on: GoOn) -> io::Result<Unknown> {
    // Never with the sign in it that starts a question to a MeshCore radio.
    let nonce = loop {
        let bytes: [u8; 4] = liferaft_core::random();
        let ask = mesh::tell_everything(u32::from_le_bytes(bytes).max(1));
        if !ask.contains(&b'<') && !ask.contains(&b'\r') {
            break ask;
        }
    };
    port.say(&mesh::wake())?;
    std::thread::sleep(second / 10);
    port.say(&nonce)?;
    let (mut radio, mut frames) = (Meshtastic::default(), mesh::Frames::default());
    let mut later = Vec::new();
    let mut until = Instant::now() + second * 5 / 2;
    // A large mesh takes a while to tell. The end counts, not the time.
    let last = Instant::now() + second * 60;
    while Instant::now() < until.min(last) && radio.told.is_none() && go_on() {
        let bytes = port.hear(second / 5)?;
        for frame in frames.feed(&bytes) {
            // The channel of a message has to be known first.
            if mesh::from_the_air(&frame) {
                later.push(frame);
            } else {
                radio.hear(&frame);
            }
            if radio.number.is_some() {
                until = Instant::now() + second * 6;
            }
        }
    }
    let aside = Aside { events: later.iter().filter_map(|f| radio.hear(f)).collect(), ..Aside::default() };
    Ok(radio.number.map(|_| (Kind::Meshtastic(Box::new(radio), frames), aside)))
}

/// Waits for the answer to the last question. `None` if none came.
fn answer(
    port: &mut dyn Port,
    radio: &mut Companion,
    frames: &mut companion::Frames,
    aside: &mut Aside,
    wait: Duration,
) -> io::Result<Option<Said>> {
    let mut until = Instant::now() + wait;
    let mut done = None;
    while Instant::now() < until && done.is_none() {
        let bytes = port.hear(wait / 10)?;
        for frame in frames.feed(&bytes) {
            match radio.hear(&frame) {
                Said::More => until = Instant::now() + wait,
                said => done = done.or(aside.take(said)),
            }
        }
    }
    Ok(done)
}

fn companion(port: &mut dyn Port, second: Duration) -> io::Result<Unknown> {
    let (mut radio, mut frames) = (Companion::default(), companion::Frames::from_radio());
    port.say(&Companion::hello())?;
    let until = Instant::now() + second * 3 / 2;
    while !radio.known() && Instant::now() < until {
        for frame in frames.feed(&port.hear(second / 5)?) {
            radio.hear(&frame);
        }
    }
    if !radio.known() {
        return Ok(None);
    }
    // It may have kept messages.
    let (mut silent, mut aside) = (0, Aside { mail: true, ..Aside::default() });
    while let Some(ask) = radio.question() {
        port.say(&ask)?;
        let said = answer(port, &mut radio, &mut frames, &mut aside, second * 3)?;
        silent = if said.is_none() { silent + 1 } else { 0 };
        if silent == 3 {
            break;
        }
    }
    Ok(Some((Kind::Companion(Box::new(radio), frames), aside)))
}

fn repeater(port: &mut dyn Port, second: Duration) -> io::Result<Unknown> {
    let (mut radio, mut lines) = (Repeater::default(), LineReader::default());
    port.say(&Repeater::hello())?;
    let until = Instant::now() + second * 3 / 2;
    while !radio.known() && Instant::now() < until {
        for line in lines.feed(&port.hear(second / 5)?) {
            radio.hear(&line);
        }
    }
    if !radio.known() {
        return Ok(None);
    }
    while let Some(ask) = radio.question() {
        port.say(&ask)?;
        let until = Instant::now() + second * 2;
        let mut answered = false;
        while !answered && Instant::now() < until {
            for line in lines.feed(&port.hear(second / 5)?) {
                answered |= radio.hear(&line);
            }
        }
    }
    Ok(Some((Kind::Repeater(Box::new(radio), lines), Aside::default())))
}

/// The settings of a radio, each in the language of its software.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Settings {
    Meshtastic(mesh::Settings),
    Companion(companion::Settings),
    Repeater(companion::Lines),
}

impl Settings {
    pub fn read(text: &[u8]) -> Option<Settings> {
        let meshtastic = || mesh::Settings::read(text).map(Settings::Meshtastic);
        let companion = || companion::Settings::read(text).map(Settings::Companion);
        meshtastic().or_else(companion).or_else(|| companion::Lines::read(text).map(Settings::Repeater))
    }

    /// The radio keeps its identity with them.
    pub fn complete(&self) -> bool {
        match self {
            Settings::Meshtastic(s) => s.complete(),
            Settings::Companion(s) => s.complete(),
            Settings::Repeater(s) => s.complete(),
        }
    }

    /// Whether this software understands them.
    pub fn fit(&self, firmware: Firmware, role: Role) -> bool {
        match self {
            Settings::Meshtastic(_) => firmware == Firmware::Meshtastic,
            Settings::Companion(_) => (firmware, role) == (Firmware::MeshCore, Role::CompanionUsb),
            Settings::Repeater(_) => {
                firmware == Firmware::MeshCore && matches!(role, Role::Repeater | Role::RoomServer)
            }
        }
    }

    /// Whether a radio that has `now` took these in.
    pub fn taken(&self, now: &Settings) -> bool {
        match (self, now) {
            (Settings::Meshtastic(a), Settings::Meshtastic(b)) => a.taken(b),
            (Settings::Companion(a), Settings::Companion(b)) => a.taken(b),
            (Settings::Repeater(a), Settings::Repeater(b)) => a.taken(b),
            _ => false,
        }
    }
}
