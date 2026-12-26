//! Messages over the radios that the owner uses for them.
//!
//! The line to such a radio stays open. What comes in goes to the store, and
//! what the owner writes waits there until the radio takes it. Everything else
//! that needs the line goes first: this gives it away and opens it again
//! afterwards.

use super::talk::{GoOn, Talk, Took};
use super::{Errand, Inner, LONG, Radio, Radios, SOON, Wire, firmware_of};
use liferaft_core::chat::{
    Care, Event, Fate, MOST_GOING, Message, Reach, State as Sent, Store, Why, clean, person_in, with_person,
};
use liferaft_core::control::Secret;
use liferaft_core::radios::{Answer, Ask, Channels, Chats, Link, No, Page, People, State, Station};
use liferaft_core::repeat::Pace;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, ErrorKind};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, MutexGuard, TryLockError};
use std::time::{Duration, Instant};

/// Messages on one page.
const PAGE: usize = 60;
/// Conversations in the list.
const MOST_CHATS: usize = 200;
/// MeshCore radios forget which confirmations they expect after a few texts.
const MOST_TRIES: usize = 4;
/// The last try for somebody goes everywhere.
const LAST_TRY: u8 = 3;

/// What only the radio itself can do.
pub(super) enum What {
    Hello,
    Add(Secret),
    Remove(String),
}

impl Inner {
    fn uses(&self, radio: &Radio) -> bool {
        radio.id.as_ref().is_some_and(|id| self.notes.used.contains(id))
    }

    pub(super) fn with_id(&self, id: &str) -> Option<&Radio> {
        self.radios.values().find(|r| r.id.as_deref() == Some(id))
    }

    pub(super) fn link(&self, radio: &Radio) -> Link {
        match radio.state {
            _ if !self.uses(radio) => Link::Off,
            State::Busy => Link::Busy,
            State::Quiet | State::Drive => Link::Silent,
            // It is starting again.
            _ if radio.gone.is_some() => Link::Opening,
            _ => radio.link,
        }
    }

    fn station(&self, id: &str, name: Option<&String>) -> Station {
        let radio = self.with_id(id);
        let named = radio.and_then(|r| r.name.as_ref()).or(name).filter(|n| !n.is_empty());
        let on = self.notes.air.get(id);
        Station {
            id: id.into(),
            name: named.cloned().unwrap_or_else(|| id.into()),
            firmware: firmware_of(id),
            at: radio.map(|r| r.plugged.at.clone()),
            link: radio.map_or(Link::Gone, |r| self.link(r)),
            silent: radio.is_some_and(|r| self.region(r) == Some(false)),
            channels: radio.map(|r| r.channels.clone()).unwrap_or_default(),
            answers: on.is_some_and(|on| on.answers),
            warns: on.and_then(|on| on.warns.clone()),
            contact: radio.and_then(|r| r.answered).or_else(|| self.contact.get(id).copied()),
        }
    }
}

/// Somebody looks after the messages of a radio, for as long as this is here.
struct Carried {
    radios: Arc<Radios>,
    at: String,
    wire: Arc<Wire>,
}

impl Drop for Carried {
    fn drop(&mut self) {
        let mut inner = self.radios.lock();
        // Another radio may be in the socket by now.
        if let Some(radio) = inner.radios.get_mut(&self.at).filter(|r| Arc::ptr_eq(&r.wire, &self.wire)) {
            (radio.carried, radio.errands) = (false, None);
            if radio.link == Link::Open {
                radio.link = Link::Opening;
            }
        }
    }
}

impl Radios {
    pub(super) fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Opens the lines that the owner uses for messages, where nothing is in
    /// the way. Part of every look around.
    pub(super) fn connect(self: &Arc<Self>) {
        let (mut free, mut open) = (Vec::new(), BTreeSet::new());
        {
            let mut inner = self.lock();
            let Inner { radios, notes, .. } = &mut *inner;
            for (at, radio) in radios.iter_mut() {
                let Some(id) = radio.id.clone().filter(|id| notes.used.contains(id)) else { continue };
                let ready = radio.state == State::Known && radio.gone.is_none();
                if ready && !radio.carried && radio.rest.is_none_or(|until| until <= Instant::now()) {
                    radio.carried = true;
                    free.push((at.clone(), Arc::clone(&radio.wire)));
                }
                if radio.link == Link::Open {
                    open.insert(id);
                }
            }
        }
        for (at, wire) in free {
            let line = Carried { radios: Arc::clone(self), at, wire };
            self.spawn("messages", move |radios| radios.carry(&line));
        }
        let now = if self.store().asks_the_time() { self.right_time(SOON) } else { None };
        self.store().give_up(&open, now);
    }

    /// What time it is, unless the hub's clock may be wrong.
    pub(super) fn right_time(&self, wait: Duration) -> Option<i64> {
        let wrong = (self.hub)(wait).is_some_and(|status| !status.clock.checked());
        (!wrong).then(|| (self.now)())
    }

    fn carry(&self, line: &Carried) {
        let _guard = match line.wire.lock.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::Poisoned(e)) => e.into_inner(),
            // Somebody else needs it. The next look tries again.
            Err(TryLockError::WouldBlock) => return,
        };
        let end = self.converse(line);
        if let Err(e) = &end {
            eprintln!("the line for messages: {e}");
        }
        if let Some(radio) = self.lock().radios.get_mut(&line.at) {
            radio.rest = end.is_err().then(|| Instant::now() + self.hardware.second() * 10);
            if end.is_err() {
                radio.link = Link::Silent;
            }
        }
    }

    /// Keeps the line open until something else needs it, or something goes
    /// wrong.
    fn converse(&self, line: &Carried) -> io::Result<()> {
        let still = || {
            let inner = self.lock();
            let here = |r: &Radio| r.gone.is_none() && r.state == State::Known && inner.uses(r);
            !line.wire.wanted() && inner.radios.get(&line.at).is_some_and(here)
        };
        let Some(plugged) = self.lock().radios.get(&line.at).map(|r| r.plugged.clone()) else { return Ok(()) };
        let second = self.hardware.second();
        let Some(talk) = Talk::start(self.hardware.line(&plugged)?, second, 12, &still)? else {
            return if still() { Err(ErrorKind::TimedOut.into()) } else { Ok(()) };
        };
        self.learn(&line.at, &talk);
        // It may be another radio, or have other software by now.
        let Some(id) = talk.id().filter(|_| still()) else { return Ok(()) };
        let (tell, errands) = mpsc::channel();
        if let Some(radio) = self.lock().radios.get_mut(&line.at) {
            (radio.errands, radio.link) = (Some(tell), Link::Open);
        }
        self.store().call(&id, "", &talk.name().unwrap_or_default());
        let mut post = Post {
            radios: self,
            at: &line.at,
            id,
            talk,
            second,
            tries: vec![],
            pause: Instant::now(),
            time: 0,
            looked: None,
            told: None,
            news: None,
            noted: Instant::now(),
        };
        let end = post.work(&errands, &still);
        post.leave();
        end
    }

    /// Puts what came in on a radio into the store, if the owner uses it.
    pub(super) fn keep(&self, talk: &mut Talk) {
        let events = talk.early();
        let Some(id) = talk.id().filter(|id| self.lock().notes.used.contains(id)) else { return };
        events.into_iter().for_each(|event| self.take(&id, event));
    }

    fn take(&self, id: &str, event: Event) {
        match event {
            Event::Text(heard) => {
                let alone = person_in(&heard.chat).is_some() && !heard.sign;
                let alone = alone.then(|| (heard.chat.clone(), heard.text.clone(), heard.sent));
                let new = self.store().hear(id, heard, (self.now)());
                if let Some((chat, text, sent)) = alone.filter(|_| new) {
                    self.store().near(id, &chat);
                    self.heard_alone(id, chat, text, sent);
                }
            }
            Event::Fate(number, fate) => {
                let mut store = self.store();
                if let Some(message) = store.sent_as(id, number) {
                    store.hear_of(message, fate);
                }
            }
            Event::People => {}
        }
    }

    fn learn(&self, at: &str, talk: &Talk) {
        let mut near = Vec::new();
        if let Some(radio) = self.lock().radios.get_mut(at) {
            let before: BTreeMap<String, Option<i64>> = radio.people.iter().map(|p| (p.id.clone(), p.heard)).collect();
            self.remember(radio, talk);
            let again = radio.people.iter().filter(|p| before.get(&p.id).is_some_and(|old| p.heard > *old));
            near.extend(radio.id.iter().flat_map(|id| again.clone().map(|p| (id.clone(), with_person(&p.id)))));
        }
        // Something came from there, so something may get there.
        near.iter().for_each(|(radio, chat)| self.store().near(radio, chat));
    }

    // -------------------------------------------------------------- requests

    pub(super) fn about_messages(self: &Arc<Self>, ask: Ask) -> Result<Answer, No> {
        match ask {
            Ask::Use { radio, on } => self.use_it(&radio, on)?,
            Ask::Chats => return Ok(Answer::Chats(Box::new(self.chats()))),
            Ask::Chat { radio, chat, before } => {
                return Ok(Answer::Chat(Box::new(self.page(&radio, &chat, before)?)));
            }
            Ask::Send { radio, chat, text, care } => drop(self.send(&radio, &chat, &text, care)?),
            Ask::Again { id, care } => {
                let old = self.store().message(id).cloned().ok_or(No::NoChat)?;
                self.fits(&old.radio, &old.chat, &old.text)?;
                let mut store = self.store();
                may_go_on(&store, care)?;
                store.again(id, (self.now)(), care).ok_or(No::NoChat)?;
            }
            Ask::Enough { which } => {
                if !self.store().enough(which) {
                    return Err(No::Late);
                }
            }
            Ask::Read { radio, chat, id } => self.store().read(&radio, &chat, id),
            Ask::Clear { radio, chat } => self.store().clear(&radio, &chat),
            Ask::People { radio } => {
                let (station, mut people) = {
                    let inner = self.lock();
                    let known = inner.with_id(&radio).ok_or(No::Gone)?;
                    (inner.station(&radio, None), known.people.clone())
                };
                let store = self.store();
                let words = store.last_words(&radio);
                for person in &mut people {
                    person.heard = person.heard.max(words.get(with_person(&person.id).as_str()).copied());
                }
                people.sort_by_key(|p| std::cmp::Reverse(p.heard));
                return Ok(Answer::People(Box::new(People { station, people })));
            }
            Ask::Channels { radio } => {
                let inner = self.lock();
                let known = inner.with_id(&radio).ok_or(No::Gone)?;
                return Ok(Answer::Channels(Box::new(Channels {
                    station: inner.station(&radio, None),
                    links: known.links.clone(),
                    card: known.card.clone(),
                    room: known.places,
                })));
            }
            Ask::Hello { radio } => self.errand(&radio, What::Hello)?,
            Ask::AddChannel { radio, typed } => self.errand(&radio, What::Add(typed))?,
            Ask::RemoveChannel { radio, chat } => self.errand(&radio, What::Remove(chat))?,
            Ask::Say { radio, chat, text, pace } => self.say(&radio, &chat, &text, pace)?,
            Ask::NoMore { id } => self.no_more(id)?,
            Ask::Tell { text, care } => self.tell(&text, care)?,
            Ask::Answers { radio, on } => self.answer_people(&radio, on)?,
            Ask::Warn { radio, whom } => self.warn_whom(&radio, whom)?,
            Ask::Answering => return Ok(Answer::Answering { radios: self.asked() }),
            Ask::Group => return Ok(Answer::Group(Box::new(self.group()))),
            Ask::Join { radio, chat, lang } => self.join((radio, chat), lang)?,
            Ask::Leave { radio, chat } => self.leave(&(radio, chat))?,
            Ask::AskGroup { only } => self.ask_group(only.as_ref())?,
            Ask::StopAsking => self.stop_asking()?,
            Ask::Safe { radio, chat } => self.safe(&(radio, chat))?,
            _ => return Err(No::Refused),
        }
        Ok(Answer::Done)
    }

    fn use_it(self: &Arc<Self>, id: &str, on: bool) -> Result<(), No> {
        let mut inner = self.lock();
        let changed = if on {
            inner.with_id(id).ok_or(No::Gone)?;
            inner.notes.used.insert(id.into())
        } else {
            inner.notes.used.remove(id)
        };
        if changed {
            if let Some(radio) = inner.radios.values_mut().find(|r| r.id.as_deref() == Some(id)) {
                (radio.link, radio.rest) = (Link::Opening, None);
            }
            if !self.save_notes(&inner) {
                return Err(No::Full);
            }
        }
        drop(inner);
        self.connect();
        Ok(())
    }

    pub(super) fn chats(&self) -> Chats {
        let (mut chats, names, going, unsaved) = {
            let store = self.store();
            (store.chats(), store.radios(), store.going(), store.behind())
        };
        chats.truncate(MOST_CHATS);
        // The list only shows how it starts.
        chats.iter_mut().for_each(|c| c.last.text = c.last.text.chars().take(120).collect());
        let inner = self.lock();
        let ids: BTreeSet<&String> = names.keys().chain(&inner.notes.used).collect();
        let mut stations: Vec<_> = ids.into_iter().map(|id| inner.station(id, names.get(id))).collect();
        stations.sort_by_key(|s| (matches!(s.link, Link::Off | Link::Gone), s.at.clone()));
        Chats { stations, chats, going, repeats: inner.notes.repeats.clone(), unsaved }
    }

    pub(super) fn page(&self, id: &str, chat: &str, before: Option<u64>) -> Result<Page, No> {
        let (messages, more, going, own, called, elsewhere) = {
            let store = self.store();
            let (messages, more) = store.page(id, chat, before, PAGE);
            let name = |chat| store.name(id, chat).map(String::from);
            let mut going = store.going();
            going.retain(|g| g.radio == id && g.chat == chat);
            (messages, more, going, name(""), name(chat), store.unread_elsewhere(id, chat))
        };
        let last = messages.iter().filter(|m| m.from.is_some()).map(|m| m.at).max();
        let inner = self.lock();
        let station = inner.station(id, own.as_ref());
        let channel = station.channels.iter().find(|c| c.chat == chat);
        let radio = inner.with_id(id);
        let mut person = radio.and_then(|r| r.people.iter().find(|p| person_in(chat) == Some(&p.id))).cloned();
        person.iter_mut().for_each(|p| p.heard = p.heard.max(last));
        let name = channel.map(|c| c.name.clone()).or(person.as_ref().map(|p| p.name.clone())).or(called);
        if name.is_none() && messages.is_empty() {
            return Err(No::NoChat);
        }
        let ready = !station.silent && !matches!(station.link, Link::Off | Link::Gone);
        let (all, alone) = radio.map_or((0, 0), |r| r.room);
        let room = match &person {
            _ if !ready => 0,
            _ if channel.is_some() => all,
            Some(person) if person.reach == Reach::Yes => alone,
            _ => 0,
        };
        Ok(Page {
            open: channel.is_some_and(|c| c.open),
            name: name.unwrap_or_else(|| person_in(chat).unwrap_or(chat).into()),
            chat: chat.into(),
            station,
            person,
            messages,
            going,
            more,
            room,
            elsewhere,
        })
    }

    /// Whether this text can go out there. Says what the conversation is
    /// called.
    pub(super) fn fits(&self, id: &str, chat: &str, text: &str) -> Result<String, No> {
        let page = self.page(id, chat, Some(0))?;
        match page.station.link {
            Link::Gone => Err(No::Gone),
            Link::Off => Err(No::NotReady),
            _ if page.room == 0 => Err(No::NoChat),
            _ if text.is_empty() || text.len() > page.room => Err(No::Text),
            _ => Ok(page.name),
        }
    }

    fn send(&self, id: &str, chat: &str, text: &str, care: Care) -> Result<u64, No> {
        let text = clean(text, 1000);
        let name = self.fits(id, chat, &text)?;
        let (mut store, now) = (self.store(), (self.now)());
        // Two taps on the same button are one text.
        let last = store.page(id, chat, None, 1).0.pop();
        let twice = |m: &Message| m.from.is_none() && m.text == text && now - m.at < 10 && !m.state.may_repeat();
        if let Some(message) = last.filter(twice) {
            return Ok(message.id);
        }
        may_go_on(&store, care)?;
        Ok(store.write_with((id, chat, &name), &text, now, care))
    }

    fn errand(&self, id: &str, what: What) -> Result<(), No> {
        let (tell, answer) = mpsc::channel();
        {
            let inner = self.lock();
            let line = inner.with_id(id).ok_or(No::Gone)?.errands.as_ref().ok_or(No::NotReady)?;
            line.send(Errand { what, answer: tell }).map_err(|_| No::NotReady)?;
        }
        answer.recv_timeout(self.hardware.second() * 40).unwrap_or_else(|e| match e {
            RecvTimeoutError::Timeout => Err(No::Silent),
            RecvTimeoutError::Disconnected => Err(No::NotReady),
        })
    }

    /// Sends one text, and waits until the radio has taken it. After that the
    /// hub can go on saying it.
    fn say(&self, at: &str, chat: &str, text: &str, pace: Option<Pace>) -> Result<(), No> {
        let second = self.hardware.second();
        let (plugged, wire, used) = {
            let inner = self.lock();
            let radio = inner.radios.get(at).filter(|r| r.gone.is_none()).ok_or(No::Gone)?;
            if radio.state == State::Busy {
                return Err(No::Busy);
            }
            let used = radio.id.clone().filter(|_| inner.uses(radio));
            (radio.plugged.clone(), Arc::clone(&radio.wire), used)
        };
        if pace.is_some() {
            self.may_repeat(used.as_ref())?;
        }
        if let Some(id) = used {
            let message = self.send(&id, chat, text, Care::Plain)?;
            for _ in 0..150 {
                // Read first: what comes next needs the messages itself.
                let state = self.store().message(message).map(|m| m.state);
                match state {
                    Some(Sent::Waiting) => {}
                    Some(Sent::Lost(_)) => return Err(No::Refused),
                    _ => return pace.map_or(Ok(()), |pace| self.repeat(message, pace)),
                }
                std::thread::sleep(second / 5);
            }
            // It must not go out later, when nobody expects it any more.
            self.store().remove(message);
            return Err(No::Silent);
        }
        let _guard = wire.take();
        let port = self.hardware.line(&plugged).map_err(|_| No::Silent)?;
        let talk = Talk::start(port, second, 8, &|| true).map_err(|_| No::Silent)?;
        match talk.ok_or(No::Silent)?.text(chat, text, (self.now)(), 0, false) {
            Ok(Took::Sent { .. }) => Ok(()),
            Ok(Took::Never) => Err(No::Text),
            Ok(Took::Lost { why: Why::Away, .. }) | Err(_) => Err(No::Silent),
            Ok(Took::Lost { .. }) => Err(No::Refused),
        }
    }
}

/// Whether the hub can look after one more text for so long.
fn may_go_on(store: &Store, care: Care) -> Result<(), No> {
    let full = matches!(care, Care::Hours(_)) && store.going().len() >= MOST_GOING;
    if full { Err(No::Queue) } else { Ok(()) }
}

/// A text for one person that waits for their radio's answer.
struct Try {
    id: u64,
    chat: String,
    text: String,
    time: i64,
    attempt: u8,
    /// An answer to any of the tries counts.
    numbers: Vec<u32>,
    due: Instant,
}

/// What goes over one open line.
struct Post<'a> {
    radios: &'a Radios,
    at: &'a str,
    id: String,
    talk: Talk,
    second: Duration,
    tries: Vec<Try>,
    /// No new text goes out before.
    pause: Instant,
    /// When the last text was written. MeshCore radios take two texts with the
    /// same time for one.
    time: i64,
    /// When this last looked at the clock.
    looked: Option<Instant>,
    /// When the radio got the time, and which.
    told: Option<(Instant, i64)>,
    /// Since when there is something new about somebody.
    news: Option<Instant>,
    /// When this last noted that the radio is there.
    noted: Instant,
}

impl Post<'_> {
    fn work(&mut self, errands: &Receiver<Errand>, still: GoOn) -> io::Result<()> {
        while still() {
            self.tell_time()?;
            for event in self.talk.listen()? {
                self.take(event);
            }
            self.send_next()?;
            self.try_again()?;
            while let Ok(errand) = errands.try_recv() {
                self.run(errand)?;
            }
            if self.noted.elapsed() > self.second * 10 && self.talk.is_alive() {
                self.noted = Instant::now();
                if let Some(radio) = self.radios.lock().radios.get_mut(self.at) {
                    radio.answered = Some((self.radios.now)());
                }
            }
            // In a large mesh there is something new all the time.
            if self.news.is_some_and(|since| since.elapsed() > self.second * 2) {
                self.news = None;
                self.radios.learn(self.at, &self.talk);
            }
        }
        Ok(())
    }

    /// Radios have no clock that goes on without power. The messages carry the
    /// time, so it has to be right.
    fn tell_time(&mut self) -> io::Result<()> {
        if self.looked.is_some_and(|at| at.elapsed() < self.second * 60) {
            return Ok(());
        }
        self.looked = Some(Instant::now());
        let Some(now) = self.radios.right_time(LONG) else { return Ok(()) };
        let right = self.told.is_some_and(|(at, then)| (then + at.elapsed().as_secs() as i64).abs_diff(now) < 20);
        if !right {
            self.talk.set_time(now)?;
            self.told = Some((Instant::now(), now));
        }
        Ok(())
    }

    fn take(&mut self, event: Event) {
        match event {
            Event::People => drop(self.news.get_or_insert_with(Instant::now)),
            Event::Fate(number, fate) => match self.tries.iter().position(|t| t.numbers.contains(&number)) {
                Some(at) => {
                    let id = self.tries.swap_remove(at).id;
                    self.radios.store().hear_of(id, fate);
                }
                None => self.radios.take(&self.id, event),
            },
            Event::Text(_) => {
                self.news.get_or_insert_with(Instant::now);
                self.radios.take(&self.id, event);
            }
        }
    }

    fn send_next(&mut self) -> io::Result<()> {
        if Instant::now() < self.pause || self.tries.len() >= MOST_TRIES {
            return Ok(());
        }
        let Some(message) = self.radios.store().next_for(&self.id).cloned() else { return Ok(()) };
        self.time = (self.radios.now)().max(self.time + 1);
        let took = self.talk.text(&message.chat, &message.text, self.time, 0, message.once)?;
        // Meshtastic radios take a text every two seconds.
        self.pause = Instant::now() + self.second * 5 / 2;
        let (fate, number) = match took {
            Took::Sent { number, .. } => (Fate::Taken, number),
            Took::Lost { number, why } => (Fate::Lost(why), number),
            Took::Never if message.text.len() > self.talk.room(&message.chat) => (Fate::Lost(Why::TooLong), None),
            Took::Never => (Fate::Lost(Why::NoChannel), None),
        };
        self.radios.store().settle(message.id, fate, number);
        if let (Took::Sent { number: Some(number), wait: Some(wait) }, false) = (took, message.once) {
            self.tries.push(Try {
                id: message.id,
                chat: message.chat,
                text: message.text,
                time: self.time,
                attempt: 0,
                numbers: vec![number],
                due: Instant::now() + wait,
            });
        }
        Ok(())
    }

    /// MeshCore radios leave it to us to send a text again.
    fn try_again(&mut self) -> io::Result<()> {
        let Some(one) = self.tries.iter_mut().find(|t| t.due <= Instant::now()) else { return Ok(()) };
        one.attempt += 1;
        if one.attempt == LAST_TRY {
            self.talk.forget_way(&one.chat)?;
        }
        if one.attempt <= LAST_TRY {
            let took = self.talk.text(&one.chat, &one.text, one.time, one.attempt, false)?;
            if let Took::Sent { number: Some(number), wait: Some(wait) } = took {
                one.numbers.push(number);
                one.due = Instant::now() + wait;
                return Ok(());
            }
        }
        let id = one.id;
        self.tries.retain(|t| t.id != id);
        self.radios.store().hear_of(id, Fate::Lost(Why::NoAnswer));
        Ok(())
    }

    fn run(&mut self, errand: Errand) -> io::Result<()> {
        let end = match &errand.what {
            What::Hello => self.talk.hello().map(|good| if good { Ok(()) } else { Err(No::Refused) }),
            What::Add(Secret(typed)) => self.talk.add_channel(typed),
            What::Remove(chat) => self.talk.remove_channel(chat),
        };
        self.radios.learn(self.at, &self.talk);
        // Nobody may be waiting for it any more.
        let _ = errand.answer.send(end.as_ref().map_or(Err(No::Silent), Clone::clone));
        end.map(drop)
    }

    /// Nothing gets lost when the line closes.
    fn leave(&mut self) {
        for event in self.talk.early() {
            self.take(event);
        }
        for one in std::mem::take(&mut self.tries) {
            self.radios.store().hear_of(one.id, Fate::Lost(Why::NoAnswer));
        }
    }
}
