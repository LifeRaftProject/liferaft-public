//! Conversations over LoRa: what both kinds of radios have in common, what the
//! hub keeps of it, and what became of every text that went out.
//!
//! A radio hands each message over once and forgets it then, so the hub keeps
//! them in a file. Every line in it stands for one thing that happened, with a
//! checksum in front, and new lines only ever go to the end. A power cut can
//! cost the line that was being written, and nothing before it.

use crate::keep::{Card, Disk};
use crate::roll::pause;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Everybody with the same name and key hears each other on it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Channel {
    /// Its place in the radio.
    pub index: u32,
    pub name: String,
    /// The conversation on it. That goes by name and key, because places
    /// change.
    pub chat: String,
    /// Everybody knows its key, so anybody can read along.
    pub open: bool,
}

/// The conversation on a channel.
pub fn on_channel(name: &str, key: &[u8]) -> String {
    let hash = Sha256::new().chain_update(name).chain_update([0]).chain_update(key).finalize();
    format!("k{}", crate::hex(&hash[..6]))
}

/// The conversation with one person. `id` is their number with this kind of
/// radio.
pub fn with_person(id: &str) -> String {
    format!("p{id}")
}

/// The number of the person, if the conversation is with one alone.
pub fn person_in(chat: &str) -> Option<&str> {
    chat.strip_prefix('p')
}

/// Text from the air, never too long. Of what isn't writing, only the ends of
/// lines stay.
pub fn clean(text: &str, most: usize) -> String {
    let text = text.replace("\r\n", "\n");
    let plain = text.chars().map(|c| if matches!(c, '\t' | '\r') { ' ' } else { c });
    plain.filter(|c| *c == '\n' || !c.is_control()).take(most).collect::<String>().trim().into()
}

/// A name from the air, in one line.
pub fn clean_name(name: &str) -> String {
    clean(&name.replace('\n', " "), 40)
}

/// A text that came in over the air.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Heard {
    pub chat: String,
    /// The name of the channel. Empty if it was for this radio alone.
    pub channel: String,
    /// Who sent it, as they call themselves.
    pub from: String,
    /// Their number. MeshCore doesn't tell it on channels.
    pub who: Option<String>,
    pub text: String,
    /// When it was sent, in seconds since 1970, if the sender knew.
    pub sent: Option<i64>,
    /// How many other radios have passed it on.
    pub hops: Option<u32>,
    /// How well it came in. Below zero is still readable.
    pub signal: Option<f32>,
    /// The number that Meshtastic radios know it by.
    pub packet: Option<u32>,
    /// The number of the message that this one is about.
    pub reply: Option<u32>,
    /// Only a sign about that message, such as a thumb.
    pub sign: bool,
}

/// Somebody or something at another radio.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub kind: Kind,
    /// When this radio last heard of them, in seconds since 1970.
    pub heard: Option<i64>,
    /// How many radios are in between.
    pub hops: Option<u32>,
    pub signal: Option<f32>,
    /// In percent. More than 100 means that it is plugged in.
    pub battery: Option<u32>,
    /// Latitude and longitude.
    pub at: Option<(f64, f64)>,
    pub favorite: bool,
    pub reach: Reach,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    #[default]
    Person,
    /// Passes messages on.
    Repeater,
    /// Keeps the messages of a group.
    Room,
    Sensor,
}

/// Whether a text for them alone can go out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Reach {
    Yes,
    /// Their key hasn't come in yet, and without it the text can't be sealed.
    NoKey,
    /// Nobody reads texts there.
    NoTexts,
}

/// Something a radio reports by itself.
#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    Text(Heard),
    /// What became of a text that went out under this number.
    Fate(u32, Fate),
    /// There is something new about somebody.
    People,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fate {
    /// The radio has it and sends it.
    Taken,
    /// Another radio has passed it on.
    Passed,
    /// The radio of the person it was for has it.
    Arrived,
    Lost(Why),
}

/// Why a text didn't get there.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Why {
    /// Nothing came back.
    NoAnswer,
    /// One of the two radios doesn't have the key of the other.
    NoKey,
    /// Too many texts in a short time.
    TooFast,
    /// The radio has used up its time on the air for this hour.
    AirFull,
    NoChannel,
    TooLong,
    /// The radio didn't take it for some other reason.
    Refused,
    /// The radio wasn't there to take it.
    Away,
    /// The hub went off before the radio had it.
    Cut,
}

impl Why {
    pub const ALL: [Why; 9] = [
        Why::NoAnswer,
        Why::NoKey,
        Why::TooFast,
        Why::AirFull,
        Why::NoChannel,
        Why::TooLong,
        Why::Refused,
        Why::Away,
        Why::Cut,
    ];
}

/// How things are with a message.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum State {
    /// It came in.
    Heard,
    /// It goes out as soon as the radio takes it.
    Waiting,
    Sent,
    /// At least one other radio has it.
    Passed,
    /// The radio of the person it was for has it.
    Arrived,
    /// It went out on a channel, and no other radio passed it on.
    Unheard,
    #[serde(untagged)]
    Lost(Why),
}

impl State {
    /// What it becomes with this news. `None` if it stays as it is: news can
    /// come late, twice, or in the wrong order.
    fn after(self, fate: Fate, private: bool) -> Option<State> {
        let next = match (fate, self) {
            // Nothing says more than these.
            (_, State::Heard | State::Arrived) => return None,
            (Fate::Taken, State::Waiting) => State::Sent,
            (Fate::Taken, _) => return None,
            (Fate::Arrived, _) if private => State::Arrived,
            (Fate::Arrived | Fate::Passed, _) => State::Passed,
            (Fate::Lost(Why::NoAnswer), State::Passed) if !private => return None,
            (Fate::Lost(Why::NoAnswer), _) if !private => State::Unheard,
            (Fate::Lost(why), _) => State::Lost(why),
        };
        (next != self).then_some(next)
    }

    /// It can go out once more.
    pub fn may_repeat(self) -> bool {
        matches!(self, State::Lost(_) | State::Unheard)
    }

    /// Trying again later may help. A text that is too long stays too long.
    pub fn may_pass(self) -> bool {
        self.may_repeat() && !matches!(self, State::Lost(Why::TooLong | Why::NoChannel))
    }
}

/// How much is done for a text to arrive.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Care {
    /// It goes out once, and nobody is asked to confirm it.
    Once,
    /// The radio asks for a confirmation, and tries a few times.
    #[default]
    Plain,
    /// After that, the hub tries again later and later, for so many hours.
    Hours(u8),
}

impl Care {
    /// The hours that somebody can choose.
    pub const HOURS: [u8; 3] = [1, 6, 24];

    /// The choice, as a form sends it.
    pub fn read(word: &str) -> Option<Care> {
        match word {
            "" => Some(Care::Plain),
            "once" => Some(Care::Once),
            hours => hours.parse().ok().filter(|h| Care::HOURS.contains(h)).map(Care::Hours),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Author {
    /// Their number, if the message told it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Message {
    /// Counts up over everything on this hub.
    pub id: u64,
    /// The radio here that heard or sent it.
    pub radio: String,
    pub chat: String,
    /// `None` for what went out from here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<Author>,
    pub text: String,
    /// When it came in or was written, by the hub's clock.
    pub at: i64,
    /// When it was sent, by the clock of whoever sent it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sent: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hops: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signal: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub packet: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply: Option<u32>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sign: bool,
    /// The hub has written it by itself.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub auto: bool,
    /// Nobody was asked to confirm it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub once: bool,
    /// The hub goes on trying until then, by its own clock. After that this
    /// says how long it did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<i64>,
    /// How often it went out for nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tries: Option<u32>,
    /// Others got the same text. All of them have the number of the first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lot: Option<u64>,
    pub state: State,
}

impl Message {
    pub fn tries(&self) -> u32 {
        self.tries.unwrap_or(0)
    }

    /// It has been out, and the hub will try again.
    pub fn goes_on(&self) -> bool {
        self.state == State::Waiting && self.tries() > 0
    }
}

/// A text that the hub keeps trying to send.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Going {
    pub id: u64,
    pub radio: String,
    pub chat: String,
    pub name: String,
    pub text: String,
    pub until: i64,
    pub tries: u32,
    /// Seconds until the next try. `None` while it waits for something else.
    pub next: Option<u64>,
}

/// What the texts of a radio show about how it works.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Traffic {
    /// When the last one came in over the air.
    pub came: Option<i64>,
    /// When the last one from here was written, and what became of it.
    pub went: Option<(i64, State)>,
    /// When the last one was written that another radio has confirmed.
    pub arrived: Option<i64>,
    /// How many wait for the radio.
    pub waiting: usize,
}

/// A conversation in the list of all.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Chat {
    pub radio: String,
    pub id: String,
    pub name: String,
    pub last: Message,
    pub unread: usize,
}

/// One thing that happened, as it is in the file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "kebab-case")]
enum Line {
    Message(Message),
    State {
        id: u64,
        state: State,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        packet: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tries: Option<u32>,
    },
    /// The owner doesn't want the hub to go on trying.
    Enough {
        id: u64,
    },
    /// What a conversation, or with an empty `chat` the radio, is called.
    Name {
        radio: String,
        chat: String,
        name: String,
    },
    /// The owner has seen everything up to here.
    Read {
        radio: String,
        chat: String,
        id: u64,
    },
    /// The owner has deleted a message.
    Gone {
        id: u64,
    },
    /// The number that comes next. Numbers never come twice.
    Next {
        id: u64,
    },
}

fn seal(line: &Line) -> Vec<u8> {
    let text = serde_json::to_vec(line).unwrap_or_default();
    [format!("{:08x} ", crc32fast::hash(&text)).as_bytes(), &text, b"\n"].concat()
}

fn unseal(line: &[u8]) -> Option<Line> {
    let (sum, text) = line.split_at_checked(9)?;
    let sum = u32::from_str_radix(std::str::from_utf8(&sum[..8]).ok()?, 16).ok()?;
    (sum == crc32fast::hash(text)).then(|| serde_json::from_slice(text).ok()).flatten()
}

type Key = (String, String);

/// What the lines add up to.
#[derive(Default)]
struct Kept {
    messages: BTreeMap<u64, Message>,
    names: BTreeMap<Key, String>,
    read: BTreeMap<Key, u64>,
    next: u64,
}

impl Kept {
    fn take(&mut self, line: Line, most: usize) {
        match line {
            Line::Message(message) => {
                self.next = self.next.max(message.id + 1);
                let auto = message.auto;
                self.messages.insert(message.id, message);
                // Whoever asks the hub all day must not push out what people
                // have written.
                let of_the_hub = self.messages.values().filter(|m| m.auto).map(|m| m.id);
                if let Some(oldest) = of_the_hub.clone().next().filter(|_| auto && of_the_hub.count() > MOST_AUTO) {
                    self.messages.remove(&oldest);
                }
                while self.messages.len() > most {
                    self.messages.pop_first();
                }
            }
            Line::State { id, state, packet, tries } => {
                if let Some(message) = self.messages.get_mut(&id) {
                    message.state = state;
                    message.packet = packet.or(message.packet);
                    message.tries = tries.or(message.tries);
                }
            }
            Line::Enough { id } => self.messages.get_mut(&id).into_iter().for_each(|m| m.until = None),
            Line::Name { radio, chat, name } => drop(self.names.insert((radio, chat), name)),
            Line::Read { radio, chat, id } => {
                let seen = self.read.entry((radio, chat)).or_default();
                *seen = id.max(*seen);
            }
            Line::Gone { id } => drop(self.messages.remove(&id)),
            Line::Next { id } => self.next = self.next.max(id),
        }
    }

    /// The fewest lines that say the same.
    fn lines(&self) -> Vec<Line> {
        let mut out = vec![Line::Next { id: self.next }];
        let used = |key: &Key| {
            key.1.is_empty() || self.messages.values().any(|m| (m.radio.as_str(), m.chat.as_str()) == (&key.0, &key.1))
        };
        for ((radio, chat), name) in self.names.iter().filter(|(key, _)| used(key)) {
            out.push(Line::Name { radio: radio.clone(), chat: chat.clone(), name: name.clone() });
        }
        for ((radio, chat), id) in self.read.iter().filter(|(key, _)| used(key)) {
            out.push(Line::Read { radio: radio.clone(), chat: chat.clone(), id: *id });
        }
        out.extend(self.messages.values().cloned().map(Line::Message));
        out
    }
}

/// More than anybody reads back, and a few megabytes at most.
const MOST: usize = 5000;
/// Of what the hub has written by itself.
const MOST_AUTO: usize = 300;
/// Texts that the hub keeps trying to send at the same time. The air belongs
/// to everybody.
pub const MOST_GOING: usize = 40;
/// Seconds between two tries at least, when whoever it is for was just heard.
const SOON: u32 = 60;
/// Seconds until no news about a text means that it didn't arrive. MeshCore
/// needs almost ten minutes for four tries over a long way.
const SILENCE: u32 = 900;

/// What belongs together among the texts from here.
#[derive(Clone, Copy, Default)]
struct Kin {
    auto: bool,
    lot: Option<u64>,
}

/// Which texts the hub gives up.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Which {
    One(u64),
    /// Those that went to several people at the same time.
    Lot(u64),
    All,
}

/// How a text waits, or how long it is out already.
struct Wait {
    since: Instant,
    /// When the hub gives up. `None` as long as it doesn't know, because it
    /// has just started and its clock may be wrong.
    ends: Option<Instant>,
    /// Whoever it is for was heard since the last try.
    near: bool,
}

impl Wait {
    /// Seconds from one try to the next.
    fn rest(&self, m: &Message) -> u32 {
        match m.tries() {
            0 => 0,
            n if self.near => (pause(n as usize) as u32 / 8).max(SOON),
            n => pause(n as usize) as u32,
        }
    }
}

/// All conversations, in memory and in a file.
pub struct Store {
    path: PathBuf,
    file: Option<File>,
    kept: Kept,
    most: usize,
    lines: usize,
    /// The card didn't take something, so the whole file is due again.
    behind: bool,
    /// What waits for its radio or for the next try. What the hub goes on
    /// with stays here while it is out.
    waiting: BTreeMap<u64, Wait>,
    /// How long one takes.
    second: Duration,
}

impl Store {
    /// Reads what was kept. A damaged file never stops the hub: what can be
    /// read of it counts.
    pub fn open(path: &Path) -> Store {
        Store::with_room(path, MOST)
    }

    fn with_room(path: &Path, most: usize) -> Store {
        let text = fs::read(path).unwrap_or_else(|e| {
            if e.kind() != io::ErrorKind::NotFound {
                eprintln!("the messages could not be read: {e}");
                let _ = fs::rename(path, path.with_extension("damaged"));
            }
            vec![]
        });
        let (mut kept, mut lines) = (Kept { next: 1, ..Kept::default() }, 0);
        for line in text.split(|b| *b == b'\n').filter(|l| !l.is_empty()) {
            lines += 1;
            if let Some(line) = unseal(line) {
                kept.take(line, most);
            }
        }
        // Nobody knows what the radio still got of these. They must not go
        // out hours later by themselves, unless the owner has said until when.
        let mut waiting = BTreeMap::new();
        for message in kept.messages.values_mut().filter(|m| m.from.is_none()) {
            let passed = message.state == State::Passed && person_in(&message.chat).is_some();
            let open = passed || matches!(message.state, State::Waiting | State::Sent);
            if open && message.until.is_some() {
                message.state = State::Waiting;
                waiting.insert(message.id, Wait { since: Instant::now(), ends: None, near: false });
            } else if message.state == State::Waiting {
                message.state = State::Lost(Why::Cut);
            }
        }
        // A line that was cut off must not swallow the one after it.
        let behind = text.last().is_some_and(|b| *b != b'\n');
        let second = Duration::from_secs(1);
        Store { path: path.into(), file: None, kept, most, lines, behind, waiting, second }
    }

    /// Lets the time go by faster, for tests.
    pub fn with_pace(self, second: Duration) -> Store {
        Store { second, ..self }
    }

    /// Something is only in memory, because the card doesn't take it.
    pub fn behind(&self) -> bool {
        self.behind
    }

    fn append(&mut self, line: &Line) -> io::Result<()> {
        let file = match &mut self.file {
            Some(file) => file,
            None => {
                let mut options = fs::OpenOptions::new();
                options.append(true).create(true);
                #[cfg(unix)]
                std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
                self.file.insert(options.open(&self.path)?)
            }
        };
        file.write_all(&seal(line))?;
        file.sync_data()
    }

    fn rewrite(&mut self) -> io::Result<()> {
        let lines = self.kept.lines();
        let draft = self.path.with_extension("new");
        let _ = Disk.remove(&draft);
        Disk.write(&draft, &lines.iter().flat_map(seal).collect::<Vec<_>>(), true)?;
        Disk.rename(&draft, &self.path)?;
        Disk.settle(self.path.parent().ok_or(io::ErrorKind::NotFound)?)?;
        self.file = None;
        self.lines = lines.len();
        Ok(())
    }

    /// Remembers a line in the file and in memory. If the card doesn't take
    /// it, it still counts until the hub goes off.
    fn note(&mut self, line: Line) {
        // Old lines about messages that are gone don't pile up.
        let whole = self.behind || self.lines > 3 * self.kept.messages.len() + 500 || matches!(line, Line::Gone { .. });
        let written = if whole {
            self.kept.take(line, self.most);
            self.rewrite()
        } else {
            let written = self.append(&line);
            self.kept.take(line, self.most);
            self.lines += 1;
            written
        };
        self.behind = written.inspect_err(|e| eprintln!("a message could not be saved: {e}")).is_err();
    }

    /// What a conversation is called from now on. With an empty `chat` it is
    /// the radio itself.
    pub fn call(&mut self, radio: &str, chat: &str, name: &str) {
        let key = (radio.to_string(), chat.to_string());
        if !name.is_empty() && self.kept.names.get(&key).is_none_or(|old| old != name) {
            self.note(Line::Name { radio: key.0, chat: key.1, name: name.into() });
        }
    }

    pub fn name(&self, radio: &str, chat: &str) -> Option<&str> {
        self.kept.names.get(&(radio.to_string(), chat.to_string())).map(String::as_str)
    }

    fn in_chat<'a>(&'a self, radio: &'a str, chat: &'a str) -> impl DoubleEndedIterator<Item = &'a Message> {
        self.kept.messages.values().filter(move |m| m.radio == radio && m.chat == chat)
    }

    /// Keeps a text from the air. `false` if it is here already: radios repeat
    /// themselves when they aren't sure that somebody heard them.
    pub fn hear(&mut self, radio: &str, heard: Heard, at: i64) -> bool {
        let from = Author { id: heard.who, name: heard.from };
        let same = |old: &Message| {
            old.from.as_ref().is_some_and(|a| a.id == from.id && (a.id.is_some() || a.name == from.name))
                && match (old.packet, heard.packet) {
                    (Some(a), Some(b)) => a == b,
                    (None, None) => old.sent.is_some() && old.sent == heard.sent && old.text == heard.text,
                    _ => false,
                }
        };
        if heard.text.is_empty() || self.in_chat(radio, &heard.chat).rev().take(200).any(same) {
            return false;
        }
        self.call(radio, &heard.chat, if heard.channel.is_empty() { &from.name } else { &heard.channel });
        self.note(Line::Message(Message {
            id: self.kept.next,
            radio: radio.into(),
            chat: heard.chat,
            from: Some(from),
            text: heard.text,
            at,
            sent: heard.sent,
            hops: heard.hops,
            signal: heard.signal,
            packet: heard.packet,
            reply: heard.reply,
            sign: heard.sign,
            auto: false,
            once: false,
            until: None,
            tries: None,
            lot: None,
            state: State::Heard,
        }));
        true
    }

    /// Keeps a text that is to go out. Returns its number.
    pub fn write(&mut self, radio: &str, chat: &str, name: &str, text: &str, at: i64) -> u64 {
        self.put((radio, chat, name), text, at, Care::Plain, Kin::default())
    }

    /// The same for something that the hub says by itself.
    pub fn write_auto(&mut self, radio: &str, chat: &str, name: &str, text: &str, at: i64) -> u64 {
        self.put((radio, chat, name), text, at, Care::Plain, Kin { auto: true, lot: None })
    }

    /// The same, with more or less care than usual.
    pub fn write_with(&mut self, to: (&str, &str, &str), text: &str, at: i64, care: Care) -> u64 {
        self.put(to, text, at, care, Kin::default())
    }

    /// The same text for several people, each on their own. `to` has the
    /// radio, the conversation and the name for each of them.
    pub fn write_to_all(&mut self, to: &[(String, String, String)], text: &str, at: i64, care: Care) {
        let lot = Some(self.kept.next);
        for (radio, chat, name) in to {
            self.put((radio, chat, name), text, at, care, Kin { auto: false, lot });
        }
    }

    /// Says something again that the hub has said there before. The copy from
    /// last time goes, or a day of that would fill the conversation.
    pub fn write_anew(&mut self, to: (&str, &str, &str), text: &str, at: i64) -> u64 {
        let old = |m: &&Message| m.auto && m.from.is_none() && m.text == text;
        let old = self.in_chat(to.0, to.1).rev().find(old).map(|m| m.id);
        old.into_iter().for_each(|id| self.remove(id));
        self.put(to, text, at, Care::Plain, Kin { auto: true, lot: None })
    }

    fn put(&mut self, to: (&str, &str, &str), text: &str, at: i64, care: Care, kin: Kin) -> u64 {
        let (radio, chat, name) = to;
        self.call(radio, chat, name);
        let id = self.kept.next;
        let hours = if let Care::Hours(hours) = care { Some(hours) } else { None };
        self.note(Line::Message(Message {
            id,
            radio: radio.into(),
            chat: chat.into(),
            from: None,
            text: text.into(),
            at,
            sent: None,
            hops: None,
            signal: None,
            packet: None,
            reply: None,
            sign: false,
            auto: kin.auto,
            once: care == Care::Once,
            until: hours.map(|hours| at + i64::from(hours) * 3600),
            tries: None,
            lot: kin.lot,
            state: State::Waiting,
        }));
        let ends = hours.map(|hours| Instant::now() + self.second * 3600 * u32::from(hours));
        self.waiting.insert(id, Wait { since: Instant::now(), ends, near: false });
        id
    }

    /// Sends a text once more, as the newest of its conversation.
    pub fn again(&mut self, id: u64, at: i64, care: Care) -> Option<u64> {
        let old = self.message(id).filter(|m| m.from.is_none() && m.state.may_repeat())?.clone();
        let name = self.name(&old.radio, &old.chat).unwrap_or_default().to_string();
        let kin = Kin { auto: old.auto, lot: old.lot };
        let new = self.put((&old.radio, &old.chat, &name), &old.text, at, care, kin);
        self.remove(id);
        Some(new)
    }

    /// The last text that several people got, with one message for each.
    pub fn last_lot(&self) -> Vec<&Message> {
        let all = self.kept.messages.values();
        let Some(lot) = all.clone().filter_map(|m| m.lot).max() else { return vec![] };
        all.filter(|m| m.lot == Some(lot)).collect()
    }

    pub fn message(&self, id: u64) -> Option<&Message> {
        self.kept.messages.get(&id)
    }

    /// The text that has waited longest for this radio, if it is its turn.
    pub fn next_for(&self, radio: &str) -> Option<&Message> {
        let ready = |m: &Message, wait: &Wait| {
            let known = m.until.is_none() || wait.ends.is_some();
            known && m.state == State::Waiting && wait.since.elapsed() >= self.second * wait.rest(m)
        };
        let all = self.waiting.iter().filter_map(|(id, wait)| Some((self.message(*id)?, wait)));
        all.filter(|(m, _)| m.radio == radio).find(|(m, wait)| ready(m, wait)).map(|(m, _)| m)
    }

    /// Ends what has waited long enough. Nobody expects it any more. Without a
    /// time of its own, a text waits a minute for a radio that isn't there,
    /// and the radios in `open` take theirs one by one. `now` is `None` as
    /// long as the clock may be wrong.
    pub fn give_up(&mut self, open: &BTreeSet<String>, now: Option<i64>) {
        let (mut over, mut lost) = (Vec::new(), Vec::new());
        for (id, wait) in &mut self.waiting {
            let Some(m) = self.kept.messages.get(id) else { continue };
            let Some(until) = m.until else {
                if wait.since.elapsed() > self.second * 60 && !open.contains(&m.radio) {
                    over.push(*id);
                }
                continue;
            };
            // From here on it goes by the seconds that pass, because a phone
            // may set the clock to another day.
            if let (None, Some(now)) = (wait.ends, now) {
                let left = (until - now).clamp(0, (until - m.at).max(0));
                wait.ends = Some(Instant::now() + self.second * left as u32);
            }
            if wait.ends.is_some_and(|ends| ends <= Instant::now()) {
                over.push(*id);
            } else if m.state != State::Waiting && wait.since.elapsed() > self.second * SILENCE {
                lost.push(*id);
            }
        }
        lost.into_iter().for_each(|id| self.settle(id, Fate::Lost(Why::NoAnswer), None));
        over.into_iter().for_each(|id| self.end(id));
    }

    /// Something waits until the hub knows what time it is.
    pub fn asks_the_time(&self) -> bool {
        self.waiting.iter().any(|(id, w)| w.ends.is_none() && self.message(*id).is_some_and(|m| m.until.is_some()))
    }

    /// Nothing more is done for a text that didn't get there.
    fn end(&mut self, id: u64) {
        self.waiting.remove(&id);
        let Some(m) = self.message(id) else { return };
        let was_out = m.tries() > 0 || m.state != State::Waiting;
        let why = if was_out { Why::NoAnswer } else { Why::Away };
        if let Some(state) = m.state.after(Fate::Lost(why), person_in(&m.chat).is_some()) {
            self.note(Line::State { id, state, packet: None, tries: None });
        }
    }

    /// The owner doesn't want the hub to go on with these. What is out already
    /// stays out. `false` if there was nothing to stop.
    pub fn enough(&mut self, which: Which) -> bool {
        let meant = |m: &Message| match which {
            Which::One(id) => m.id == id,
            Which::Lot(lot) => m.lot == Some(lot),
            Which::All => true,
        };
        let mine = |id: &u64| self.message(*id).is_some_and(|m| m.until.is_some() && meant(m));
        let all: Vec<u64> = self.waiting.keys().copied().filter(mine).collect();
        for id in &all {
            self.note(Line::Enough { id: *id });
            match self.message(*id).map(|m| m.state) {
                Some(State::Waiting) => self.end(*id),
                _ => drop(self.waiting.remove(id)),
            }
        }
        !all.is_empty()
    }

    /// Somebody was heard, so this is a good moment to try again.
    pub fn near(&mut self, radio: &str, chat: &str) {
        for (id, wait) in &mut self.waiting {
            wait.near |= self.kept.messages.get(id).is_some_and(|m| m.radio == radio && m.chat == chat);
        }
    }

    /// What the hub goes on trying to send, the oldest first.
    pub fn going(&self) -> Vec<Going> {
        let shown = |(id, wait): (&u64, &Wait)| {
            let m = self.message(*id)?;
            let left = (self.second * wait.rest(m)).saturating_sub(wait.since.elapsed());
            Some(Going {
                id: *id,
                radio: m.radio.clone(),
                chat: m.chat.clone(),
                name: self.name(&m.radio, &m.chat).unwrap_or_default().into(),
                text: m.text.chars().take(120).collect(),
                until: m.until?,
                tries: m.tries(),
                next: (m.goes_on() && wait.ends.is_some()).then(|| left.div_duration_f64(self.second).ceil() as u64),
            })
        };
        self.waiting.iter().filter_map(shown).collect()
    }

    /// What became of a text when the radio got it, or news about it later.
    /// `packet` is the number it went out under, if this is about that.
    pub fn settle(&mut self, id: u64, fate: Fate, packet: Option<u32>) {
        let Some(m) = self.message(id).filter(|m| m.from.is_none()) else { return };
        let private = person_in(&m.chat).is_some();
        let Some(state) = m.state.after(fate, private) else { return };
        let out = state == State::Sent || private && state == State::Passed;
        let tries = state.may_pass().then_some(m.tries() + 1);
        // Without a number, nothing about it will ever come back.
        let out = out && !(fate == Fate::Taken && packet.is_none());
        let goes_on = m.until.is_some() && (out || tries.is_some());
        match self.waiting.get_mut(&id).filter(|_| goes_on) {
            Some(wait) => {
                (wait.since, wait.near) = (Instant::now(), false);
                let state = if out { state } else { State::Waiting };
                self.note(Line::State { id, state, packet, tries });
            }
            None => {
                self.waiting.remove(&id);
                self.note(Line::State { id, state, packet, tries: None });
            }
        }
    }

    /// News about a text that went out some time ago.
    pub fn hear_of(&mut self, id: u64, fate: Fate) {
        let Some(m) = self.message(id) else { return };
        // The next try is coming, whatever became of the last one. Only that
        // it got there after all makes a difference.
        let there = fate == Fate::Arrived || fate == Fate::Passed && person_in(&m.chat).is_none();
        if there || !m.goes_on() {
            self.settle(id, fate, None);
        }
    }

    /// The text that this radio sent under a number.
    pub fn sent_as(&self, radio: &str, packet: u32) -> Option<u64> {
        let mine = |m: &&Message| m.from.is_none() && m.radio == radio && m.packet == Some(packet);
        self.kept.messages.values().rev().take(500).find(mine).map(|m| m.id)
    }

    /// The owner has seen everything up to `id`.
    pub fn read(&mut self, radio: &str, chat: &str, id: u64) {
        let key = (radio.to_string(), chat.to_string());
        let seen = self.kept.read.get(&key).copied().unwrap_or(0);
        if self.in_chat(radio, chat).any(|m| m.from.is_some() && m.id > seen && m.id <= id) {
            self.note(Line::Read { radio: key.0, chat: key.1, id });
        }
    }

    pub fn remove(&mut self, id: u64) {
        self.waiting.remove(&id);
        if self.kept.messages.contains_key(&id) {
            self.note(Line::Gone { id });
        }
    }

    /// Deletes a whole conversation.
    pub fn clear(&mut self, radio: &str, chat: &str) {
        let mut all: Vec<u64> = self.in_chat(radio, chat).map(|m| m.id).collect();
        let last = all.pop();
        for id in all {
            self.waiting.remove(&id);
            self.kept.messages.remove(&id);
        }
        // The file is written anew with the last one.
        last.into_iter().for_each(|id| self.remove(id));
    }

    /// All conversations with something in them, the newest first.
    pub fn chats(&self) -> Vec<Chat> {
        let mut out: BTreeMap<(&str, &str), Chat> = BTreeMap::new();
        for m in self.kept.messages.values() {
            let key = (m.radio.clone(), m.chat.clone());
            let new = m.from.is_some() && !m.sign && m.id > self.kept.read.get(&key).copied().unwrap_or(0);
            let chat = out.entry((&m.radio, &m.chat)).or_insert_with(|| Chat {
                name: self.kept.names.get(&key).cloned().unwrap_or_default(),
                radio: key.0,
                id: key.1,
                last: m.clone(),
                unread: 0,
            });
            chat.last = m.clone();
            chat.unread += usize::from(new);
        }
        let mut out: Vec<_> = out.into_values().collect();
        out.sort_by_key(|c| std::cmp::Reverse(c.last.id));
        out
    }

    pub fn unread(&self) -> usize {
        self.chats().iter().map(|c| c.unread).sum()
    }

    /// How many the owner hasn't seen outside of one conversation.
    pub fn unread_elsewhere(&self, radio: &str, chat: &str) -> usize {
        self.chats().iter().filter(|c| (c.radio.as_str(), c.id.as_str()) != (radio, chat)).map(|c| c.unread).sum()
    }

    /// The number of the last message that somebody else has written. It only
    /// grows, except when a conversation is deleted.
    pub fn newest(&self) -> u64 {
        let others = |m: &&Message| m.from.is_some() && !m.sign;
        self.kept.messages.values().rev().find(others).map_or(0, |m| m.id)
    }

    /// When people last wrote to this radio alone, for each conversation.
    pub fn last_words(&self, radio: &str) -> BTreeMap<&str, i64> {
        let alone = |m: &&Message| m.radio == radio && m.from.is_some() && person_in(&m.chat).is_some();
        self.kept.messages.values().filter(alone).map(|m| (m.chat.as_str(), m.at)).collect()
    }

    /// Up to `most` messages of a conversation, the newest last, and whether
    /// there are older ones.
    pub fn page(&self, radio: &str, chat: &str, before: Option<u64>, most: usize) -> (Vec<Message>, bool) {
        let mut all = self.in_chat(radio, chat).rev().filter(|m| before.is_none_or(|b| m.id < b));
        let mut out: Vec<Message> = all.by_ref().take(most).cloned().collect();
        out.reverse();
        (out, all.next().is_some())
    }

    /// What went back and forth, for each radio.
    pub fn traffic(&self) -> BTreeMap<String, Traffic> {
        let mut out: BTreeMap<String, Traffic> = BTreeMap::new();
        for m in self.kept.messages.values() {
            let of = out.entry(m.radio.clone()).or_default();
            match m.state {
                _ if m.from.is_some() => of.came = Some(m.at),
                State::Waiting if m.tries() == 0 => of.waiting += 1,
                state => {
                    // It has been out, and nobody has confirmed it.
                    let private = person_in(&m.chat).is_some();
                    let state =
                        state.after(Fate::Lost(Why::NoAnswer), private).filter(|_| m.goes_on()).unwrap_or(state);
                    of.went = Some((m.at, state));
                    if matches!(state, State::Passed | State::Arrived) {
                        of.arrived = Some(m.at);
                    }
                }
            }
        }
        out
    }

    /// Every radio that messages went through, and what it was called.
    pub fn radios(&self) -> BTreeMap<String, String> {
        let mut out: BTreeMap<String, String> =
            self.kept.messages.values().map(|m| (m.radio.clone(), String::new())).collect();
        for (radio, name) in &mut out {
            *name = self.name(radio, "").unwrap_or_default().into();
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RADIO: &str = "m00000009";

    fn heard(packet: u32, text: &str) -> Heard {
        Heard {
            chat: on_channel("Family", &[7; 32]),
            channel: "Family".into(),
            from: "Alex next door".into(),
            who: Some("00001234".into()),
            text: text.into(),
            sent: Some(1_798_000_000),
            hops: Some(1),
            signal: Some(6.25),
            packet: Some(packet),
            reply: None,
            sign: false,
        }
    }

    fn texts(store: &Store, chat: &str) -> Vec<(String, State)> {
        store.page(RADIO, chat, None, 1000).0.into_iter().map(|m| (m.text, m.state)).collect()
    }

    #[test]
    fn everything_is_there_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let family = on_channel("Family", &[7; 32]);
        let alex = with_person("00001234");
        let mut store = Store::open(&path);
        assert!(store.hear(RADIO, heard(1, "Water at the school\nuntil 5 PM"), 100));
        let sent = store.write(RADIO, &family, "Family", "Thank you", 101);
        store.settle(sent, Fate::Taken, Some(77));
        store.settle(sent, Fate::Passed, None);
        store.write(RADIO, &alex, "Alex next door", "Are you home?", 102);
        store.call(RADIO, "", "Robin's house");
        store.read(RADIO, &family, 1);

        let mut store = Store::open(&path);
        assert!(!store.behind());
        let family_now =
            [("Water at the school\nuntil 5 PM".into(), State::Heard), ("Thank you".to_string(), State::Passed)];
        assert_eq!(texts(&store, &family), family_now);
        // Nobody knows whether that one still went out.
        assert_eq!(texts(&store, &alex), [("Are you home?".to_string(), State::Lost(Why::Cut))]);
        assert!(store.next_for(RADIO).is_none());
        assert_eq!((store.sent_as(RADIO, 77), store.unread()), (Some(sent), 0));
        assert_eq!(store.radios(), [(RADIO.to_string(), "Robin's house".to_string())].into());
        let chats: Vec<_> = store.chats().into_iter().map(|c| (c.name, c.last.text)).collect();
        assert_eq!(chats[0], ("Alex next door".to_string(), "Are you home?".to_string()));
        assert_eq!(chats[1].0, "Family");
        assert!(store.write(RADIO, &alex, "", "Hello?", 103) > 3, "numbers never come twice");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0, "nobody else can read them");
        }
    }

    #[test]
    fn the_texts_show_how_a_radio_works() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("messages"));
        assert!(store.traffic().is_empty());
        let alex = with_person("00001234");
        store.hear(RADIO, heard(1, "Water at the school"), 100);
        let first = store.write(RADIO, &alex, "Alex", "Are you home?", 110);
        let now = |store: &Store| store.traffic()[RADIO];
        assert_eq!(now(&store), Traffic { came: Some(100), waiting: 1, ..Traffic::default() });
        store.settle(first, Fate::Taken, Some(1));
        store.settle(first, Fate::Arrived, None);
        let second = store.write(RADIO, &alex, "Alex", "Hello?", 120);
        store.settle(second, Fate::Taken, Some(2));
        // The first one arrived, and the second one is still on its way.
        let both = Traffic { came: Some(100), went: Some((120, State::Sent)), arrived: Some(110), waiting: 0 };
        assert_eq!(now(&store), both);
        store.settle(second, Fate::Lost(Why::NoAnswer), None);
        assert_eq!(now(&store).went, Some((120, State::Lost(Why::NoAnswer))));
        store.hear("c01", heard(3, "Another radio"), 130);
        assert_eq!((store.traffic().len(), now(&store).came), (2, Some(100)));
        let text = serde_json::to_string(&both).unwrap();
        assert_eq!(serde_json::from_str::<Traffic>(&text).unwrap(), both);
    }

    #[test]
    fn a_power_cut_costs_one_line_at_most() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let family = heard(0, "").chat;
        let mut store = Store::open(&path);
        store.hear(RADIO, heard(1, "First"), 1);
        store.hear(RADIO, heard(2, "Second"), 2);
        let before = fs::read(&path).unwrap().len();
        store.hear(RADIO, heard(3, "Third"), 3);
        let whole = fs::read(&path).unwrap();
        for cut in before..=whole.len() {
            fs::write(&path, &whole[..cut]).unwrap();
            let mut store = Store::open(&path);
            let there = texts(&store, &family).len();
            // The last byte only ends the line.
            assert_eq!(there, if cut + 1 >= whole.len() { 3 } else { 2 }, "cut at {cut}");
            assert!(store.hear(RADIO, heard(4, "Fourth"), 4));
            let store = Store::open(&path);
            assert_eq!(texts(&store, &family).len(), there + 1, "cut at {cut}");
            assert_eq!(texts(&store, &family).last().unwrap().0, "Fourth");
        }
        // A card that forgets costs what stood there, and nothing else.
        for damage in 0..whole.len() {
            let mut damaged = whole.clone();
            damaged[damage] ^= 0x55;
            fs::write(&path, &damaged).unwrap();
            assert!(!texts(&Store::open(&path), &family).is_empty(), "damaged at {damage}");
        }
        fs::write(&path, [0xFF; 5000]).unwrap();
        assert!(Store::open(&path).chats().is_empty());
    }

    #[test]
    fn a_message_that_comes_twice_counts_once() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("messages"));
        assert!(store.hear(RADIO, heard(1, "Hello"), 1));
        assert!(!store.hear(RADIO, heard(1, "Hello"), 5));
        assert!(store.hear(RADIO, heard(2, "Hello"), 6), "somebody says it again");
        assert!(store.hear("m0000000a", heard(1, "Hello"), 6), "another radio has its own conversations");
        // MeshCore has no numbers. The time and the text have to do.
        let plain = |from: &str, sent| Heard { packet: None, who: None, from: from.into(), sent, ..heard(0, "Hi") };
        assert!(store.hear(RADIO, plain("Ana", Some(5)), 7) && !store.hear(RADIO, plain("Ana", Some(5)), 8));
        assert!(store.hear(RADIO, plain("Ben", Some(5)), 9) && store.hear(RADIO, plain("Ana", Some(6)), 9));
        assert!(!store.hear(RADIO, heard(3, ""), 9), "nothing in it");
    }

    #[test]
    fn late_news_never_makes_things_worse() {
        use Fate::{Arrived, Lost, Passed, Taken};
        let after = |private, news: &[Fate]| {
            news.iter().fold(State::Waiting, |state, fate| state.after(*fate, private).unwrap_or(state))
        };
        let silence = Lost(Why::NoAnswer);
        assert_eq!(after(true, &[Taken]), State::Sent);
        assert_eq!(after(true, &[Taken, Passed, Arrived, Passed, silence, Taken]), State::Arrived);
        assert_eq!(after(true, &[Taken, Passed, silence]), State::Lost(Why::NoAnswer));
        assert_eq!(after(true, &[Taken, silence, Arrived]), State::Arrived, "it got there after all");
        assert_eq!(after(true, &[Arrived, Taken]), State::Arrived, "the answers can overtake each other");
        // On a channel nobody in particular can confirm it.
        assert_eq!(after(false, &[Taken, Passed, silence]), State::Passed);
        assert_eq!(after(false, &[Taken, silence]), State::Unheard);
        assert_eq!(after(false, &[Taken, silence, Passed]), State::Passed);
        assert_eq!(after(false, &[Taken, Lost(Why::TooFast)]), State::Lost(Why::TooFast));
        assert_eq!(State::Heard.after(Taken, true), None);
        for why in Why::ALL {
            let state = State::Lost(why);
            let text = serde_json::to_string(&state).unwrap();
            assert_eq!(serde_json::from_str::<State>(&text).unwrap(), state, "{text}");
        }
    }

    #[test]
    fn new_ones_are_counted_until_somebody_looks() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("messages"));
        let family = heard(0, "").chat;
        for i in 1..=3 {
            store.hear(RADIO, heard(i, "Hello"), 1);
        }
        store.hear(RADIO, Heard { sign: true, reply: Some(1), ..heard(9, "👍") }, 1);
        store.write(RADIO, &family, "", "Hi", 1);
        assert_eq!((store.chats()[0].unread, store.unread()), (3, 3), "signs and own ones don't count");
        assert_eq!(store.newest(), 3);
        assert_eq!((store.unread_elsewhere(RADIO, &family), store.unread_elsewhere(RADIO, "p1")), (0, 3));
        store.read(RADIO, &family, 2);
        assert_eq!(store.unread(), 1);
        store.read(RADIO, &family, 1);
        assert_eq!(store.unread(), 1, "what was seen stays seen");
        let lines = store.lines;
        store.read(RADIO, &family, 2);
        assert_eq!(store.lines, lines, "nothing new, so nothing is written");
        let (page, more) = store.page(RADIO, &family, None, 2);
        assert_eq!((page.iter().map(|m| m.id).collect::<Vec<_>>(), more), (vec![4, 5], true));
        let (page, more) = store.page(RADIO, &family, Some(4), 10);
        assert_eq!((page.iter().map(|m| m.id).collect::<Vec<_>>(), more), (vec![1, 2, 3], false));
    }

    #[test]
    fn a_text_that_failed_goes_out_again_as_the_newest() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let mut store = Store::open(&path);
        let family = heard(0, "").chat;
        let first = store.write(RADIO, &family, "Family", "Anyone there?", 1);
        assert_eq!(store.next_for(RADIO).unwrap().id, first);
        assert!(store.next_for("other").is_none() && store.again(first, 2, Care::Plain).is_none(), "it isn't over yet");
        store.give_up(&BTreeSet::new(), None);
        store.second = Duration::ZERO;
        store.give_up(&[RADIO.to_string()].into(), None);
        assert!(store.next_for(RADIO).is_some());
        store.give_up(&BTreeSet::new(), None);
        assert_eq!((store.message(first).unwrap().state, store.next_for(RADIO)), (State::Lost(Why::Away), None));
        store.hear(RADIO, heard(1, "Hello"), 3);
        let again = store.again(first, 4, Care::Plain).unwrap();
        assert_eq!(store.next_for(RADIO).unwrap().id, again);
        assert_eq!(texts(&store, &family), [("Hello".into(), State::Heard), ("Anyone there?".into(), State::Waiting)]);
        let twice = |store: &mut Store, id| store.again(id, 5, Care::Plain).is_some();
        assert!(!twice(&mut store, first) && !twice(&mut store, again - 1), "only one's own");

        // What the owner deletes isn't in the file any more either.
        store.clear(RADIO, &family);
        assert!(store.chats().is_empty() && store.next_for(RADIO).is_none());
        let file = String::from_utf8(fs::read(&path).unwrap()).unwrap();
        assert!(!file.contains("Anyone") && !file.contains("Hello") && !file.contains("Family"), "{file}");
        assert!(Store::open(&path).write(RADIO, &family, "", "x", 9) > again);
    }

    /// So many seconds go by.
    fn later(store: &mut Store, seconds: u64) {
        let back = |at: Instant| at.checked_sub(Duration::from_secs(seconds)).unwrap();
        for wait in store.waiting.values_mut() {
            (wait.since, wait.ends) = (back(wait.since), wait.ends.map(back));
        }
    }

    #[test]
    fn a_text_goes_out_again_until_it_arrives() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("messages"));
        let alex = with_person("00001234");
        let silence = Fate::Lost(Why::NoAnswer);
        let id = store.write_with((RADIO, &alex, "Alex"), "Are you home?", 1000, Care::Hours(6));
        let begun = store.going();
        assert_eq!((begun[0].until, begun[0].tries, begun[0].next), (1000 + 6 * 3600, 0, None));
        // A minute isn't too long for this one.
        later(&mut store, 70);
        store.give_up(&BTreeSet::new(), None);
        assert_eq!(store.next_for(RADIO).unwrap().id, id);
        store.settle(id, Fate::Taken, Some(1));
        assert!(store.next_for(RADIO).is_none() && store.going().len() == 1);
        store.settle(id, Fate::Passed, None);
        store.hear_of(id, silence);
        // It goes out again after five minutes, and sooner once Alex is heard.
        let m = store.message(id).unwrap();
        assert!(m.goes_on() && m.tries() == 1 && store.next_for(RADIO).is_none());
        assert!(store.going()[0].next.is_some_and(|s| s <= 300));
        for late in [silence, Fate::Passed, Fate::Taken] {
            store.hear_of(id, late);
        }
        assert_eq!(store.message(id).unwrap().tries(), 1, "late news about the first try");
        store.near(RADIO, &with_person("000000ff"));
        later(&mut store, 60);
        assert!(store.next_for(RADIO).is_none());
        store.near(RADIO, &alex);
        assert_eq!(store.next_for(RADIO).unwrap().id, id);
        // The radio has no time on the air left. That passes, too.
        store.settle(id, Fate::Lost(Why::AirFull), None);
        assert!(store.message(id).unwrap().tries() == 2 && store.next_for(RADIO).is_none());
        let traffic = store.traffic()[RADIO];
        assert_eq!((traffic.waiting, traffic.went), (0, Some((1000, State::Lost(Why::NoAnswer)))));
        // It got there the first time already, and only now that comes back.
        store.hear_of(id, Fate::Arrived);
        assert_eq!((store.message(id).unwrap().state, store.going().len()), (State::Arrived, 0));

        // On a channel, one other radio is enough.
        let family = heard(0, "").chat;
        let id = store.write_with((RADIO, &family, "Family"), "Anyone?", 1000, Care::Hours(1));
        store.settle(id, Fate::Taken, Some(2));
        store.hear_of(id, silence);
        assert!(store.message(id).unwrap().goes_on());
        store.hear_of(id, Fate::Passed);
        assert!(store.message(id).unwrap().state == State::Passed && store.going().is_empty());
        // MeshCore never tells what became of a text on a channel, so it goes
        // out only once.
        let id = store.write_with((RADIO, &family, "Family"), "Hi all", 1000, Care::Hours(1));
        store.settle(id, Fate::Taken, None);
        assert!(store.message(id).unwrap().state == State::Sent && store.going().is_empty());
        // What can't work doesn't go on.
        for why in [Why::TooLong, Why::NoChannel] {
            let id = store.write_with((RADIO, &alex, "Alex"), "x", 1000, Care::Hours(1));
            store.settle(id, Fate::Lost(why), None);
            assert!(store.message(id).unwrap().state == State::Lost(why) && store.going().is_empty());
        }
        // Without news, it counts as lost after a while.
        let id = store.write_with((RADIO, &alex, "Alex"), "Hello?", 1000, Care::Hours(24));
        store.settle(id, Fate::Taken, Some(3));
        store.give_up(&BTreeSet::new(), None);
        assert_eq!(store.message(id).unwrap().state, State::Sent);
        later(&mut store, u64::from(SILENCE) + 1);
        store.give_up(&BTreeSet::new(), None);
        assert!(store.message(id).unwrap().goes_on());
        for (word, care) in [("", Some(Care::Plain)), ("once", Some(Care::Once)), ("6", Some(Care::Hours(6)))] {
            assert_eq!(Care::read(word), care);
        }
        assert!(["2", "255", "1000", "x", "-1"].iter().all(|word| Care::read(word).is_none()));
    }

    #[test]
    fn the_hub_gives_up_in_time_also_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let mut store = Store::open(&path);
        let alex = with_person("00001234");
        let nobody = BTreeSet::new();
        let to = (RADIO, alex.as_str(), "Alex");
        let (first, second) =
            (store.write_with(to, "One", 1000, Care::Hours(1)), store.write_with(to, "Two", 1000, Care::Hours(24)));
        store.settle(first, Fate::Taken, Some(1));
        store.hear_of(first, Fate::Lost(Why::NoAnswer));
        // The clock may jump, and that doesn't matter while the hub runs.
        store.give_up(&nobody, Some(9_000_000));
        assert_eq!(store.going().len(), 2);
        later(&mut store, 3601);
        store.give_up(&nobody, Some(1001));
        let end = store.message(first).unwrap();
        assert_eq!((end.state, end.until, end.tries()), (State::Lost(Why::NoAnswer), Some(4600), 1));
        assert_eq!(store.message(second).unwrap().state, State::Waiting);

        // After a restart nothing goes out before the hub knows the time.
        let third = store.write_with(to, "Three", 1000, Care::Hours(6));
        store.settle(third, Fate::Taken, Some(3));
        let old = store.write(RADIO, &alex, "Alex", "Four", 1000);
        let text = fs::read(&path).unwrap();
        let mut store = Store::open(&path);
        assert!(store.asks_the_time() && store.next_for(RADIO).is_none());
        assert_eq!(store.message(old).unwrap().state, State::Lost(Why::Cut), "as always without a time");
        store.give_up(&nobody, None);
        assert_eq!(store.going().iter().map(|g| (g.id, g.next)).collect::<Vec<_>>(), [(second, None), (third, None)]);
        store.give_up(&nobody, Some(1000 + 6 * 3600));
        assert_eq!(store.message(third).unwrap().state, State::Lost(Why::Away), "its time was over");
        assert!(!store.asks_the_time() && store.next_for(RADIO).unwrap().id == second);
        // A clock that is behind doesn't make it longer than the owner said.
        fs::write(&path, &text).unwrap();
        let mut store = Store::open(&path);
        store.give_up(&nobody, Some(0));
        let longest = |id: u64, hours: u64| {
            store.waiting[&id].ends.unwrap() <= Instant::now() + Duration::from_secs(3600 * hours)
        };
        assert!(longest(second, 24) && longest(third, 6));
    }

    #[test]
    fn the_owner_can_stop_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let mut store = Store::open(&path);
        let alex = with_person("00001234");
        let to = (RADIO, alex.as_str(), "Alex");
        let ids = ["One", "Two", "Three"].map(|text| store.write_with(to, text, 1000, Care::Hours(24)));
        store.settle(ids[0], Fate::Taken, Some(1));
        store.settle(ids[1], Fate::Taken, Some(2));
        store.hear_of(ids[1], Fate::Lost(Why::NoAnswer));
        let plain = store.write(RADIO, &alex, "Alex", "Four", 1000);
        let first = Which::One(ids[0]);
        assert!(!store.enough(Which::One(plain)) && store.enough(first) && !store.enough(first));
        // That one is out already, and may still arrive.
        assert_eq!(store.message(ids[0]).unwrap().state, State::Sent);
        store.hear_of(ids[0], Fate::Lost(Why::NoAnswer));
        assert_eq!(store.message(ids[0]).unwrap().state, State::Lost(Why::NoAnswer));
        assert!(store.enough(Which::All) && !store.enough(Which::All) && store.going().is_empty());
        let state = |store: &Store, id| store.message(id).map(|m| (m.state, m.until, m.tries())).unwrap();
        assert_eq!(state(&store, ids[1]), (State::Lost(Why::NoAnswer), None, 1));
        assert_eq!(state(&store, ids[2]), (State::Lost(Why::Away), None, 0));
        assert_eq!(store.next_for(RADIO).unwrap().id, plain, "that has nothing to do with it");
        let store = Store::open(&path);
        assert_eq!(state(&store, ids[1]), (State::Lost(Why::NoAnswer), None, 1));
        assert!(store.going().is_empty());
        // An older version of the hub reads what it knows, and skips the rest.
        let old = r#"{"is":"message","id":9,"radio":"m1","chat":"p1","text":"x","at":1,"state":"waiting"}"#;
        let Line::Message(m) = serde_json::from_str(old).unwrap() else { panic!() };
        assert_eq!((m.until, m.tries, m.once), (None, None, false));
        assert_eq!(serde_json::to_string(&Line::Message(m)).unwrap(), old);
    }

    #[test]
    fn a_text_for_several_people_stays_together() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let mut store = Store::open(&path);
        assert!(store.last_lot().is_empty());
        let to = ["1", "2", "3"].map(|id| (RADIO.to_string(), with_person(id), format!("Person {id}")));
        store.write_to_all(&to, "Meet at noon", 1000, Care::Hours(6));
        let alone = store.write_with((RADIO, &to[0].1, "Person 1"), "Only you", 1001, Care::Hours(6));
        let ids = |store: &Store| store.last_lot().iter().map(|m| m.id).collect::<Vec<_>>();
        let all = ids(&store);
        assert_eq!((all.len(), store.going().len(), store.last_lot()[0].lot), (3, 4, Some(all[0])));
        // One of them doesn't get it, and it goes out to them again.
        store.settle(all[1], Fate::Lost(Why::TooLong), None);
        let new = store.again(all[1], 1002, Care::Plain).unwrap();
        assert_eq!(ids(&store), [all[0], all[2], new]);
        assert!(store.enough(Which::Lot(all[0])) && !store.enough(Which::Lot(all[0])));
        assert_eq!(store.going().iter().map(|g| g.id).collect::<Vec<_>>(), [alone]);
        assert_eq!(ids(&Store::open(&path)), [all[0], all[2], new], "also after a restart");
        // Only the last one of these counts.
        store.write_to_all(&to[..1], "Never mind", 1003, Care::Plain);
        assert_eq!(store.last_lot().iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["Never mind"]);
    }

    #[test]
    fn what_the_hub_repeats_does_not_pile_up() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("messages"));
        let family = heard(0, "").chat;
        let to = (RADIO, family.as_str(), "Family");
        let first = store.write(RADIO, &family, "Family", "Water at the school", 1000);
        store.hear(RADIO, heard(1, "Thanks"), 1001);
        let last = (1..=5).map(|n| store.write_anew(to, "Water at the school", 1000 + n * 60)).last().unwrap();
        store.write_auto(RADIO, &family, "Family", "Something else", 2000);
        let texts = |store: &Store| {
            store.page(RADIO, &family, None, 10).0.into_iter().map(|m| (m.text, m.auto)).collect::<Vec<_>>()
        };
        let expected = [
            ("Water at the school", false),
            ("Thanks", false),
            ("Water at the school", true),
            ("Something else", true),
        ];
        assert_eq!(texts(&store), expected.map(|(text, auto)| (text.to_string(), auto)));
        assert!(store.message(first).is_some() && store.message(last).unwrap().at == 1300);
    }

    #[test]
    fn the_file_stays_small_and_the_newest_stay() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let mut store = Store::with_room(&path, 20);
        let family = heard(0, "").chat;
        for i in 1..=700 {
            store.hear(RADIO, heard(i, &format!("Number {i}")), i.into());
            store.read(RADIO, &family, store.kept.next - 1);
        }
        assert_eq!(store.kept.messages.len(), 20);
        assert!(store.lines <= 3 * 20 + 501, "{} lines", store.lines);
        assert_eq!(fs::read(&path).unwrap().iter().filter(|b| **b == b'\n').count(), store.lines);
        let store = Store::with_room(&path, 20);
        assert_eq!(texts(&store, &family).first().unwrap().0, "Number 681");
        assert_eq!((store.kept.messages.len(), store.unread()), (20, 0));
    }

    #[test]
    fn what_the_hub_says_never_pushes_people_out() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("messages");
        let mut store = Store::open(&path);
        store.hear(RADIO, heard(1, "?water"), 1);
        let family = heard(0, "").chat;
        for i in 0..2 * MOST_AUTO as i64 {
            store.write_auto(RADIO, &family, "", &format!("Boil it {i}"), i);
        }
        let first = store.page(RADIO, &family, None, 5000).0;
        assert_eq!((first.len(), first[0].text.as_str(), first[0].auto), (MOST_AUTO + 1, "?water", false));
        assert!(first[1].auto && first[1].text == format!("Boil it {MOST_AUTO}"));
        let store = Store::open(&path);
        assert_eq!(store.page(RADIO, &family, None, 5000).0.len(), MOST_AUTO + 1);
        assert!(store.chats()[0].last.auto && store.unread() == 1);
    }

    #[test]
    fn a_card_that_takes_nothing_costs_nothing_that_is_here() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("later");
        let mut store = Store::open(&folder.join("messages"));
        store.hear(RADIO, heard(1, "First"), 1);
        store.hear(RADIO, heard(2, "Second"), 1);
        assert!(store.behind() && store.unread() == 2);
        fs::create_dir(&folder).unwrap();
        store.hear(RADIO, heard(3, "Third"), 1);
        assert!(!store.behind());
        assert_eq!(texts(&Store::open(&folder.join("messages")), &heard(0, "").chat).len(), 3);
    }

    #[test]
    fn text_from_the_air_is_only_text() {
        assert_eq!(clean(" a\r\nb\tc\u{7}\u{1b}[2J \n", 300), "a\nb c[2J");
        assert_eq!(clean_name("Alex\nnext door\0"), "Alex next door");
        assert_eq!(clean(&"é".repeat(400), 300).chars().count(), 300);
        assert_ne!(on_channel("ab", b"c"), on_channel("a", b"bc"));
        assert_eq!(person_in(&with_person("00001234")), Some("00001234"));
        assert_eq!(person_in(&on_channel("p", b"")), None);
    }
}
