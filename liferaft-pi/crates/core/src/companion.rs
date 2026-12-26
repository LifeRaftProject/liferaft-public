//! Talking to a radio that runs MeshCore, over its serial line.
//!
//! MeshCore has several programs. A "companion" speaks in frames, made for a
//! phone or a computer. A repeater and a room server take typed commands, one
//! line at a time. Both are here. The layouts are those of MeshCore 1.19
//! (https://github.com/meshcore-dev/MeshCore).

use crate::bands::Band;
use crate::chat::{
    Channel, Event, Fate, Heard, Kind, Person, Reach, clean, clean_name, on_channel, person_in, with_person,
};
use crate::places::{NOWHERE, Spot};
use crate::radio::{Firmware, Role, Running};
use crate::{hex, unhex};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, VecDeque};

const LONGEST: usize = 176;
/// Bytes of text that fit into one message. On channels the name of the radio
/// is one part of it.
const LONGEST_TEXT: usize = 160;
const CONTACT: usize = 148;
/// Bytes at the start of a key that stand for the whole key.
const SHORT: usize = 6;

/// How a radio uses the air. Radios only hear each other with the same values.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Air {
    /// In kilohertz.
    pub frequency: u32,
    /// In hertz.
    pub bandwidth: u32,
    pub spreading: u8,
    pub coding: u8,
}

/// What MeshCore recommends for the United States and Canada. It names no
/// other values, and says to pick those of one's own country in its app.
/// https://github.com/meshcore-dev/MeshCore/blob/main/docs/faq.md
pub const NORTH_AMERICA: Air = Air { frequency: 910_525, bandwidth: 62_500, spreading: 7, coding: 5 };

impl Air {
    /// The values for a new radio in this region. Nothing where MeshCore
    /// doesn't say any.
    pub fn first(band: &Band) -> Option<Air> {
        (band.name == "US").then_some(NORTH_AMERICA)
    }
}

mod order {
    pub const START: u8 = 1;
    pub const SAY_TO: u8 = 2;
    pub const SAY: u8 = 3;
    pub const CONTACTS: u8 = 4;
    pub const TIME: u8 = 6;
    pub const HELLO: u8 = 7;
    pub const NAME: u8 = 8;
    pub const KEEP_CONTACT: u8 = 9;
    pub const NEXT_MESSAGE: u8 = 10;
    pub const AIR: u8 = 11;
    pub const POWER: u8 = 12;
    pub const FORGET_WAY: u8 = 13;
    pub const RESTART: u8 = 19;
    pub const ABOUT: u8 = 22;
    pub const TELL_KEY: u8 = 23;
    pub const TAKE_KEY: u8 = 24;
    pub const CONTACT: u8 = 30;
    pub const CHANNEL: u8 = 31;
    pub const SET_CHANNEL: u8 = 32;
}

fn frame(payload: &[u8]) -> Vec<u8> {
    let mut out = vec![b'<'];
    out.extend((payload.len() as u16).to_le_bytes());
    out.extend(payload);
    out
}

/// Finds the frames in what a radio sends.
#[derive(Default)]
pub struct Frames(Vec<u8>, u8);

impl Frames {
    /// Frames from the radio. The other direction is only for pretend radios.
    pub fn from_radio() -> Frames {
        Frames(vec![], b'>')
    }

    pub fn feed(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        self.0.extend(bytes);
        let mut out = Vec::new();
        loop {
            let Some(start) = self.0.iter().position(|b| *b == self.1) else {
                self.0.clear();
                return out;
            };
            self.0.drain(..start);
            let Some(head) = self.0.get(1..3) else { return out };
            let bytes = usize::from(u16::from_le_bytes([head[0], head[1]]));
            if bytes == 0 || bytes > LONGEST {
                self.0.drain(..1);
                continue;
            }
            if self.0.len() < 3 + bytes {
                return out;
            }
            out.push(self.0[3..3 + bytes].to_vec());
            self.0.drain(..3 + bytes);
        }
    }
}

/// Text that ends at the first zero.
fn text(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len());
    clean(&String::from_utf8_lossy(&bytes[..end]), 300)
}

fn four(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

/// A name in a field of 32 bytes. Cut between letters, never inside one.
fn name_field(name: &str) -> [u8; 32] {
    let mut out = [0; 32];
    let mut end = name.len().min(31);
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    out[..end].copy_from_slice(&name.as_bytes()[..end]);
    out
}

/// What a companion has said about itself so far, and what to ask next.
#[derive(Clone, Default, PartialEq)]
pub struct Companion {
    pub name: Option<String>,
    key: Option<Vec<u8>>,
    air: Option<Air>,
    power: Option<u8>,
    version: Option<String>,
    board: Option<String>,
    room: u8,
    channels: BTreeMap<u8, Option<Vec<u8>>>,
    contacts: Vec<Vec<u8>>,
    all_contacts: bool,
    /// `Some(None)` if the radio doesn't give it away.
    secret: Option<Option<Vec<u8>>>,
    asked: Option<u8>,
}

/// More than any radio has.
const MOST_CONTACTS: usize = 1000;
const MOST_CHANNELS: u8 = 64;

impl Companion {
    /// The first question. Only a companion answers it.
    pub fn hello() -> Vec<u8> {
        let mut out = vec![order::START, 1, 0, 0, 0, 0, 0, 0];
        out.extend(b"Life Raft");
        frame(&out)
    }

    pub fn known(&self) -> bool {
        self.key.is_some()
    }

    /// The next question, until everything has been told. One at a time, each
    /// after the answer to the one before.
    pub fn question(&mut self) -> Option<Vec<u8>> {
        let ask = if !self.known() {
            return Some(Companion::hello());
        } else if self.version.is_none() {
            vec![order::ABOUT, 3]
        } else if self.secret.is_none() {
            vec![order::TELL_KEY]
        } else if (self.channels.len() as u8) < self.room.min(MOST_CHANNELS) {
            vec![order::CHANNEL, self.channels.len() as u8]
        } else if !self.all_contacts {
            vec![order::CONTACTS]
        } else {
            self.asked = None;
            return None;
        };
        self.asked = Some(ask[0]);
        Some(frame(&ask))
    }

    /// Gives the radio the time, in seconds since 1970. It has no clock that
    /// goes on without power.
    pub fn set_time(seconds: u32) -> Vec<u8> {
        frame(&[&[order::TIME][..], &seconds.to_le_bytes()].concat())
    }

    /// The radio keeps messages until somebody asks for them.
    pub fn any_messages() -> Vec<u8> {
        frame(&[order::NEXT_MESSAGE])
    }

    /// Lets the radio tell the whole mesh who it is, with its key. Others can
    /// only write to it alone after that.
    pub fn hello_all() -> Vec<u8> {
        frame(&[order::HELLO, 1])
    }

    /// Asks for what the radio knows about somebody by now.
    pub fn about(&mut self, key: &[u8]) -> Vec<u8> {
        self.asked = Some(order::CONTACT);
        frame(&[&[order::CONTACT], key].concat())
    }

    /// Lets the next text to somebody go out by every way there is, because
    /// the known one didn't work.
    pub fn forget_way(&self, chat: &str) -> Option<Vec<u8>> {
        Some(frame(&[&[order::FORGET_WAY], &self.contact(chat)?[..32]].concat()))
    }

    /// Asks for one channel again, after a change.
    pub fn channel(&mut self, index: u8) -> Vec<u8> {
        self.asked = Some(order::CHANNEL);
        frame(&[order::CHANNEL, index])
    }

    /// Takes in one frame. The answer to a question is complete with it
    /// unless it is part of a list.
    pub fn hear(&mut self, said: &[u8]) -> Said {
        let Some((kind, rest)) = said.split_first() else { return Said::Nothing };
        match kind {
            0 => return Said::Done,
            6 => {
                let sent = four(said, 2).zip(four(said, 6)).filter(|(ack, _)| *ack != 0);
                return sent.map_or(Said::Done, |(ack, wait)| Said::Sent { ack, wait, everywhere: said[1] != 0 });
            }
            1 | 15 => {
                // Whatever was asked for isn't there.
                match self.asked.take() {
                    Some(order::TELL_KEY) => self.secret = Some(None),
                    Some(order::CHANNEL) => {
                        self.channels.insert(self.channels.len() as u8, None);
                    }
                    Some(order::CONTACTS) => self.all_contacts = true,
                    Some(order::ABOUT) => self.version = Some(String::new()),
                    _ => {}
                }
                return Said::Refused;
            }
            2 => {
                self.contacts.clear();
                return Said::More;
            }
            3 if self.asked == Some(order::CONTACT) => {
                self.asked = None;
                if said.len() == CONTACT {
                    match self.contacts.iter().position(|c| c[..32] == rest[..32]) {
                        Some(at) => self.contacts[at] = rest.to_vec(),
                        None if self.contacts.len() < MOST_CONTACTS => self.contacts.push(rest.to_vec()),
                        None => {}
                    }
                }
            }
            3 => {
                if said.len() == CONTACT && self.contacts.len() < MOST_CONTACTS {
                    self.contacts.push(rest.to_vec());
                }
                return Said::More;
            }
            4 => self.all_contacts = true,
            5 if said.len() >= 58 => {
                self.power = Some(said[2]);
                self.key = Some(said[4..36].to_vec());
                self.air = four(said, 48).zip(four(said, 52)).map(|(frequency, bandwidth)| Air {
                    frequency,
                    bandwidth,
                    spreading: said[56],
                    coding: said[57],
                });
                self.name = Some(text(&said[58..]).chars().take(40).collect()).filter(|n: &String| !n.is_empty());
            }
            13 if said.len() >= 4 => {
                self.room = said[3];
                self.board = said.get(20..60).map(text).filter(|t| !t.is_empty());
                self.version = Some(said.get(60..80).map(text).unwrap_or_default());
            }
            14 if said.len() == 65 => self.secret = Some(Some(rest.to_vec())),
            18 if said.len() == 50 => {
                let used = said[34..].iter().any(|b| *b != 0);
                if said[1] < MOST_CHANNELS {
                    self.channels.insert(said[1], used.then(|| rest[1..].to_vec()));
                }
            }
            16 if said.len() > 16 => return Said::Text(self.private(said)),
            17 if said.len() > 11 => return Said::Text(self.public(said)),
            10 => return Said::NoMessages,
            0x80 | 0x81 if rest.len() >= 32 => return Said::AskAbout(rest[..32].to_vec()),
            0x82 => {
                let ack = four(said, 1).filter(|ack| *ack != 0);
                return ack.map_or(Said::Nothing, |ack| Said::News(Event::Fate(ack, Fate::Arrived)));
            }
            0x83 => return Said::MessageWaits,
            // It has forgotten somebody to make room for somebody else.
            0x8F if rest.len() >= 32 => {
                self.contacts.retain(|c| c[..32] != rest[..32]);
                return Said::News(Event::People);
            }
            0x80.. => return Said::Nothing,
            _ => {}
        }
        Said::Done
    }

    fn public(&self, said: &[u8]) -> Heard {
        let whole = text(&said[11..]);
        // Channels carry the name inside the text.
        let (from, words) = whole.split_once(": ").unwrap_or(("?", &whole));
        let known = self.channels().into_iter().find(|c| c.index == u32::from(said[4]));
        let (chat, channel) =
            known.map_or_else(|| (on_channel(&said[4].to_string(), &[]), said[4].to_string()), |c| (c.chat, c.name));
        Heard {
            chat,
            channel,
            from: clean_name(from),
            who: None,
            text: words.into(),
            sent: four(said, 7).filter(|t| *t > 0).map(i64::from),
            hops: hops(said[5]),
            signal: Some(f32::from(said[1] as i8) / 4.0),
            packet: None,
            reply: None,
            sign: false,
        }
    }

    fn private(&self, said: &[u8]) -> Heard {
        let who = hex(&said[4..10]);
        // Room servers sign with four bytes before the text.
        let start = if said[11] == 2 { 20 } else { 16 };
        Heard {
            chat: with_person(&who),
            channel: String::new(),
            from: self.contacts.iter().find(|c| c.starts_with(&said[4..10])).map_or(who.clone(), |c| called(c)),
            who: Some(who),
            text: said.get(start..).map(text).unwrap_or_default(),
            sent: four(said, 12).filter(|t| *t > 0).map(i64::from),
            hops: hops(said[10]),
            signal: Some(f32::from(said[1] as i8) / 4.0),
            packet: None,
            reply: None,
            sign: false,
        }
    }

    pub fn channels(&self) -> Vec<Channel> {
        let used = self.channels.iter().filter_map(|(i, c)| Some((*i, c.as_ref()?)));
        used.map(|(i, c)| {
            let (name, key) = (clean_name(&text(&c[..32])), &c[32..]);
            let open = hex(key) == PUBLIC_KEY || hashtag_key(&name).is_some_and(|k| k == key);
            Channel { index: i.into(), chat: on_channel(&name, key), open, name }
        })
        .collect()
    }

    /// Everybody that the radio knows.
    pub fn people(&self) -> Vec<Person> {
        self.contacts.iter().map(|c| person(c)).collect()
    }

    /// The name of this radio in the hub's files.
    pub fn id(&self) -> Option<String> {
        self.key.as_ref().map(|k| format!("c{}", hex(&k[..SHORT])))
    }

    fn contact(&self, chat: &str) -> Option<&[u8]> {
        let key = unhex(person_in(chat)?).filter(|k| k.len() == SHORT)?;
        self.contacts.iter().find(|c| c.starts_with(&key)).map(Vec::as_slice)
    }

    /// Where another channel fits in.
    pub fn free_place(&self) -> Option<u8> {
        (0..self.room.min(MOST_CHANNELS)).find(|i| !matches!(self.channels.get(i), Some(Some(_))))
    }

    /// Bytes that fit into one text for this conversation.
    pub fn room(&self, chat: &str) -> usize {
        let name = self.name.as_ref().map_or(0, |n| n.len() + 2);
        if person_in(chat).is_some() { LONGEST_TEXT } else { LONGEST_TEXT.saturating_sub(name) }
    }

    pub fn running(&self) -> Running {
        Running {
            firmware: Firmware::MeshCore,
            version: self.version.clone().unwrap_or_default(),
            env: None,
            role: Some(Role::CompanionUsb),
            board: self.board.clone(),
        }
    }

    /// In kilohertz, once it has said that.
    pub fn frequency(&self) -> Option<u32> {
        self.air.map(|a| a.frequency)
    }

    /// Others only hear it if they use the same values.
    pub fn speed(&self) -> Option<String> {
        self.air.map(|a| format!("{} MHz", f64::from(a.frequency) / 1000.0))
    }

    /// It has told everything that the hub asks for.
    pub fn is_whole(&self) -> bool {
        self.version.is_some() && self.settings().is_some()
    }

    pub fn settings(&self) -> Option<Settings> {
        Some(Settings {
            what: WHAT.into(),
            name: self.name.clone().unwrap_or_default(),
            secret: self.secret.clone()?.map(|k| hex(&k)),
            air: self.air?,
            power: self.power?,
            channels: self.channels.iter().filter_map(|(i, c)| Some((*i, hex(c.as_ref()?)))).collect(),
            contacts: self.contacts.iter().map(|c| hex(c)).collect(),
        })
    }
}

impl std::fmt::Debug for Companion {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Companion {:?}", self.name)
    }
}

/// Without a path the message came straight, or by a way nobody counted.
fn hops(path: u8) -> Option<u32> {
    (path != 0xFF).then_some(u32::from(path & 0x3F))
}

/// The key of the channel that every MeshCore radio starts with.
const PUBLIC_KEY: &str = "8b3387e9c5cdea6ac9e5edbaa115cd72";

/// The key of a channel such as "#colby". Whoever knows the name has it.
fn hashtag_key(name: &str) -> Option<[u8; 16]> {
    (name.len() > 1 && name.starts_with('#')).then(|| Sha256::digest(name)[..16].try_into().expect("16 bytes"))
}

fn called(contact: &[u8]) -> String {
    clean_name(&text(&contact[99..131]))
}

fn person(contact: &[u8]) -> Person {
    let id = hex(&contact[..SHORT]);
    let kind = match contact[32] {
        2 => Kind::Repeater,
        3 => Kind::Room,
        4 => Kind::Sensor,
        _ => Kind::Person,
    };
    let degrees = |at| four(contact, at).map(|n| f64::from(n as i32) / 1e6);
    let good = |(lat, lon): &(f64, f64)| lat.abs() <= 90.0 && lon.abs() <= 180.0 && (*lat, *lon) != (0.0, 0.0);
    Person {
        name: Some(called(contact)).filter(|n| !n.is_empty()).unwrap_or_else(|| id.clone()),
        id,
        kind,
        // By the clock of the radio here. The others may have a wrong one.
        heard: four(contact, 143).filter(|t| *t > 0).map(i64::from),
        hops: hops(contact[34]),
        signal: None,
        battery: None,
        at: degrees(135).zip(degrees(139)).filter(good),
        favorite: contact[33] & 1 != 0,
        reach: if kind == Kind::Person { Reach::Yes } else { Reach::NoTexts },
    }
}

/// What a frame meant for the conversation.
#[derive(Clone, Debug, PartialEq)]
pub enum Said {
    /// The answer is complete.
    Done,
    /// A text for one person is on its way. `ack` is what their radio will
    /// say, and `wait` how long that should take, in milliseconds. Without a
    /// known way it goes everywhere.
    Sent {
        ack: u32,
        wait: u32,
        everywhere: bool,
    },
    /// There is something new about the person with this key.
    AskAbout(Vec<u8>),
    News(Event),
    /// Part of a list. The rest follows by itself.
    More,
    Refused,
    Text(Heard),
    NoMessages,
    /// Something came in over the air and can be asked for.
    MessageWaits,
    Nothing,
}

/// A text for a conversation. `None` if it is empty, too long, or for a
/// channel or person that isn't there. `attempt` counts up from 0 when a text
/// for one person goes out again with the same time.
pub fn say(radio: &Companion, chat: &str, words: &str, time: u32, attempt: u8) -> Option<Vec<u8>> {
    let words = words.trim();
    if words.is_empty() || words.len() > radio.room(chat) {
        return None;
    }
    let mut out = match person_in(chat) {
        Some(_) => vec![order::SAY_TO, 0, attempt],
        None => vec![order::SAY, 0, radio.channels().iter().find(|c| c.chat == chat)?.index as u8],
    };
    out.extend(time.to_le_bytes());
    if person_in(chat).is_some() {
        out.extend(&radio.contact(chat)?[..SHORT]);
    }
    out.extend(words.as_bytes());
    Some(frame(&out))
}

/// Bytes in the name of a channel.
pub const LONGEST_NAME: usize = 31;

fn set_channel(index: u8, name: &str, key: &[u8]) -> Vec<u8> {
    frame(&[&[order::SET_CHANNEL, index][..], &name_field(name), key].concat())
}

/// A key for a new channel. Whoever knows a name like "#colby" has its key.
/// Any other channel is only for those who get the key from somebody.
pub fn new_key(name: &str) -> [u8; 16] {
    hashtag_key(name).unwrap_or_else(crate::random)
}

/// Puts a channel into the first free place, and says which one that is.
/// `None` if there is no room, or if that is no name or key for a channel.
pub fn add_channel(radio: &Companion, name: &str, key: &[u8]) -> Option<(u8, Vec<u8>)> {
    let place = radio.free_place()?;
    let good = (1..=LONGEST_NAME).contains(&name.len()) && !name.chars().any(char::is_control);
    // Without any key it would be no channel at all.
    let sealed = key.len() == 16 && key.iter().any(|b| *b != 0);
    (good && sealed).then(|| (place, set_channel(place, name, key)))
}

/// Takes a channel away, and says where it was.
pub fn remove_channel(radio: &Companion, chat: &str) -> Option<(u8, Vec<u8>)> {
    let place = radio.channels().into_iter().find(|c| c.chat == chat)?.index as u8;
    Some((place, set_channel(place, "", &[0; 16])))
}

/// For the address of a page or a link.
fn encoded(name: &str) -> String {
    let plain = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_');
    name.bytes().map(|b| if plain(b) { char::from(b).to_string() } else { format!("%{b:02X}") }).collect()
}

fn decoded(text: &str) -> Option<String> {
    let (mut out, mut bytes) = (Vec::new(), text.bytes());
    while let Some(b) = bytes.next() {
        out.push(match b {
            b'%' => {
                let two = [bytes.next()?, bytes.next()?];
                *unhex(std::str::from_utf8(&two).ok()?)?.first()?
            }
            b'+' => b' ',
            b => b,
        });
    }
    String::from_utf8(out).ok()
}

/// What a phone or another hub needs to join a channel. The key is in it.
pub fn channel_link(radio: &Companion, chat: &str) -> Option<String> {
    let index = radio.channels().into_iter().find(|c| c.chat == chat)?.index as u8;
    let channel = radio.channels.get(&index)?.as_ref()?;
    let name = text(&channel[..32]);
    Some(format!("meshcore://channel/add?name={}&secret={}", encoded(&name), hex(&channel[32..])))
}

/// The name and the key in such a link.
pub fn read_channel_link(link: &str) -> Option<(String, Vec<u8>)> {
    let rest = link.trim().strip_prefix("meshcore://channel/add?")?;
    let get = |name: &str| rest.split('&').filter_map(|p| p.split_once('=')).find(|(k, _)| *k == name).map(|(_, v)| v);
    let key = unhex(get("secret")?).filter(|k| k.len() == 16)?;
    Some((clean_name(&decoded(get("name")?)?), key))
}

/// With this link the app on a phone knows the radio at once.
pub fn card(radio: &Companion) -> Option<String> {
    let (name, key) = (radio.name.as_ref()?, radio.key.as_ref()?);
    Some(format!("meshcore://contact/add?name={}&public_key={}&type=1", encoded(name), hex(key)))
}

const WHAT: &str = "Life Raft copy of MeshCore settings 1";

/// The settings of a companion. The private key is one of them.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    what: String,
    name: String,
    secret: Option<String>,
    air: Air,
    power: u8,
    channels: BTreeMap<u8, String>,
    contacts: Vec<String>,
}

impl std::fmt::Debug for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Settings of {:?}", self.name)
    }
}

impl Settings {
    pub fn read(text: &[u8]) -> Option<Settings> {
        serde_json::from_slice::<Settings>(text).ok().filter(|s| s.what == WHAT)
    }

    /// The private key is among them, so the radio keeps its identity.
    pub fn complete(&self) -> bool {
        self.secret.is_some()
    }

    /// Whether a radio that says `now` has taken these in.
    pub fn taken(&self, now: &Settings) -> bool {
        let same_key = self.secret.is_none() || self.secret == now.secret;
        same_key && (&self.name, self.air) == (&now.name, now.air)
    }

    /// What to send to a radio with fresh software, each after the answer to
    /// the one before. It starts again after the last one.
    pub fn put_back(&self) -> Option<Vec<Vec<u8>>> {
        let mut orders = Vec::new();
        let mut add = |kind: u8, rest: &[u8]| orders.push(frame(&[&[kind], rest].concat()));
        if let Some(secret) = &self.secret {
            add(order::TAKE_KEY, &unhex(secret)?);
        }
        if !self.name.is_empty() {
            add(order::NAME, self.name.as_bytes());
        }
        add(order::AIR, &air_bytes(self.air));
        add(order::POWER, &[self.power]);
        for (index, channel) in &self.channels {
            add(order::SET_CHANNEL, &[&[*index], unhex(channel)?.as_slice()].concat());
        }
        for contact in &self.contacts {
            add(order::KEEP_CONTACT, &unhex(contact)?);
        }
        add(order::RESTART, b"reboot");
        Some(orders)
    }
}

fn air_bytes(air: Air) -> Vec<u8> {
    [&air.frequency.to_le_bytes()[..], &air.bandwidth.to_le_bytes(), &[air.spreading, air.coding]].concat()
}

/// A name and, if there are any, the settings for the owner's region, for a
/// radio with fresh software. MeshCore comes with those for Europe.
pub fn first_settings(name: &str, air: Option<Air>) -> Option<Vec<Vec<u8>>> {
    let name = name.trim();
    if name.is_empty() || name.len() > 31 {
        return None;
    }
    let mut orders = vec![frame(&[&[order::NAME], name.as_bytes()].concat())];
    orders.extend(air.map(|air| frame(&[&[order::AIR][..], &air_bytes(air)].concat())));
    orders.push(frame(&[&[order::RESTART][..], b"reboot"].concat()));
    Some(orders)
}

// -------------------------------------------------- repeaters, line by line

/// What a repeater or a room server is asked for. Those that it doesn't know
/// are left out.
const WISHES: [&str; 17] = [
    "name",
    "prv.key",
    "radio",
    "tx",
    "lat",
    "lon",
    "repeat",
    "advert.interval",
    "flood.advert.interval",
    "flood.max",
    "af",
    "rxdelay",
    "txdelay",
    "direct.txdelay",
    "guest.password",
    "allow.read.only",
    "owner.info",
];

/// A conversation with a repeater, one line at a time.
#[derive(Clone, Default, PartialEq)]
pub struct Repeater {
    version: Option<String>,
    board: Option<String>,
    values: BTreeMap<String, String>,
    left: VecDeque<String>,
    asked: Option<String>,
}

impl Repeater {
    /// The first question. A line before it ends whatever was half typed.
    pub fn hello() -> Vec<u8> {
        b"\rver\r".to_vec()
    }

    pub fn known(&self) -> bool {
        self.version.is_some()
    }

    pub fn question(&mut self) -> Option<Vec<u8>> {
        let ask = if self.version.is_none() {
            "ver".to_string()
        } else if self.board.is_none() {
            self.left = WISHES.iter().map(|w| format!("get {w}")).collect();
            "board".into()
        } else {
            self.left.pop_front()?
        };
        self.asked = Some(ask.clone());
        Some(format!("{ask}\r").into_bytes())
    }

    /// Takes in one line. `true` if it was the answer to the question.
    pub fn hear(&mut self, line: &str) -> bool {
        // It repeats what was typed and puts an arrow before its answer.
        let Some((_, said)) = line.split_once("-> ") else { return false };
        let said: String = said.trim().chars().filter(|c| !c.is_control()).take(300).collect();
        let asked = self.asked.take().unwrap_or_else(|| "ver".into());
        match asked.as_str() {
            // Such as "v1.19.0-a292187 (Build: 20 Dec 2026)".
            "ver" => {
                if !said.starts_with('v') || !said.contains("(Build:") {
                    return false;
                }
                self.version = said.split(' ').next().map(str::to_string);
            }
            "board" => self.board = Some(said),
            other => {
                if let (Some(name), Some(value)) = (other.strip_prefix("get "), said.strip_prefix("> ")) {
                    self.values.insert(name.into(), value.into());
                }
            }
        }
        true
    }

    pub fn name(&self) -> Option<String> {
        self.values.get("name").map(|n| n.chars().take(40).collect())
    }

    /// As for a companion.
    pub fn frequency(&self) -> Option<u32> {
        let mhz: f64 = self.values.get("radio")?.split(',').next()?.trim().parse().ok()?;
        (0.0..100_000.0).contains(&mhz).then_some((mhz * 1000.0).round() as u32)
    }

    pub fn speed(&self) -> Option<String> {
        Some(format!("{} MHz", self.values.get("radio")?.split(',').next()?.trim()))
    }

    pub fn is_whole(&self) -> bool {
        self.version.is_some() && self.frequency().is_some()
    }

    pub fn running(&self) -> Running {
        Running {
            firmware: Firmware::MeshCore,
            version: self.version.clone().unwrap_or_default(),
            env: None,
            // The two answer alike, apart from this one.
            role: Some(if self.values.contains_key("allow.read.only") { Role::RoomServer } else { Role::Repeater }),
            board: self.board.clone(),
        }
    }

    pub fn settings(&self) -> Option<Lines> {
        (!self.values.is_empty()).then(|| Lines { what: WHAT_LINES.into(), values: self.values.clone() })
    }
}

impl std::fmt::Debug for Repeater {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Repeater {:?}", self.name())
    }
}

const WHAT_LINES: &str = "Life Raft copy of MeshCore repeater settings 1";

/// The settings of a repeater or a room server. The password for managing it
/// can't be read, so it goes back to the usual one.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Lines {
    what: String,
    values: BTreeMap<String, String>,
}

impl std::fmt::Debug for Lines {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Settings of {:?}", self.values.get("name"))
    }
}

impl Lines {
    pub fn read(text: &[u8]) -> Option<Lines> {
        serde_json::from_slice::<Lines>(text).ok().filter(|s| s.what == WHAT_LINES)
    }

    pub fn complete(&self) -> bool {
        self.values.get("prv.key").is_some_and(|k| unhex(k).is_some_and(|k| k.len() == 64))
    }

    /// Whether a radio that says `now` has taken these in.
    pub fn taken(&self, now: &Lines) -> bool {
        ["name", "prv.key", "radio"].iter().all(|w| self.values.get(*w).is_none_or(|v| now.values.get(*w) == Some(v)))
    }

    pub fn put_back(&self) -> Vec<Vec<u8>> {
        let known = self.values.iter().filter(|(name, _)| WISHES.contains(&name.as_str()));
        let plain = known.filter(|(_, value)| !value.contains(['\r', '\n']));
        let mut orders: Vec<_> = plain.map(|(name, value)| format!("set {name} {value}\r").into_bytes()).collect();
        orders.push(b"reboot\r".to_vec());
        orders
    }
}

/// The orders for a repeater with fresh software. Without a password of one's
/// own, everybody who knows the usual one could change it.
pub fn first_lines(name: &str, password: &str, air: Option<Air>) -> Option<Vec<Vec<u8>>> {
    let (name, password) = (name.trim(), password.trim());
    let plain = |t: &str, most: usize| (1..=most).contains(&t.len()) && !t.chars().any(char::is_control);
    if !plain(name, 31) || !plain(password, 15) || password.len() < 8 {
        return None;
    }
    let mut orders = vec![format!("set name {name}")];
    orders.extend(air.map(|Air { frequency, bandwidth, spreading, coding }| {
        let (mhz, khz) = (f64::from(frequency) / 1000.0, f64::from(bandwidth) / 1000.0);
        format!("set radio {mhz:.3},{khz},{spreading},{coding}")
    }));
    orders.extend([format!("password {password}"), "reboot".into()]);
    Some(orders.into_iter().map(|o| format!("{o}\r").into_bytes()).collect())
}

/// Cuts what comes in into lines.
#[derive(Default)]
pub struct LineReader(Vec<u8>);

impl LineReader {
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<String> {
        let mut out = Vec::new();
        for b in bytes {
            if matches!(b, b'\n' | b'\r') {
                if !self.0.is_empty() {
                    out.push(String::from_utf8_lossy(&self.0).into_owned());
                    self.0.clear();
                }
            } else if self.0.len() < 1000 {
                self.0.push(*b);
            }
        }
        out
    }
}

// --------------------------------------------------------- pretend radios

/// A companion made of nothing, for the preview and the tests.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Pretend {
    pub board: String,
    pub version: String,
    name: String,
    secret: Vec<u8>,
    air: Air,
    power: u8,
    channels: BTreeMap<u8, Vec<u8>>,
    contacts: Vec<Vec<u8>>,
    #[serde(skip)]
    waiting: Vec<u8>,
    #[serde(skip)]
    messages: VecDeque<Vec<u8>>,
    /// Texts that somebody sent through it, with the place of the channel.
    #[serde(skip)]
    pub sent: Vec<(u32, String)>,
    /// Texts for one person alone, with which try it was.
    #[serde(skip)]
    pub told: Vec<(String, u8, String)>,
    /// Alex is out of reach by the known way.
    #[serde(skip)]
    pub moved: bool,
    /// Alex is out of reach altogether.
    #[serde(skip)]
    pub away: bool,
    /// Somebody has told it to start again.
    #[serde(skip)]
    pub restart: bool,
}

/// `way` is how many others pass a text on, or 0xFF if nobody knows.
fn contact(name: &str, number: u8, kind: u8, way: u8, at: (f64, f64), minutes: i64) -> Vec<u8> {
    let mut out = vec![0; CONTACT - 1];
    out[..32].fill(number);
    (out[32], out[33], out[34]) = (kind, (number == ALEX).into(), way);
    out[99..131].copy_from_slice(&name_field(name));
    let heard = (jiff::Timestamp::now().as_second() - minutes * 60).max(0) as u32;
    out[131..135].copy_from_slice(&heard.to_le_bytes());
    out[135..139].copy_from_slice(&((at.0 * 1e6) as i32).to_le_bytes());
    out[139..143].copy_from_slice(&((at.1 * 1e6) as i32).to_le_bytes());
    out[143..147].copy_from_slice(&heard.to_le_bytes());
    out
}

/// The one who answers.
const ALEX: u8 = 9;

/// "Public", with the key that everybody has.
fn public_channel() -> Vec<u8> {
    [&name_field("Public")[..], &unhex(PUBLIC_KEY).unwrap_or_default()].concat()
}

impl Pretend {
    pub fn fresh(board: &str, version: &str, number: u8) -> Pretend {
        Pretend {
            board: board.into(),
            version: version.into(),
            name: format!("{number:02X}{number:02X}{number:02X}{number:02X}"),
            secret: vec![number; 64],
            air: Air { frequency: 869_618, bandwidth: 62_500, spreading: 8, coding: 5 },
            power: 22,
            channels: [(0, public_channel())].into(),
            contacts: vec![],
            waiting: vec![],
            messages: VecDeque::new(),
            sent: vec![],
            told: vec![],
            moved: false,
            away: false,
            restart: false,
        }
    }

    pub fn used(board: &str, version: &str, number: u8) -> Pretend {
        let family = [&name_field("Family")[..], &[7; 16]].concat();
        Pretend {
            name: "Robin's house".into(),
            air: NORTH_AMERICA,
            channels: [(0, public_channel()), (1, family)].into(),
            contacts: vec![
                contact("Alex next door", ALEX, 1, 0, (44.6167, -32.3423), 4),
                contact("Ridge repeater", 10, 2, 0, (44.6343, -32.3288), 11),
                contact("Sam in Colby", 11, 1, 0xFF, (0.0, 0.0), 190),
                contact("Colby room", 12, 3, 1, (44.6267, -32.4381), 45),
            ],
            ..Pretend::fresh(board, version, number)
        }
    }

    pub fn named(self, name: &str) -> Pretend {
        Pretend { name: name.into(), ..self }
    }

    /// The same friends, but around another place.
    pub fn around(mut self, middle: Spot) -> Pretend {
        for contact in &mut self.contacts {
            let place = |from: usize| four(contact, from).map_or(0.0, |n| f64::from(n as i32) / 1e6);
            let (lat, lon) = (place(135), place(139));
            // Some don't say where they are.
            if (lat, lon) != (0.0, 0.0) {
                let at = (lat - NOWHERE.lat + middle.lat, lon - NOWHERE.lon + middle.lon);
                contact[135..139].copy_from_slice(&((at.0 * 1e6) as i32).to_le_bytes());
                contact[139..143].copy_from_slice(&((at.1 * 1e6) as i32).to_le_bytes());
            }
        }
        self
    }

    /// A message from somebody else arrives. Returns what the radio says.
    pub fn receive(&mut self, channel: u8, words: &str, time: u32) -> Vec<u8> {
        let mut said = vec![17, 25, 0, 0, channel, 2, 0];
        said.extend(time.to_le_bytes());
        said.extend(format!("Alex next door: {words}").as_bytes());
        self.messages.push_back(said);
        self.answer(&[0x83])
    }

    /// The same for this radio alone.
    pub fn receive_alone(&mut self, words: &str, time: u32) -> Vec<u8> {
        let mut said = vec![16, 25, 0, 0];
        said.extend([ALEX; SHORT]);
        said.extend([2, 0]);
        said.extend(time.to_le_bytes());
        said.extend(words.as_bytes());
        self.messages.push_back(said);
        self.answer(&[0x83])
    }

    /// Somebody new says hello, or somebody known has a new name.
    pub fn meet(&mut self, name: &str, number: u8) -> Vec<u8> {
        self.contacts.retain(|c| c[0] != number);
        self.contacts.push(contact(name, number, 1, 0, (44.6021, -32.3594), 0));
        self.answer(&[&[0x80][..], &[number; 32]].concat())
    }

    /// Takes a text for one person. Only Alex answers, and after moving only
    /// to one that goes everywhere.
    fn tell(&mut self, rest: &[u8]) -> Vec<u8> {
        let Some(at) = self.contacts.iter().position(|c| c.starts_with(&rest[6..12])) else {
            return self.answer(&[1, 2]);
        };
        let (everywhere, text) = (self.contacts[at][34] == 0xFF, String::from_utf8_lossy(&rest[12..]).into_owned());
        self.told.push((called(&self.contacts[at]), rest[1], text));
        let ack = crc32fast::hash(rest).max(1).to_le_bytes();
        let mut out = self.answer(&[&[6, everywhere.into()][..], &ack, &400u32.to_le_bytes()].concat());
        if self.contacts[at][0] == ALEX && !self.away && (everywhere || !self.moved) {
            out.extend(self.answer(&[&[0x82][..], &ack, &350u32.to_le_bytes()].concat()));
        }
        out
    }

    fn answer(&self, payload: &[u8]) -> Vec<u8> {
        let mut out = frame(payload);
        out[0] = b'>';
        out
    }

    pub fn talk(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut frames = Frames(std::mem::take(&mut self.waiting), b'<');
        let mut out = Vec::new();
        for asked in frames.feed(bytes) {
            out.extend(self.order(&asked));
        }
        self.waiting = frames.0;
        out
    }

    fn order(&mut self, asked: &[u8]) -> Vec<u8> {
        let rest = &asked[1..];
        match asked[0] {
            order::START => {
                let mut said = vec![5, 1, self.power, 22];
                said.extend(&self.secret[..32]);
                said.resize(48, 0);
                said.extend(air_bytes(self.air));
                said.extend(self.name.as_bytes());
                return self.answer(&said);
            }
            order::ABOUT => {
                let mut said = vec![13, 9, 175, 4, 0, 0, 0, 0];
                said.extend(b"20 Dec 2026\0");
                said.extend(name_field(&self.board));
                said.resize(60, 0);
                said.extend(self.version.as_bytes());
                said.resize(80, 0);
                return self.answer(&said);
            }
            order::TELL_KEY => return self.answer(&[&[14], self.secret.as_slice()].concat()),
            order::CHANNEL if rest[0] < 4 => {
                let channel = self.channels.get(&rest[0]).cloned().unwrap_or(vec![0; 48]);
                return self.answer(&[&[18, rest[0]], channel.as_slice()].concat());
            }
            order::CONTACTS => {
                let mut out = self.answer(&[&[2][..], &(self.contacts.len() as u32).to_le_bytes()].concat());
                for contact in &self.contacts {
                    out.extend(self.answer(&[&[3], contact.as_slice()].concat()));
                }
                out.extend(self.answer(&[4, 0, 0, 0, 0]));
                return out;
            }
            order::NEXT_MESSAGE => {
                let next = self.messages.pop_front().unwrap_or(vec![10]);
                return self.answer(&next);
            }
            order::SAY if rest.len() > 6 => {
                if !self.channels.contains_key(&rest[1]) {
                    return self.answer(&[1, 2]);
                }
                self.sent.push((rest[1].into(), String::from_utf8_lossy(&rest[6..]).into_owned()));
            }
            order::SAY_TO if rest.len() > 12 => return self.tell(rest),
            order::HELLO => {}
            order::FORGET_WAY if rest.len() == 32 => {
                self.contacts.iter_mut().filter(|c| c[..32] == *rest).for_each(|c| c[34] = 0xFF);
            }
            order::CONTACT if rest.len() == 32 => {
                let Some(contact) = self.contacts.iter().find(|c| c[..32] == *rest) else {
                    return self.answer(&[1, 2]);
                };
                return self.answer(&[&[3], contact.as_slice()].concat());
            }
            order::TAKE_KEY if rest.len() == 64 => self.secret = rest.to_vec(),
            order::NAME => self.name = String::from_utf8_lossy(rest).into_owned(),
            order::AIR if rest.len() == 10 => {
                let number = |at: usize| four(rest, at).unwrap_or(0);
                self.air = Air { frequency: number(0), bandwidth: number(4), spreading: rest[8], coding: rest[9] };
            }
            order::POWER => self.power = rest[0],
            order::SET_CHANNEL if rest.len() == 49 => {
                self.channels.insert(rest[0], rest[1..].to_vec());
                self.channels.retain(|_, c| c[32..].iter().any(|b| *b != 0));
            }
            order::KEEP_CONTACT if asked.len() == CONTACT => self.contacts.push(rest.to_vec()),
            order::TIME if rest.len() == 4 => {}
            order::RESTART => {
                self.restart = true;
                return vec![];
            }
            _ => return self.answer(&[1, 1]),
        }
        self.answer(&[0])
    }
}

/// A repeater made of nothing.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct PretendRepeater {
    pub values: BTreeMap<String, String>,
    pub board: String,
    pub version: String,
    #[serde(skip)]
    line: Vec<u8>,
    #[serde(skip)]
    pub restart: bool,
}

impl PretendRepeater {
    pub fn fresh(board: &str, version: &str, number: u8) -> PretendRepeater {
        let values = [
            ("name", "Repeater".to_string()),
            ("prv.key", hex(&[number; 64])),
            ("radio", "869.618,62.5,8,5".into()),
            ("tx", "22".into()),
            ("repeat", "on".into()),
        ];
        let values = values.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
        PretendRepeater { values, board: board.into(), version: version.into(), line: vec![], restart: false }
    }

    pub fn talk(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        for b in bytes {
            if *b != b'\r' {
                self.line.push(*b);
                out.push(*b);
                continue;
            }
            let line = String::from_utf8_lossy(&std::mem::take(&mut self.line)).into_owned();
            self.restart |= line == "reboot";
            let said = match line.split_once(' ') {
                None if line == "ver" => format!("{} (Build: 20 Dec 2026)", self.version),
                None if line == "board" => self.board.clone(),
                None if line == "reboot" || line.is_empty() => String::new(),
                Some(("get", name)) => match self.values.get(name) {
                    Some(value) => format!("> {value}"),
                    None => format!("??: {name}"),
                },
                Some(("set", pair)) => match pair.split_once(' ') {
                    Some((name, value)) => {
                        self.values.insert(name.into(), value.into());
                        "OK".into()
                    }
                    None => "Error".into(),
                },
                Some(("password", _)) => "password now set".into(),
                _ => "Unknown command".into(),
            };
            out.extend(b"\r\n");
            if !said.is_empty() {
                out.extend(format!("  -> {said}\r\n").as_bytes());
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Asks one question after the other until everything is known.
    fn meet(radio: &mut Pretend) -> Companion {
        let mut known = Companion::default();
        let mut frames = Frames::from_radio();
        let mut questions = 0;
        while let Some(ask) = known.question() {
            questions += 1;
            assert!(questions < 50, "goes round in circles");
            for piece in radio.talk(&ask).chunks(5) {
                for f in frames.feed(piece) {
                    known.hear(&f);
                }
            }
        }
        known
    }

    #[test]
    fn a_companion_introduces_itself() {
        let known = meet(&mut Pretend::used("Heltec V4", "v1.19.0-a292187", 3));
        assert_eq!(known.name.as_deref(), Some("Robin's house"));
        let running = known.running();
        assert_eq!((running.version.as_str(), running.board.as_deref()), ("v1.19.0-a292187", Some("Heltec V4")));
        assert_eq!((known.air, known.frequency()), (Some(NORTH_AMERICA), Some(910_525)));
        let names: Vec<_> = known.channels().into_iter().map(|c| (c.index, c.name)).collect();
        assert_eq!(names, [(0, "Public".into()), (1, "Family".into())]);
        assert_eq!(known.id().as_deref(), Some("c030303030303"));
    }

    fn chat(known: &Companion, name: &str) -> String {
        known.channels().into_iter().find(|c| c.name == name).expect("the channel").chat
    }

    /// What it makes of an answer.
    fn listen(known: &mut Companion, bytes: &[u8]) -> Vec<Said> {
        Frames::from_radio().feed(bytes).iter().map(|f| known.hear(f)).collect()
    }

    #[test]
    fn people_have_a_place_and_a_kind() {
        let mut radio = Pretend::used("T", "v1", 3);
        let mut known = meet(&mut radio);
        let people = known.people();
        let alex = &people[0];
        assert_eq!((alex.id.as_str(), alex.name.as_str()), ("090909090909", "Alex next door"));
        assert!(alex.favorite && alex.heard.is_some() && alex.hops == Some(0) && alex.reach == Reach::Yes);
        let (lat, lon) = alex.at.unwrap();
        assert!((lat - 44.6167).abs() < 1e-5 && (lon + 32.3423).abs() < 1e-5);
        let kinds: Vec<_> = people.iter().map(|p| (p.kind, p.hops, p.at.is_some())).collect();
        let expected = [
            (Kind::Person, Some(0), true),
            (Kind::Repeater, Some(0), true),
            (Kind::Person, None, false),
            (Kind::Room, Some(1), true),
        ];
        assert_eq!(kinds, expected);
        assert_eq!(people[1].reach, Reach::NoTexts);

        // Somebody new. The radio only says that there is something to ask.
        let said = radio.meet("Noor", 77);
        assert_eq!(listen(&mut known, &said), [Said::AskAbout(vec![77; 32])]);
        let ask = known.about(&[77; 32]);
        assert_eq!(listen(&mut known, &radio.talk(&ask)), [Said::Done]);
        assert_eq!(known.people().last().unwrap().name, "Noor");
        let ask = known.about(&[78; 32]);
        assert_eq!(listen(&mut known, &radio.talk(&ask)), [Said::Refused]);
        // Later answers mean what they always do.
        assert_eq!(known.hear(&[&[3][..], &[1; 147]].concat()), Said::More);
        assert_eq!(known.hear(&[&[0x8F][..], &[77; 32]].concat()), Said::News(Event::People));
        assert!(!known.people().iter().any(|p| p.name == "Noor"));
    }

    #[test]
    fn a_text_for_one_person_is_confirmed() {
        let mut radio = Pretend::used("T", "v1", 3);
        let mut known = meet(&mut radio);
        let alex = with_person("090909090909");
        let order = say(&known, &alex, "Are you home?", 5, 0).unwrap();
        let said = listen(&mut known, &radio.talk(&order));
        let [Said::Sent { ack, wait: 400, everywhere: false }, Said::News(Event::Fate(news, Fate::Arrived))] = said[..]
        else {
            panic!("{said:?}")
        };
        assert_eq!(ack, news);
        // After moving, only a text that goes everywhere gets there.
        radio.moved = true;
        let again = say(&known, &alex, "Are you home?", 5, 1).unwrap();
        let said = listen(&mut known, &radio.talk(&again));
        assert!(matches!(said[..], [Said::Sent { ack: other, .. }] if other != ack), "{said:?}");
        let forget = known.forget_way(&alex).unwrap();
        assert_eq!(listen(&mut known, &radio.talk(&forget)), [Said::Done]);
        assert_eq!(listen(&mut known, &radio.talk(&again)).len(), 2);
        assert_eq!(radio.told.iter().map(|t| t.1).collect::<Vec<_>>(), [0, 1, 1]);
        assert!(say(&known, &with_person("ffffffffffff"), "x", 5, 0).is_none(), "nobody has heard of them");
        assert!(say(&known, &with_person("09"), "x", 5, 0).is_none() && say(&known, "p", "x", 5, 0).is_none());
        assert!(say(&known, &alex, &"x".repeat(160), 5, 0).is_some() && known.room(&alex) == 160);

        let said = radio.receive_alone("Yes, come over", 1_798_000_000);
        assert_eq!(listen(&mut known, &said), [Said::MessageWaits]);
        let said = listen(&mut known, &radio.talk(&Companion::any_messages()));
        let [Said::Text(heard)] = said.as_slice() else { panic!("{said:?}") };
        assert_eq!((heard.chat.as_str(), heard.from.as_str(), &heard.channel[..]), (&alex[..], "Alex next door", ""));
    }

    #[test]
    fn channels_come_and_go() {
        let mut radio = Pretend::used("T", "v1", 3);
        let mut known = meet(&mut radio);
        let (place, order) = add_channel(&known, "Street", &[5; 16]).unwrap();
        assert_eq!((place, listen(&mut known, &radio.talk(&order))), (2, vec![Said::Done]));
        let ask = known.channel(place);
        listen(&mut known, &radio.talk(&ask));
        let (place, order) = add_channel(&known, "#colby", &new_key("#colby")).unwrap();
        listen(&mut known, &radio.talk(&order));
        let ask = known.channel(place);
        listen(&mut known, &radio.talk(&ask));
        let names: Vec<_> = known.channels().into_iter().map(|c| (c.name, c.open)).collect();
        let expected = [("Public", true), ("Family", false), ("Street", false), ("#colby", true)];
        assert_eq!(names, expected.map(|(n, o)| (n.to_string(), o)));
        assert!(add_channel(&known, "Full", &[5; 16]).is_none(), "this one has four places");

        let (place, order) = remove_channel(&known, &chat(&known, "Family")).unwrap();
        listen(&mut known, &radio.talk(&order));
        let ask = known.channel(place);
        listen(&mut known, &radio.talk(&ask));
        assert_eq!((place, known.channels().len()), (1, 3));
        for (name, key) in [("", &[5; 16][..]), ("No key", &[]), ("Zero", &[0; 16]), ("Odd", &[5; 3])] {
            assert!(add_channel(&known, name, key).is_none(), "{name:?}");
        }
        assert_ne!(new_key("colby"), new_key("colby"));
        // As in MeshCore's own description.
        assert_eq!(hex(&hashtag_key("#test").unwrap()), "9cd8fcf22a47333b591d96a2b848b73f");
    }

    #[test]
    fn a_link_brings_others_into_a_channel() {
        let known = meet(&mut Pretend::used("T", "v1", 3).named("Raft & co"));
        let link = channel_link(&known, &chat(&known, "Family")).unwrap();
        assert_eq!(link, format!("meshcore://channel/add?name=Family&secret={}", "07".repeat(16)));
        assert_eq!(read_channel_link(&format!(" {link} ")).unwrap(), ("Family".to_string(), vec![7; 16]));
        let (name, _) = read_channel_link(&link.replace("Family", "Caf%C3%A9+%231")).unwrap();
        assert_eq!(name, "Café #1");
        for bad in ["", "meshcore://channel/add?name=x", "meshcore://channel/add?name=%F&secret=00", "https://x.org"] {
            assert!(read_channel_link(bad).is_none(), "{bad}");
        }
        let expected = format!("meshcore://contact/add?name=Raft%20%26%20co&public_key={}&type=1", "03".repeat(32));
        assert_eq!(card(&known).unwrap(), expected);
    }

    #[test]
    fn a_radio_that_keeps_its_key_is_not_asked_again() {
        let mut known = Companion::default();
        let mut said = vec![5, 1, 22, 22];
        said.resize(58, 0);
        known.hear(&said);
        known.hear(&[13, 9, 1, 0]);
        assert_eq!(known.question(), Some(frame(&[order::TELL_KEY])));
        assert_eq!(known.hear(&[15]), Said::Refused);
        assert_eq!(known.question(), Some(frame(&[order::CONTACTS])));
        known.hear(&[4, 0, 0, 0, 0]);
        assert_eq!(known.question(), None);
        assert!(!known.settings().unwrap().complete());
    }

    #[test]
    fn settings_survive_new_software() {
        let mut old = Pretend::used("Heltec V4", "v1", 3);
        let settings = meet(&mut old).settings().unwrap();
        assert!(settings.complete());
        assert_eq!(Settings::read(&serde_json::to_vec(&settings).unwrap()).unwrap(), settings);
        assert!(!format!("{settings:?}").contains("0303"), "keys never end up in a log");
        let mut new = Pretend::fresh("Heltec V4", "v2", 200);
        for order in settings.put_back().unwrap() {
            assert_ne!(new.talk(&order).get(3), Some(&1), "refused");
        }
        let now = meet(&mut new).settings().unwrap();
        assert!(new.restart && settings.taken(&now) && now == settings);
        assert!(!settings.taken(&meet(&mut Pretend::fresh("Heltec V4", "v2", 200)).settings().unwrap()));
        assert!(Settings::read(b"{}").is_none());
    }

    #[test]
    fn messages_come_with_a_name() {
        let mut radio = Pretend::used("T", "v1", 3);
        let mut known = meet(&mut radio);
        let mut frames = Frames::from_radio();
        let mut hear = |bytes: Vec<u8>| frames.feed(&bytes).iter().map(|f| known.hear(f)).collect::<Vec<_>>();
        assert_eq!(hear(radio.receive(1, "Road is open: go", 1_798_000_000)), [Said::MessageWaits]);
        let said = hear(radio.talk(&Companion::any_messages()));
        let [Said::Text(heard)] = said.as_slice() else { panic!("{said:?}") };
        assert_eq!((heard.from.as_str(), heard.channel.as_str()), ("Alex next door", "Family"));
        assert_eq!((heard.text.as_str(), heard.hops, heard.signal), ("Road is open: go", Some(2), Some(6.25)));
        assert_eq!(heard.who, None, "the name is all there is on a channel");
        assert_eq!(hear(radio.talk(&Companion::any_messages())), [Said::NoMessages]);
        // From one person to this radio alone.
        let mut said = vec![16, 0xFC, 0, 0, 9, 9, 9, 9, 9, 9, 0xFF, 0, 1, 0, 0, 0];
        said.extend(b"Are you home?");
        let Said::Text(heard) = known.hear(&said) else { panic!() };
        assert_eq!((heard.from.as_str(), heard.chat.as_str(), heard.hops), ("Alex next door", "p090909090909", None));
        assert_eq!(heard.signal, Some(-1.0));
    }

    #[test]
    fn a_text_goes_out_only_on_a_channel_that_is_on() {
        let mut radio = Pretend::used("T", "v1", 3);
        let known = meet(&mut radio);
        let (public, family) = (chat(&known, "Public"), chat(&known, "Family"));
        assert_eq!(radio.talk(&say(&known, &family, " All well ", 5, 0).unwrap()), [b'>', 1, 0, 0]);
        assert_eq!(radio.sent, [(1, "All well".into())]);
        assert!(say(&known, &on_channel("Street", &[5; 16]), "x", 5, 0).is_none());
        assert!(say(&known, &public, "", 5, 0).is_none());
        // The radio puts "Robin's house: " in front and cuts off what is left.
        assert_eq!(known.room(&public), 145);
        assert!(say(&known, &public, &"x".repeat(145), 5, 0).is_some());
        assert!(say(&known, &public, &"x".repeat(146), 5, 0).is_none());
    }

    #[test]
    fn odd_frames_do_no_harm() {
        let mut known = Companion::default();
        let odd = [&[][..], &[5], &[13], &[14, 1], &[16, 1], &[17], &[18, 200], &[3, 1], &[255, 1, 2], &[1]];
        for said in odd.into_iter().chain([&[6][..], &[6, 0, 1], &[0x80, 1], &[0x82], &[0x82, 0, 0, 0, 0], &[0x8F, 1]])
        {
            known.hear(said);
        }
        assert_eq!(known, Companion::default());
        let mut frames = Frames::from_radio();
        assert_eq!(frames.feed(b"boot log > here >\x01\x00\x0a"), [vec![10]]);
        assert!(frames.feed(&[7; 5000]).is_empty() && frames.0.is_empty());
    }

    #[test]
    fn a_new_companion_gets_a_name_and_the_right_frequency() {
        let mut radio = Pretend::fresh("T", "v1", 3);
        let first = |band| Air::first(Band::named(band).unwrap());
        let fresh = meet(&mut radio).air;
        assert_eq!(first("EU_868"), None, "MeshCore's app knows those of other countries");
        for (air, after) in [(None, fresh), (first("US"), Some(NORTH_AMERICA))] {
            for order in first_settings("Raft at the corner", air).unwrap() {
                radio.talk(&order);
            }
            let known = meet(&mut radio);
            assert_eq!((known.name.as_deref(), known.air), (Some("Raft at the corner"), after));
        }
        assert!(first_settings(" ", None).is_none() && first_settings(&"x".repeat(32), None).is_none());
    }

    fn meet_repeater(radio: &mut PretendRepeater) -> Repeater {
        let mut known = Repeater::default();
        let mut lines = LineReader::default();
        while let Some(ask) = known.question() {
            let heard = lines.feed(&radio.talk(&ask));
            assert!(heard.iter().any(|l| known.hear(l)), "{ask:?}: {heard:?}");
        }
        known
    }

    #[test]
    fn a_repeater_answers_line_by_line() {
        let mut radio = PretendRepeater::fresh("Seeed SenseCap Solar", "v1.19.0-a292187", 5);
        radio.values.insert("name".into(), "Ridge".into());
        let known = meet_repeater(&mut radio);
        assert_eq!((known.name().as_deref(), known.frequency()), (Some("Ridge"), Some(869_618)));
        let running = known.running();
        assert_eq!((running.version.as_str(), running.role), ("v1.19.0-a292187", Some(Role::Repeater)));
        assert_eq!(running.board.as_deref(), Some("Seeed SenseCap Solar"));
        let settings = known.settings().unwrap();
        assert!(settings.complete() && !format!("{settings:?}").contains("0505"));

        let mut new = PretendRepeater::fresh("Seeed SenseCap Solar", "v2", 77);
        for order in settings.put_back() {
            new.talk(&order);
        }
        let now = meet_repeater(&mut new).settings().unwrap();
        assert!(new.restart && settings.taken(&now) && now == settings);
        assert_eq!(Lines::read(&serde_json::to_vec(&settings).unwrap()).unwrap(), settings);
        // Nobody can hide a second order in a value.
        let sly = Lines {
            values: [("name".to_string(), "x\rerase".to_string()), ("evil".into(), "1".into())].into(),
            ..settings
        };
        assert_eq!(sly.put_back(), [b"reboot\r"]);
    }

    #[test]
    fn something_else_on_the_line_is_not_a_repeater() {
        let mut known = Repeater::default();
        for line in ["ver", "-> hello", "  -> Unknown command", "$GPGGA,1,2", ""] {
            known.hear(line);
        }
        assert!(!known.known());
    }

    #[test]
    fn a_new_repeater_gets_a_password() {
        let mut radio = PretendRepeater::fresh("T", "v1", 5);
        let fresh = radio.values["radio"].clone();
        for (air, after) in [(None, fresh.as_str()), (Some(NORTH_AMERICA), "910.525,62.5,7,5")] {
            for order in first_lines("Ridge", "a-long-one", air).unwrap() {
                radio.talk(&order);
            }
            assert_eq!(radio.values["radio"], after);
        }
        assert_eq!(radio.values["name"], "Ridge");
        for bad in [("Ridge", "short"), ("", "a-long-one"), ("a\rb", "a-long-one"), ("Ridge", "password\rreboot")] {
            assert!(first_lines(bad.0, bad.1, None).is_none(), "{bad:?}");
        }
    }
}
