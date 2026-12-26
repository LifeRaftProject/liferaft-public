//! Talking to a radio that runs Meshtastic, over its serial line.
//!
//! Meshtastic speaks in frames: two marks, a length and a message in the
//! "protocol buffers" format. Only the few messages that Life Raft needs are
//! here, by their numbers in https://github.com/meshtastic/protobufs. What the
//! radio says is never trusted: anything odd is skipped.

use crate::bands::Band;
use crate::chat::{Channel, Event, Fate, Heard, Kind, Person, Reach, Why, clean, clean_name, on_channel, with_person};
use crate::places::{NOWHERE, Spot};
use crate::proto::{Fields, Message, Value, bytes, number};
use crate::radio::{Firmware, Running};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Radios and computers agree on this speed.
pub const BAUD: u32 = 115_200;
const MARKS: [u8; 2] = [0x94, 0xC3];
const LONGEST: usize = 512;
/// To everybody on a channel.
const EVERYBODY: u32 = 0xFFFF_FFFF;
/// Bytes of text that fit into one message, a little less than the limit.
pub const LONGEST_TEXT: usize = 200;

/// A word or a name in a message.
fn text(message: &[u8], field: u32) -> Option<String> {
    Some(clean(&String::from_utf8_lossy(bytes(message, field)?), 300)).filter(|t| !t.is_empty())
}

fn float(message: &[u8], field: u32) -> Option<f32> {
    number(message, field).map(|bits| f32::from_bits(bits as u32)).filter(|f| f.is_finite())
}

/// Puts a message for the radio into a frame.
fn frame(message: Message) -> Vec<u8> {
    let mut out = MARKS.to_vec();
    out.extend((message.0.len() as u16).to_be_bytes());
    out.extend(message.0);
    out
}

/// Finds the frames in what a radio sends. Between them it writes its log.
#[derive(Default)]
pub struct Frames(Vec<u8>);

impl Frames {
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        self.0.extend(bytes);
        let mut out = Vec::new();
        loop {
            let Some(start) = self.0.windows(2).position(|w| w == MARKS) else {
                // The last byte may be the first mark.
                let keep = usize::from(self.0.last() == Some(&MARKS[0]));
                self.0.drain(..self.0.len() - keep);
                return out;
            };
            self.0.drain(..start);
            let Some(head) = self.0.get(2..4) else { return out };
            let bytes = usize::from(u16::from_be_bytes([head[0], head[1]]));
            if bytes == 0 || bytes > LONGEST {
                // Those were no marks after all.
                self.0.drain(..1);
                continue;
            }
            if self.0.len() < 4 + bytes {
                return out;
            }
            out.push(self.0[4..4 + bytes].to_vec());
            self.0.drain(..4 + bytes);
        }
    }
}

// ------------------------------------------------------- what is said to it

/// Wakes the serial line and drops anything half sent.
pub fn wake() -> Vec<u8> {
    vec![MARKS[1]; 32]
}

/// Asks for everything the radio knows. It repeats the number at the end.
pub fn tell_everything(nonce: u32) -> Vec<u8> {
    frame(Message::default().number(3, nonce.into()))
}

/// Radios tell everything but the list of the others when they are asked with
/// this number. In a large mesh that is a lot faster.
pub const ONLY_SETTINGS: u32 = 69420;

/// Keeps the line open. The radio stops sending after 15 minutes without it,
/// and answers it with how full its queue is.
pub fn still_here() -> Vec<u8> {
    frame(Message::default().bytes(7, &[]))
}

/// Lets the radio tell the others who it is, with its key. It does so by
/// itself only every few hours.
pub fn hello() -> Vec<u8> {
    frame(Message::default().bytes(7, &Message::default().number(1, 1).0))
}

pub fn goodbye() -> Vec<u8> {
    frame(Message::default().number(4, 1))
}

/// Restarts a radio that shows a drive in its loader. The others ignore it.
pub fn open_drive(radio: &Meshtastic) -> Option<Vec<u8>> {
    Some(packet(radio.number?, 0, PORT_ADMIN, &Message::default().number(21, 1).0, fresh_id(), 0))
}

/// Gives the radio the time, in seconds since 1970.
pub fn set_time(radio: &Meshtastic, seconds: u32) -> Option<Vec<u8>> {
    Some(packet(radio.number?, 0, PORT_ADMIN, &Message::default().four(43, seconds).0, fresh_id(), 0))
}

const PORT_TEXT: u64 = 1;
const PORT_PLACE: u64 = 3;
const PORT_NODE: u64 = 4;
const PORT_ROUTING: u64 = 5;
const PORT_ADMIN: u64 = 6;
const PORT_STATE: u64 = 67;

fn packet(to: u32, channel: u32, port: u64, payload: &[u8], id: u32, hops: u32) -> Vec<u8> {
    sealed(to, channel, port, payload, id, hops, true)
}

/// `confirm` asks whoever gets it to say so.
fn sealed(to: u32, channel: u32, port: u64, payload: &[u8], id: u32, hops: u32, confirm: bool) -> Vec<u8> {
    let data = Message::default().number(1, port).bytes(2, payload);
    let mut packet = Message::default().four(2, to);
    if channel > 0 {
        packet = packet.number(3, channel.into());
    }
    let packet = packet.bytes(4, &data.0).four(6, id).number(9, hops.into());
    let packet = if confirm { packet.number(10, 1) } else { packet };
    frame(Message::default().bytes(1, &packet.0))
}

/// A text for a conversation, sent as number `id`. `None` if it is empty, too
/// long, or for a channel that isn't there. The radio seals a text for one
/// person by itself. Without `confirm` it goes out once, and nothing comes
/// back.
pub fn say(radio: &Meshtastic, chat: &str, text: &str, id: u32, confirm: bool) -> Option<Vec<u8>> {
    let text = text.trim();
    let (to, channel) = radio.address(chat)?;
    let fits = !text.is_empty() && text.len() <= LONGEST_TEXT && id != 0;
    fits.then(|| sealed(to, channel, PORT_TEXT, text.as_bytes(), id, radio.hops(), confirm))
}

/// Radios hold this many channels.
const PLACES: u32 = 8;
/// The key of the usual channel. Every Meshtastic radio has it.
const USUAL_KEY: [u8; 16] =
    [0xD4, 0xF1, 0xBB, 0x3A, 0x20, 0x29, 0x07, 0x59, 0xF0, 0xBC, 0xFF, 0xAB, 0xCF, 0x4E, 0x69, 0x01];
/// Bytes in the name of a channel.
pub const LONGEST_NAME: usize = 11;

fn set_channel(radio: u32, channel: &[u8]) -> Vec<u8> {
    packet(radio, 0, PORT_ADMIN, &Message::default().bytes(33, channel).0, fresh_id(), 0)
}

/// Puts a channel into the first free place. `None` if there is no room, or if
/// that is no name or key for a channel.
pub fn add_channel(radio: &Meshtastic, name: &str, key: &[u8]) -> Option<Vec<u8>> {
    let good = (1..=LONGEST_NAME).contains(&name.len()) && !name.chars().any(char::is_control);
    let place = radio.free_place()?;
    if !good || !matches!(key.len(), 0 | 1 | 16 | 32) {
        return None;
    }
    // Positions aren't shared on it unless somebody sets that.
    let settings = Message::default().bytes(2, key).bytes(3, name.as_bytes());
    let channel = Message::default().number(1, place.into()).bytes(2, &settings.0).number(3, SECOND);
    Some(set_channel(radio.number?, &channel.0))
}

const SECOND: u64 = 2;

/// Takes a channel away. The ones behind it move up, because radios allow no
/// gap. The first one stays: the radio needs it to talk to the others.
pub fn remove_channel(radio: &Meshtastic, chat: &str) -> Option<Vec<Vec<u8>>> {
    let gone = radio.channels().into_iter().find(|c| c.chat == chat && c.index > 0)?.index;
    let on: Vec<u32> = radio.channels().into_iter().map(|c| c.index).filter(|i| *i > gone).collect();
    let mut orders = Vec::new();
    for (place, from) in (gone..).zip(&on) {
        let settings = bytes(radio.channels.get(from)?, 2)?;
        let channel = Message::default().number(1, place.into()).bytes(2, settings).number(3, SECOND);
        orders.push(set_channel(radio.number?, &channel.0));
    }
    let last = gone + on.len() as u32;
    orders.push(set_channel(radio.number?, &Message::default().number(1, last.into()).0));
    Some(orders)
}

const JOIN: &str = "https://meshtastic.org/e/?add=true#";

/// What a phone or another hub needs to join a channel. The key is in it.
pub fn channel_link(radio: &Meshtastic, chat: &str) -> Option<String> {
    let index = radio.channels().into_iter().find(|c| c.chat == chat)?.index;
    let settings = bytes(radio.channels.get(&index)?, 2)?;
    let (key, name) = (bytes(settings, 2).unwrap_or_default(), bytes(settings, 3)?);
    let settings = Message::default().bytes(2, key).bytes(3, name);
    Some(format!("{JOIN}{}", base64(&Message::default().bytes(1, &settings.0).0)))
}

/// The names and keys in such a link.
pub fn read_channel_link(link: &str) -> Option<Vec<(String, Vec<u8>)>> {
    let rest = link.trim().strip_prefix("https://")?;
    let (address, set) = rest.strip_prefix("www.").unwrap_or(rest).split_once('#')?;
    if !address.to_ascii_lowercase().starts_with("meshtastic.org/e/") {
        return None;
    }
    // Some apps write the question after the settings.
    let set = unbase64(set.split('?').next()?)?;
    let channels = Fields(&set).filter_map(|(n, v)| if let (1, Value::Bytes(s)) = (n, v) { Some(s) } else { None });
    let named = channels.filter_map(|s| Some((text(s, 3)?, bytes(s, 2).unwrap_or_default().to_vec())));
    Some(named.collect::<Vec<_>>()).filter(|all| !all.is_empty())
}

/// With this link the app on a phone knows the radio at once, also its key.
pub fn card(radio: &Meshtastic) -> Option<String> {
    let user = radio.owner.as_ref().filter(|u| bytes(u, 8).is_some_and(|k| k.len() == 32))?;
    let contact = Message::default().number(1, radio.number?.into()).bytes(2, user);
    Some(format!("https://meshtastic.org/v/#{}", base64(&contact.0)))
}

// ---------------------------------------------------- what it says to us

/// What is known about another radio.
#[derive(Clone, Debug, Default, PartialEq)]
struct Node {
    name: Option<String>,
    role: u64,
    /// Its public key is here, so a text for it alone can be sealed.
    key: bool,
    /// It says that nobody reads texts there.
    mute: bool,
    heard: Option<i64>,
    hops: Option<u32>,
    signal: Option<f32>,
    battery: Option<u32>,
    at: Option<(f64, f64)>,
    favorite: bool,
}

impl Node {
    fn learn(&mut self, user: &[u8]) {
        self.name = text(user, 2).map(|n| clean_name(&n)).or(self.name.take());
        self.role = number(user, 7).unwrap_or(0);
        self.key |= bytes(user, 8).is_some_and(|k| k.len() == 32);
        self.mute = number(user, 9) == Some(1);
    }

    fn place(&mut self, position: &[u8]) {
        let degrees = |field| number(position, field).map(|n| f64::from(n as u32 as i32) / 1e7);
        // Exactly nowhere is what radios say when they don't know.
        let good = |(lat, lon): &(f64, f64)| lat.abs() <= 90.0 && lon.abs() <= 180.0 && (*lat, *lon) != (0.0, 0.0);
        self.at = degrees(1).zip(degrees(2)).filter(good).or(self.at);
    }

    fn state(&mut self, metrics: &[u8]) {
        self.battery = number(metrics, 1).and_then(|n| u32::try_from(n).ok()).or(self.battery);
    }

    fn person(&self, number: u32) -> Person {
        Person {
            id: format!("{number:08x}"),
            name: self.name.clone().unwrap_or_else(|| format!("!{number:08x}")),
            kind: match self.role {
                2 | 3 | 4 | 11 => Kind::Repeater,
                5 | 6 => Kind::Sensor,
                _ => Kind::Person,
            },
            heard: self.heard,
            hops: self.hops,
            // Through others it says nothing about them.
            signal: self.signal.filter(|_| self.hops == Some(0)),
            battery: self.battery,
            at: self.at,
            favorite: self.favorite,
            reach: match (self.mute, self.key) {
                (true, _) => Reach::NoTexts,
                (false, true) => Reach::Yes,
                (false, false) => Reach::NoKey,
            },
        }
    }
}

/// Everything a radio has said about itself so far.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Meshtastic {
    pub number: Option<u32>,
    pub env: Option<String>,
    pub version: Option<String>,
    /// Its own entry, as it is.
    owner: Option<Vec<u8>>,
    nodes: BTreeMap<u32, Node>,
    config: BTreeMap<u32, Vec<u8>>,
    modules: BTreeMap<u32, Vec<u8>>,
    channels: BTreeMap<u32, Vec<u8>>,
    /// The number from the question, once everything has been told. Nothing
    /// again after the radio has restarted.
    pub told: Option<u32>,
}

/// More than any radio remembers. A liar can't fill the memory.
const MOST_NODES: usize = 500;

/// Why the radio says that a text didn't go out or didn't get there.
fn why(error: u64) -> Why {
    match error {
        1 | 2 | 3 | 5 | 8 => Why::NoAnswer,
        6 => Why::NoChannel,
        7 => Why::TooLong,
        9 => Why::AirFull,
        34 | 35 | 39 => Why::NoKey,
        38 => Why::TooFast,
        _ => Why::Refused,
    }
}

/// Whether a frame is something from the air, and not about the radio itself.
pub fn from_the_air(frame: &[u8]) -> bool {
    bytes(frame, 2).is_some()
}

impl Meshtastic {
    /// Takes in one frame. Returns what it was, if that is news.
    pub fn hear(&mut self, frame: &[u8]) -> Option<Event> {
        for (field, value) in Fields(frame) {
            match (field, value) {
                (2, Value::Bytes(packet)) => return self.packet(packet),
                (3, Value::Bytes(me)) => {
                    self.number = number(me, 1).and_then(|n| n.try_into().ok());
                    self.env = text(me, 13);
                }
                (4, Value::Bytes(info)) => self.meet(info),
                (5, Value::Bytes(config)) => keep(&mut self.config, config),
                (9, Value::Bytes(module)) => keep(&mut self.modules, module),
                (10, Value::Bytes(channel)) => {
                    let index = number(channel, 1).unwrap_or(0) as u32;
                    if index < 16 {
                        self.channels.insert(index, channel.to_vec());
                    }
                }
                (7, Value::Number(nonce)) => {
                    self.told = Some(nonce as u32);
                    return Some(Event::People);
                }
                (8, Value::Number(1)) => self.told = None,
                (11, Value::Bytes(queue)) => {
                    let id = number(queue, 4).filter(|id| *id != 0)? as u32;
                    let fate = match number(queue, 1).unwrap_or(0) {
                        // The second one is what it says about texts to itself.
                        0 | 35 => Fate::Taken,
                        // Its radio part is off, for example without a region.
                        34 => Fate::Lost(Why::Refused),
                        error => Fate::Lost(why(error)),
                    };
                    return Some(Event::Fate(id, fate));
                }
                (13, Value::Bytes(about)) => self.version = text(about, 1),
                _ => {}
            }
        }
        None
    }

    fn node(&mut self, number: u32) -> Option<&mut Node> {
        let room = self.nodes.len() < MOST_NODES || self.nodes.contains_key(&number);
        room.then(|| self.nodes.entry(number).or_default())
    }

    /// An entry from the radio's own list of others, or its own.
    fn meet(&mut self, info: &[u8]) {
        let Some(n) = number(info, 1).map(|n| n as u32) else { return };
        let user = bytes(info, 2);
        if self.number == Some(n) {
            self.owner = user.map(<[u8]>::to_vec).or(self.owner.take());
        }
        let Some(node) = self.node(n) else { return };
        user.into_iter().for_each(|u| node.learn(u));
        bytes(info, 3).into_iter().for_each(|p| node.place(p));
        bytes(info, 6).into_iter().for_each(|m| node.state(m));
        node.signal = float(info, 4);
        node.heard = number(info, 5).filter(|t| *t > 0).map(|t| i64::from(t as u32));
        node.hops = number(info, 9).map(|n| n as u32);
        node.favorite = number(info, 10) == Some(1);
    }

    fn packet(&mut self, packet: &[u8]) -> Option<Event> {
        let from = number(packet, 1)? as u32;
        let to = number(packet, 2)? as u32;
        let own = self.number == Some(from);
        let hops = number(packet, 15).and_then(|start| start.checked_sub(number(packet, 9).unwrap_or(0)));
        let hops = hops.map(|n| n as u32);
        let signal = float(packet, 8);
        let sent = number(packet, 7).filter(|t| *t > 0).map(|t| i64::from(t as u32));
        if !own && let Some(node) = self.node(from) {
            (node.hops, node.signal) = (hops.or(node.hops), signal);
            node.heard = sent.or(node.heard);
        }
        let data = bytes(packet, 4)?;
        let payload = bytes(data, 2).unwrap_or_default();
        match number(data, 1)? {
            PORT_NODE => self.node(from)?.learn(payload),
            PORT_PLACE => self.node(from)?.place(payload),
            PORT_STATE => self.node(from)?.state(bytes(payload, 2)?),
            PORT_ROUTING => {
                let id = number(data, 6)? as u32;
                // Without a third field it answers a question about the way.
                let fate = match if payload.is_empty() { 0 } else { number(payload, 3)? } {
                    0 if own => Fate::Passed,
                    0 => Fate::Arrived,
                    error => Fate::Lost(why(error)),
                };
                return Some(Event::Fate(id, fate));
            }
            PORT_TEXT if !own => {
                let index = number(packet, 3).unwrap_or(0) as u32;
                let known = self.channels().into_iter().find(|c| c.index == index);
                let who = format!("{from:08x}");
                let (chat, channel) = match known {
                    _ if to != EVERYBODY => (with_person(&who), String::new()),
                    Some(channel) => (channel.chat, channel.name),
                    None => (on_channel(&index.to_string(), &[]), index.to_string()),
                };
                return Some(Event::Text(Heard {
                    chat,
                    channel,
                    from: self.nodes.get(&from).and_then(|n| n.name.clone()).unwrap_or_else(|| format!("!{who}")),
                    who: Some(who),
                    text: text(data, 2)?,
                    sent,
                    hops,
                    signal,
                    packet: number(packet, 6).map(|n| n as u32).filter(|n| *n != 0),
                    reply: number(data, 7).map(|n| n as u32).filter(|n| *n != 0),
                    sign: number(data, 8).is_some_and(|n| n != 0),
                }));
            }
            _ => {}
        }
        (!own).then_some(Event::People)
    }

    /// Everybody else that the radio knows.
    pub fn people(&self) -> Vec<Person> {
        let others = self.nodes.iter().filter(|(n, _)| self.number != Some(**n));
        others.map(|(n, node)| node.person(*n)).collect()
    }

    /// The name of this radio in the hub's files.
    pub fn id(&self) -> Option<String> {
        self.number.map(|n| format!("m{n:08x}"))
    }

    /// Where a text for this conversation goes: to which radio, and on which
    /// channel.
    fn address(&self, chat: &str) -> Option<(u32, u32)> {
        if let Some(id) = crate::chat::person_in(chat) {
            let number = u32::from_str_radix(id, 16).ok()?;
            return self.nodes.contains_key(&number).then_some((number, 0));
        }
        self.channels().into_iter().find(|c| c.chat == chat).map(|c| (EVERYBODY, c.index))
    }

    /// Where another channel fits in.
    pub fn free_place(&self) -> Option<u32> {
        (1..PLACES).find(|i| self.channels.get(i).is_none_or(|c| number(c, 3).unwrap_or(0) == 0))
    }

    /// The channels that are on.
    pub fn channels(&self) -> Vec<Channel> {
        let on = self.channels.iter().filter(|(_, c)| number(c, 3).unwrap_or(0) != 0);
        on.map(|(index, c)| {
            let settings = bytes(c, 2).unwrap_or_default();
            let key = bytes(settings, 2).unwrap_or_default();
            let name = text(settings, 3).unwrap_or_else(|| self.preset().to_string());
            Channel { index: *index, chat: on_channel(&name, key), open: key.len() < 2 || key == USUAL_KEY, name }
        })
        .collect()
    }

    fn lora(&self) -> &[u8] {
        self.config.get(&LORA).map_or(&[], Vec::as_slice)
    }

    /// A channel without a name of its own goes by the name of its speed.
    fn preset(&self) -> &'static str {
        match number(self.lora(), 2).unwrap_or(0) {
            // It has values of its own instead.
            _ if !self.lora().is_empty() && number(self.lora(), 1) != Some(1) => "Custom",
            0 => "LongFast",
            1 => "LongSlow",
            3 => "MediumSlow",
            4 => "MediumFast",
            5 => "ShortSlow",
            6 => "ShortFast",
            7 => "LongModerate",
            8 => "ShortTurbo",
            9 => "LongTurbo",
            _ => "Custom",
        }
    }

    fn hops(&self) -> u32 {
        number(self.lora(), 8).filter(|n| (1..=7).contains(n)).unwrap_or(3) as u32
    }

    /// Without a region the radio neither sends nor receives.
    pub fn has_region(&self) -> bool {
        number(self.lora(), 7).unwrap_or(0) != 0
    }

    /// Its own switch for sending. Somebody may have turned it off to change
    /// the antenna: https://meshtastic.org/docs/configuration/radio/lora/
    pub fn may_send(&self) -> Option<bool> {
        self.config.contains_key(&LORA).then(|| number(self.lora(), 9) == Some(1))
    }

    /// Others only hear it if they use the same one.
    pub fn speed(&self) -> Option<String> {
        self.config.contains_key(&LORA).then(|| self.preset().to_string())
    }

    /// It has told everything that the hub asks for.
    pub fn is_whole(&self) -> bool {
        self.version.is_some() && self.config.contains_key(&LORA) && self.settings().is_some()
    }

    pub fn name(&self) -> Option<String> {
        text(self.owner.as_ref()?, 2).map(|n| clean_name(&n))
    }

    pub fn running(&self) -> Running {
        Running {
            firmware: Firmware::Meshtastic,
            version: self.version.clone().unwrap_or_default(),
            env: self.env.clone(),
            role: None,
            board: self.env.clone(),
        }
    }

    /// Everything that a later [`Settings::put_back`] needs. `None` until the
    /// radio has told everything.
    pub fn settings(&self) -> Option<Settings> {
        self.told?;
        let hex = |m: &BTreeMap<u32, Vec<u8>>| m.iter().map(|(k, v)| (*k, crate::hex(v))).collect();
        Some(Settings {
            what: WHAT.into(),
            number: self.number?,
            owner: crate::hex(self.owner.as_ref()?),
            config: hex(&self.config),
            modules: hex(&self.modules),
            channels: hex(&self.channels),
        })
    }
}

const LORA: u32 = 6;
const SECURITY: u32 = 8;

fn keep(map: &mut BTreeMap<u32, Vec<u8>>, message: &[u8]) {
    if let Some((kind, Value::Bytes(settings))) = Fields(message).next()
        && kind < 64
    {
        map.insert(kind, settings.to_vec());
    }
}

// ------------------------------------------------------------- the settings

const WHAT: &str = "Life Raft copy of Meshtastic settings 1";

/// The settings of a radio, in the radio's own format, as hexadecimal. The
/// private key is one of them.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    what: String,
    number: u32,
    owner: String,
    config: BTreeMap<u32, String>,
    modules: BTreeMap<u32, String>,
    channels: BTreeMap<u32, String>,
}

impl std::fmt::Debug for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Settings of !{:08x}", self.number)
    }
}

/// Kinds of settings that a radio keeps to itself: the key of one session, and
/// the look of its own screen.
const NOT_SETTINGS: [u32; 2] = [9, 10];

impl Settings {
    pub fn read(text: &[u8]) -> Option<Settings> {
        serde_json::from_slice::<Settings>(text).ok().filter(|s| s.what == WHAT)
    }

    /// A private key is among them, so the radio keeps its identity.
    pub fn complete(&self) -> bool {
        let key = self.config.get(&SECURITY).and_then(|s| crate::unhex(s));
        key.is_some_and(|k| bytes(&k, 2).is_some_and(|k| k.len() == 32)) && self.config.contains_key(&LORA)
    }

    /// What to send to a radio with fresh software, one after the other. It
    /// starts again by itself after the last one.
    pub fn put_back(&self, number: u32) -> Option<Vec<Vec<u8>>> {
        let raw = |text: &String| crate::unhex(text);
        let mut orders = vec![Message::default().number(64, 1), Message::default().bytes(32, &raw(&self.owner)?)];
        for channel in self.channels.values() {
            orders.push(Message::default().bytes(33, &raw(channel)?));
        }
        for (field, kinds) in [(35, &self.modules), (34, &self.config)] {
            for (kind, settings) in kinds.iter().filter(|(k, _)| !NOT_SETTINGS.contains(k)) {
                let one = Message::default().bytes(*kind, &raw(settings)?);
                orders.push(Message::default().bytes(field, &one.0));
            }
        }
        orders.push(Message::default().number(65, 1));
        Some(orders.into_iter().map(|o| packet(number, 0, PORT_ADMIN, &o.0, fresh_id(), 0)).collect())
    }

    /// Whether a radio that says `now` has taken these in: its name, its key
    /// and its region.
    pub fn taken(&self, now: &Settings) -> bool {
        let raw = |text: Option<&String>| text.and_then(|t| crate::unhex(t)).unwrap_or_default();
        let short = |s: &Settings| {
            let (owner, lora, keys) = (raw(Some(&s.owner)), raw(s.config.get(&LORA)), raw(s.config.get(&SECURITY)));
            let name = bytes(&owner, 2).map(<[u8]>::to_vec);
            (name, number(&lora, 7), bytes(&keys, 2).map(<[u8]>::to_vec))
        };
        short(self) == short(now)
    }

    /// A file that the Meshtastic app can import.
    pub fn for_the_app(&self) -> Option<Vec<u8>> {
        let owner = crate::unhex(&self.owner)?;
        let mut profile = Message::default();
        for field in [2, 3] {
            if let Some(name) = bytes(&owner, field) {
                profile = profile.bytes(field - 1, name);
            }
        }
        let mut set = Message::default();
        for channel in self.channels.values() {
            let channel = crate::unhex(channel)?;
            if number(&channel, 3).unwrap_or(0) != 0 {
                set = set.bytes(1, bytes(&channel, 2).unwrap_or_default());
            }
        }
        if let Some(lora) = self.config.get(&LORA) {
            set = set.bytes(2, &crate::unhex(lora)?);
        }
        profile = profile.bytes(3, format!("https://meshtastic.org/e/#{}", base64(&set.0)).as_bytes());
        // In a file, field 8 is a version, so what comes after it moves by one.
        for (field, kinds) in [(4, &self.config), (5, &self.modules)] {
            let mut all = Message::default();
            for (kind, settings) in kinds {
                if field == 4 && NOT_SETTINGS.contains(kind) {
                    continue;
                }
                all = all.bytes(if *kind < 8 { *kind } else { kind + 1 }, &crate::unhex(settings)?);
            }
            profile = profile.bytes(field, &all.0);
        }
        Some(profile.0)
    }
}

fn fresh_id() -> u32 {
    u32::from_le_bytes(crate::random()).max(1)
}

const SIGNS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// Reads both kinds, with or without the signs at the end.
pub(crate) fn unbase64(text: &str) -> Option<Vec<u8>> {
    let (mut out, mut held, mut bits) = (Vec::new(), 0u32, 0);
    for b in text.trim().trim_end_matches('=').bytes() {
        let b = match b {
            b'+' => b'-',
            b'/' => b'_',
            b => b,
        };
        held = held << 6 | SIGNS.iter().position(|s| *s == b)? as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((held >> bits) as u8);
        }
    }
    Some(out)
}

/// The kind for web addresses, without the signs at the end.
fn base64(bytes: &[u8]) -> String {
    let mut out = String::new();
    for three in bytes.chunks(3) {
        let n = three.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - three.len()));
        for i in 0..=three.len() {
            out.push(SIGNS[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

/// The first settings of a radio with fresh software: a name, the rules of the
/// air in the owner's country, and the usual speed. Without a region it stays
/// silent.
pub fn first_settings(radio: &Meshtastic, long: &str, short: &str, band: &Band) -> Option<Vec<Vec<u8>>> {
    let number = radio.number?;
    let long = long.trim();
    let short = short.trim();
    if long.is_empty() || long.len() > 36 || short.is_empty() || short.len() > 4 {
        return None;
    }
    // What the radio said about its radio part stays, apart from the region.
    let mut lora = Message::default();
    for (field, value) in Fields(radio.lora()).filter(|(n, _)| *n != 7) {
        lora = match value {
            Value::Number(v) => lora.number(field, v),
            Value::Four(v) => lora.four(field, v),
            Value::Bytes(b) => lora.bytes(field, b),
        };
    }
    let config = Message::default().bytes(LORA, &lora.number(7, band.number).0);
    let mut owner = Message::default().bytes(2, long.as_bytes()).bytes(3, short.as_bytes());
    if let Some(id) = radio.owner.as_deref().and_then(|o| bytes(o, 1)) {
        owner = owner.bytes(1, id);
    }
    let orders = [
        Message::default().number(64, 1),
        Message::default().bytes(32, &owner.0),
        Message::default().bytes(34, &config.0),
        Message::default().number(65, 1),
    ];
    Some(orders.into_iter().map(|o| packet(number, 0, PORT_ADMIN, &o.0, fresh_id(), 0)).collect())
}

// ---------------------------------------------------------- a pretend radio

/// A radio made of nothing, for the preview and the tests. It answers like
/// Meshtastic does.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Pretend {
    pub env: String,
    pub version: String,
    number: u32,
    owner: Vec<u8>,
    config: BTreeMap<u32, Vec<u8>>,
    modules: BTreeMap<u32, Vec<u8>>,
    channels: BTreeMap<u32, Vec<u8>>,
    #[serde(skip)]
    waiting: Vec<u8>,
    /// Changes count from the last order on.
    #[serde(skip)]
    changing: bool,
    /// Somebody has asked for its drive.
    #[serde(skip)]
    pub drive: bool,
    /// New settings are in, so it starts again.
    #[serde(skip)]
    pub restart: bool,
    /// Texts that somebody sent through it, with the place of the channel.
    #[serde(skip)]
    pub sent: Vec<(u32, String)>,
    /// Texts for one person alone, with their number.
    #[serde(skip)]
    pub told: Vec<(u32, String)>,
    /// Nobody else is in reach.
    #[serde(skip)]
    pub away: bool,
    /// What its friends are around.
    #[serde(skip, default = "nowhere")]
    middle: Spot,
}

fn nowhere() -> Spot {
    NOWHERE
}

/// Who else is on the air around a pretend radio.
struct Friend {
    number: u32,
    names: (&'static str, &'static str),
    role: u64,
    key: bool,
    mute: bool,
    at: Option<(f64, f64)>,
    battery: Option<u64>,
    hops: u64,
    minutes: i64,
}

/// The one who answers.
pub const ALEX: u32 = 0x1234;
/// Without a key.
const SAM: u32 = 0x9ABC;

const FRIENDS: [Friend; 5] = [
    Friend {
        number: ALEX,
        names: ("Alex next door", "ALX"),
        role: 0,
        key: true,
        mute: false,
        at: Some((44.6167, -32.3423)),
        battery: Some(78),
        hops: 0,
        minutes: 4,
    },
    Friend {
        number: 0x5678,
        names: ("Lake relay", "LAKE"),
        role: 11,
        key: true,
        mute: true,
        at: Some((44.6267, -32.3739)),
        battery: Some(101),
        hops: 0,
        minutes: 11,
    },
    Friend {
        number: SAM,
        names: ("Sam in Colby", "SAM"),
        role: 0,
        key: false,
        mute: false,
        at: None,
        battery: None,
        hops: 2,
        minutes: 190,
    },
    Friend {
        number: 0xDEF0,
        names: ("Kim's bike", "KIM"),
        role: 0,
        key: true,
        mute: false,
        at: Some((44.6343, -32.3288)),
        battery: Some(9),
        hops: 1,
        minutes: 2900,
    },
    Friend {
        number: 0x2222,
        names: ("Creek level", "CREK"),
        role: 6,
        key: true,
        mute: true,
        at: Some((44.6021, -32.3594)),
        battery: Some(55),
        hops: 1,
        minutes: 25,
    },
];

impl Friend {
    fn user(&self) -> Message {
        let mut user = Message::default().bytes(1, format!("!{:08x}", self.number).as_bytes());
        user = user.bytes(2, self.names.0.as_bytes()).bytes(3, self.names.1.as_bytes()).number(7, self.role);
        if self.key {
            user = user.bytes(8, &[self.number as u8; 32]);
        }
        user.number(9, self.mute.into())
    }

    /// As it is in the radio's list.
    fn entry(&self, now: i64, middle: Spot) -> Message {
        let mut entry = Message::default().number(1, self.number.into()).bytes(2, &self.user().0);
        if let Some((lat, lon)) = self.at {
            let (lat, lon) = (lat - NOWHERE.lat + middle.lat, lon - NOWHERE.lon + middle.lon);
            let place = |degrees: f64| (degrees * 1e7).round() as i32 as u32;
            entry = entry.bytes(3, &Message::default().four(1, place(lat)).four(2, place(lon)).0);
        }
        entry = entry.four(4, 7.5f32.to_bits()).four(5, (now - self.minutes * 60).max(0) as u32);
        if let Some(percent) = self.battery {
            entry = entry.bytes(6, &Message::default().number(1, percent).0);
        }
        entry.number(9, self.hops).number(10, (self.number == ALEX).into())
    }
}

impl Pretend {
    /// As it is after the first start: no region, and a name made up from the
    /// number.
    pub fn fresh(env: &str, version: &str, number: u32) -> Pretend {
        let id = format!("!{number:08x}");
        let short = format!("{:04x}", number & 0xFFFF);
        let owner = Message::default()
            .bytes(1, id.as_bytes())
            .bytes(2, format!("Meshtastic {short}").as_bytes())
            .bytes(3, short.as_bytes());
        let key: Vec<u8> = (0..32).map(|i| (number as u8).wrapping_mul(7).wrapping_add(i)).collect();
        let security = Message::default().bytes(1, &key).bytes(2, &key).number(5, 1);
        let lora = Message::default().number(1, 1).number(8, 3).number(9, 1);
        let usual = Message::default().number(1, 0).bytes(2, &Message::default().bytes(2, &[1]).0).number(3, 1);
        let off = |i| Message::default().number(1, i).0;
        Pretend {
            env: env.into(),
            version: version.into(),
            number,
            owner: owner.0,
            config: [(1, vec![]), (LORA, lora.0), (SECURITY, security.0)].into(),
            modules: [(1, Message::default().number(1, 0).0), (6, vec![]), (9, vec![])].into(),
            channels: [(0, usual.0), (1, off(1)), (2, off(2))].into(),
            waiting: vec![],
            changing: false,
            drive: false,
            restart: false,
            sent: vec![],
            told: vec![],
            away: false,
            middle: NOWHERE,
        }
    }

    /// One that has been in use: named, in the right region, with a channel of
    /// its own.
    pub fn used(env: &str, version: &str, number: u32) -> Pretend {
        let mut radio = Pretend::fresh(env, version, number);
        let id = format!("!{number:08x}");
        let owner = Message::default().bytes(1, id.as_bytes()).bytes(2, b"Robin's house").bytes(3, b"RBN");
        radio.owner = owner.bytes(8, &[number as u8; 32]).0;
        radio.config.insert(LORA, Message::default().number(1, 1).number(7, 1).number(8, 4).number(9, 1).0);
        let family = Message::default().bytes(2, &[7; 32]).bytes(3, b"Family");
        radio.channels.insert(1, Message::default().number(1, 1).bytes(2, &family.0).number(3, 2).0);
        radio
    }

    /// What it answers to these bytes.
    pub fn talk(&mut self, bytes: &[u8]) -> Vec<u8> {
        self.waiting.extend(bytes);
        let mut frames = Frames(std::mem::take(&mut self.waiting));
        let mut out = Vec::new();
        for order in frames.feed(&[]) {
            if let Some(nonce) = number(&order, 3) {
                out.extend(b"INFO  | booted a while ago\r\n");
                out.extend(self.everything(nonce));
            }
            if self::bytes(&order, 7).is_some_and(|beat| number(beat, 1) != Some(1)) {
                out.extend(self.queue(0, 0));
            }
            if let Some(packet) = self::bytes(&order, 1)
                && let Some(data) = self::bytes(packet, 4)
                && let Some(payload) = self::bytes(data, 2)
            {
                match number(data, 1) {
                    Some(PORT_TEXT) => out.extend(self.send(packet, &String::from_utf8_lossy(payload))),
                    Some(PORT_ADMIN) if number(packet, 2) == Some(self.number.into()) => self.order(payload),
                    _ => {}
                }
            }
        }
        self.waiting = frames.0;
        out
    }

    /// How full its queue is, and whether it took a packet.
    fn queue(&self, error: u64, id: u32) -> Vec<u8> {
        let queue = Message::default().number(1, error).number(2, 15).number(3, 16).number(4, id.into());
        frame(Message::default().bytes(11, &queue.0))
    }

    /// Somebody confirms a packet, or the radio itself gives up on it.
    fn confirm(&self, from: u32, id: u32, error: u64) -> Vec<u8> {
        let payload = Message::default().number(3, error);
        let data = Message::default().number(1, PORT_ROUTING).bytes(2, &payload.0).four(6, id);
        let packet = Message::default().four(1, from).four(2, self.number).bytes(4, &data.0).four(6, fresh_id());
        frame(Message::default().bytes(2, &packet.0))
    }

    fn send(&mut self, packet: &[u8], text: &str) -> Vec<u8> {
        let get = |field| number(packet, field).unwrap_or(0) as u32;
        let (to, channel, id) = (get(2), get(3), get(6));
        if number(&self.config[&LORA], 7).unwrap_or(0) == 0 {
            return self.queue(34, id);
        }
        if self.channels.get(&channel).is_none_or(|c| number(c, 3).unwrap_or(0) == 0) {
            return [self.queue(6, id), self.confirm(self.number, id, 6)].concat();
        }
        let news = match to {
            _ if self.away => vec![(self.number, 5)],
            EVERYBODY => vec![(self.number, 0)],
            SAM => vec![(self.number, 39)],
            ALEX => vec![(self.number, 0), (ALEX, 0)],
            _ => vec![(self.number, 5)],
        };
        if to == EVERYBODY {
            self.sent.push((channel, text.into()));
        } else {
            self.told.push((to, text.into()));
        }
        let mut out = self.queue(0, id);
        if get(10) == 1 {
            news.into_iter().for_each(|(from, error)| out.extend(self.confirm(from, id, error)));
        }
        out
    }

    fn order(&mut self, order: &[u8]) {
        match Fields(order).next() {
            Some((21, _)) => self.drive = true,
            Some((64, _)) => self.changing = true,
            Some((65, _)) => (self.changing, self.restart) = (false, true),
            Some((32, Value::Bytes(user))) if self.changing => self.owner = user.to_vec(),
            Some((33, Value::Bytes(channel))) => {
                self.channels.insert(number(channel, 1).unwrap_or(0) as u32, channel.to_vec());
            }
            Some((34, Value::Bytes(config))) if self.changing => keep(&mut self.config, config),
            Some((35, Value::Bytes(module))) if self.changing => keep(&mut self.modules, module),
            _ => {}
        }
    }

    fn everything(&self, nonce: u64) -> Vec<u8> {
        let one = |field, message: &[u8]| frame(Message::default().bytes(field, message));
        let mut out = one(3, &Message::default().number(1, self.number.into()).bytes(13, self.env.as_bytes()).0);
        out.extend(one(13, &Message::default().bytes(1, self.version.as_bytes()).0));
        out.extend(one(4, &Message::default().number(1, self.number.into()).bytes(2, &self.owner).0));
        let now = jiff::Timestamp::now().as_second();
        for friend in FRIENDS.iter().filter(|_| nonce != u64::from(ONLY_SETTINGS)) {
            out.extend(one(4, &friend.entry(now, self.middle).0));
        }
        for channel in self.channels.values() {
            out.extend(one(10, channel));
        }
        for (field, kinds) in [(5, &self.config), (9, &self.modules)] {
            for (kind, settings) in kinds {
                out.extend(one(field, &Message::default().bytes(*kind, settings).0));
            }
        }
        out.extend(frame(Message::default().number(7, nonce)));
        out
    }

    /// The same friends, but around another place.
    pub fn around(self, middle: Spot) -> Pretend {
        Pretend { middle, ..self }
    }

    /// A message from Alex arrives.
    pub fn receive(channel: u32, text: &str, time: u32) -> Vec<u8> {
        arrive(EVERYBODY, channel, PORT_TEXT, text.as_bytes(), time)
    }

    /// The same for this radio alone.
    pub fn receive_alone(&self, text: &str, time: u32) -> Vec<u8> {
        arrive(self.number, 0, PORT_TEXT, text.as_bytes(), time)
    }

    /// Alex is somewhere else now.
    pub fn moved(lat: f64, lon: f64, time: u32) -> Vec<u8> {
        let place = |degrees: f64| (degrees * 1e7) as i32 as u32;
        let position = Message::default().four(1, place(lat)).four(2, place(lon));
        arrive(EVERYBODY, 0, PORT_PLACE, &position.0, time)
    }
}

/// A packet from Alex, passed on once.
fn arrive(to: u32, channel: u32, port: u64, payload: &[u8], time: u32) -> Vec<u8> {
    let data = Message::default().number(1, port).bytes(2, payload);
    let packet = Message::default()
        .four(1, ALEX)
        .four(2, to)
        .number(3, channel.into())
        .bytes(4, &data.0)
        .four(6, (crc32fast::hash(payload) ^ time).max(1))
        .four(7, time)
        .four(8, 6.25f32.to_bits())
        .number(9, 2)
        .number(15, 3);
    frame(Message::default().bytes(2, &packet.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Everything a radio tells, taken in.
    fn meet(radio: &mut Pretend) -> Meshtastic {
        let mut known = Meshtastic::default();
        let mut frames = Frames::default();
        // Small pieces, as they come over a wire.
        for piece in radio.talk(&[wake(), tell_everything(4242)].concat()).chunks(7) {
            for f in frames.feed(piece) {
                assert_eq!(known.hear(&f), known.told.map(|_| Event::People));
            }
        }
        assert_eq!(known.told, Some(4242));
        known
    }

    /// What it makes of the answers of a radio.
    fn listen(known: &mut Meshtastic, bytes: &[u8]) -> Vec<Event> {
        Frames::default().feed(bytes).iter().filter_map(|f| known.hear(f)).collect()
    }

    fn chat(known: &Meshtastic, name: &str) -> String {
        known.channels().into_iter().find(|c| c.name == name).expect("the channel").chat
    }

    #[test]
    fn a_radio_introduces_itself() {
        let known = meet(&mut Pretend::used("heltec-v4", "2.7.26.54e0d8d", 0xA1B2_C3D4));
        assert_eq!(known.name().as_deref(), Some("Robin's house"));
        assert_eq!(known.running().env.as_deref(), Some("heltec-v4"));
        assert_eq!(known.running().version, "2.7.26.54e0d8d");
        assert!(known.has_region());
        let names: Vec<_> = known.channels().into_iter().map(|c| (c.index, c.name)).collect();
        assert_eq!(names, [(0, "LongFast".into()), (1, "Family".into())]);
        assert!(!meet(&mut Pretend::fresh("heltec-v4", "2", 5)).has_region());
    }

    #[test]
    fn frames_are_found_between_log_lines_and_noise() {
        let mut frames = Frames::default();
        let good = still_here();
        let noise =
            [b"DEBUG | \x94 something \xC3\r\n".as_slice(), &[0x94, 0xC3, 0xFF, 0xFF, 1], &good, b"more", &good[..3]]
                .concat();
        assert_eq!(frames.feed(&noise), [vec![0x3A, 0]]);
        assert_eq!(frames.feed(&good[3..]), [vec![0x3A, 0]]);
        assert_eq!(frames.feed(&vec![7; 100_000]).len(), 0);
        assert!(frames.0.len() < 2, "noise isn't kept");
    }

    #[test]
    fn texts_from_the_air_have_a_name_and_a_channel() {
        let radio = Pretend::used("t", "2", 9);
        let mut known = meet(&mut radio.clone());
        let said = Pretend::receive(1, "Water at the school\r\nuntil 5 PM\u{7}", 1_798_000_000);
        let [Event::Text(heard)] = &listen(&mut known, &said)[..] else { panic!() };
        assert_eq!((heard.from.as_str(), heard.channel.as_str()), ("Alex next door", "Family"));
        assert_eq!((heard.text.as_str(), &heard.chat), ("Water at the school\nuntil 5 PM", &chat(&known, "Family")));
        assert_eq!((heard.hops, heard.signal, heard.sent), (Some(1), Some(6.25), Some(1_798_000_000)));
        assert!(heard.who.as_deref() == Some("00001234") && heard.packet.is_some() && !heard.sign);
        let said = radio.receive_alone("Are you home?", 1_798_000_001);
        let [Event::Text(heard)] = &listen(&mut known, &said)[..] else { panic!() };
        assert_eq!((heard.chat.as_str(), heard.channel.as_str()), ("p00001234", ""));
        // Cut off, or not a text at all.
        assert!(listen(&mut known, &frame(Message(vec![0x12, 0x7F, 1, 2]))).is_empty());
        assert!(listen(&mut known, &frame(Message(vec![0xFF; 40]))).is_empty());
    }

    #[test]
    fn people_have_a_place_and_a_battery() {
        let mut known = meet(&mut Pretend::used("t", "2", 9));
        let people = known.people();
        assert_eq!(people.len(), FRIENDS.len(), "the radio itself isn't one of them");
        let find = |name: &str| people.iter().find(|p| p.name.starts_with(name)).unwrap();
        let alex = find("Alex");
        assert_eq!((alex.id.as_str(), alex.battery, alex.reach), ("00001234", Some(78), Reach::Yes));
        assert!(alex.favorite && alex.heard.is_some() && alex.hops == Some(0) && alex.signal == Some(7.5));
        let (lat, lon) = alex.at.unwrap();
        assert!((lat - 44.6167).abs() < 1e-6 && (lon + 32.3423).abs() < 1e-6);
        assert_eq!((find("Lake").kind, find("Lake").reach), (Kind::Repeater, Reach::NoTexts));
        assert_eq!((find("Sam").reach, find("Sam").at, find("Sam").signal), (Reach::NoKey, None, None));
        assert_eq!(find("Creek").kind, Kind::Sensor);

        assert_eq!(listen(&mut known, &Pretend::moved(44.3332, -32.6881, 1_798_000_009)), [Event::People]);
        let alex = known.people().into_iter().find(|p| p.id == "00001234").unwrap();
        assert_eq!((alex.at, alex.heard, alex.hops), (Some((44.3332, -32.6881)), Some(1_798_000_009), Some(1)));
        // Nobody can fill the memory with radios that don't exist.
        for n in 0..2000u32 {
            let one = Message::default().number(1, (n + 70_000).into()).bytes(2, &Message::default().bytes(2, b"x").0);
            listen(&mut known, &frame(Message::default().bytes(4, &one.0)));
        }
        assert!(known.people().len() < MOST_NODES);
    }

    #[test]
    fn the_radio_says_what_became_of_a_text() {
        let mut radio = Pretend::used("t", "2", 9);
        let mut known = meet(&mut radio);
        let family = chat(&known, "Family");
        let mut tell = |chat: &str| {
            let order = say(&known, chat, "Hello", 77, true).unwrap();
            let answer = radio.talk(&order);
            listen(&mut known, &answer)
        };
        let fate = |fate| Event::Fate(77, fate);
        assert_eq!(tell(&family), [fate(Fate::Taken), fate(Fate::Passed)]);
        assert_eq!(tell("p00001234"), [fate(Fate::Taken), fate(Fate::Passed), fate(Fate::Arrived)]);
        assert_eq!(tell("p0000def0"), [fate(Fate::Taken), fate(Fate::Lost(Why::NoAnswer))]);
        assert_eq!(tell("p00009abc"), [fate(Fate::Taken), fate(Fate::Lost(Why::NoKey))]);
        assert_eq!(radio.told.len(), 3);
        // A radio without a region sends nothing, and says so.
        let mut fresh = Pretend::fresh("t", "2", 9);
        let mut known = meet(&mut fresh);
        let answer = fresh.talk(&say(&known, &known.channels()[0].chat, "Hello", 78, true).unwrap());
        assert_eq!(listen(&mut known, &answer), [Event::Fate(78, Fate::Lost(Why::Refused))]);
        let beat = fresh.talk(&still_here());
        assert!(!beat.is_empty() && listen(&mut known, &beat).is_empty(), "a sign of life, and no news");
        assert!(fresh.talk(&hello()).is_empty());
    }

    #[test]
    fn channels_come_and_go_without_gaps() {
        let mut radio = Pretend::used("t", "2", 9);
        let known = meet(&mut radio);
        let names = |k: &Meshtastic| k.channels().into_iter().map(|c| (c.index, c.name, c.open)).collect::<Vec<_>>();
        let usual = (0, "LongFast".to_string(), true);
        assert_eq!(names(&known), [usual.clone(), (1, "Family".into(), false)]);
        radio.talk(&add_channel(&known, "Street", &[5; 32]).unwrap());
        let known = meet(&mut radio);
        assert_eq!(names(&known), [usual.clone(), (1, "Family".into(), false), (2, "Street".into(), false)]);
        for (name, key) in [("", &[5; 32][..]), ("Twelve bytes", &[5; 32]), ("a\nb", &[5; 32]), ("Short", &[5; 3])] {
            assert!(add_channel(&known, name, key).is_none(), "{name:?}");
        }
        let street = chat(&known, "Street");
        for order in remove_channel(&known, &chat(&known, "Family")).unwrap() {
            radio.talk(&order);
        }
        let known = meet(&mut radio);
        assert_eq!(names(&known), [usual, (1, "Street".into(), false)]);
        assert_eq!(chat(&known, "Street"), street, "its messages stay with it");
        assert!(remove_channel(&known, &chat(&known, "LongFast")).is_none(), "the first one stays");
        assert!(!radio.restart);

        // Until every place is taken.
        for i in 2..PLACES {
            let known = meet(&mut radio);
            radio.talk(&add_channel(&known, &format!("No {i}"), &[1; 16]).unwrap());
        }
        assert!(add_channel(&meet(&mut radio), "One more", &[1; 16]).is_none());
    }

    #[test]
    fn a_link_brings_others_into_a_channel() {
        let known = meet(&mut Pretend::used("t", "2", 9));
        let link = channel_link(&known, &chat(&known, "Family")).unwrap();
        assert_eq!(read_channel_link(&link).unwrap(), [("Family".to_string(), vec![7; 32])]);
        assert!(channel_link(&known, &chat(&known, "LongFast")).is_none(), "everybody has that one");
        // The ways that apps write it.
        let set = link.split('#').nth(1).unwrap();
        for other in
            [format!(" https://www.meshtastic.org/e/#{set}?add=true "), format!("https://meshtastic.org/E/#{set}==")]
        {
            assert_eq!(read_channel_link(&other).unwrap()[0].0, "Family", "{other}");
        }
        for bad in [
            "",
            "https://example.org/e/#CgcSAQEaAlgK",
            "https://meshtastic.org/e/#",
            "https://meshtastic.org/e/#é",
            "https://meshtastic.org/d/#CgcSAQE",
        ] {
            assert!(read_channel_link(bad).is_none(), "{bad}");
        }
        let card = card(&known).unwrap();
        let contact = unbase64(card.strip_prefix("https://meshtastic.org/v/#").unwrap()).unwrap();
        assert_eq!(
            (number(&contact, 1), text(bytes(&contact, 2).unwrap(), 2)),
            (Some(9), Some("Robin's house".into()))
        );
    }

    #[test]
    fn a_text_goes_out_only_on_a_channel_that_is_on() {
        let mut radio = Pretend::used("t", "2", 9);
        let known = meet(&mut radio);
        let (usual, family) = (chat(&known, "LongFast"), chat(&known, "Family"));
        radio.talk(&say(&known, &family, " All is well here ", 77, true).unwrap());
        assert_eq!(radio.sent, [(1, "All is well here".into())]);
        assert!(
            say(&known, &on_channel("Family", &[8; 32]), "x", 77, true).is_none(),
            "the same name with another key"
        );
        assert!(say(&known, "p00004321", "x", 77, true).is_none(), "nobody has heard of them");
        assert!(say(&known, &usual, "  ", 77, true).is_none());
        assert!(say(&known, &usual, &"é".repeat(LONGEST_TEXT / 2 + 1), 77, true).is_none(), "bytes count, not letters");
    }

    #[test]
    fn settings_survive_new_software() {
        let mut old = Pretend::used("t-echo", "2", 0xAB);
        let settings = meet(&mut old).settings().unwrap();
        assert!(settings.complete());
        let text = serde_json::to_vec(&settings).unwrap();
        assert_eq!(Settings::read(&text).unwrap(), settings);
        assert!(!format!("{settings:?}").contains("07"), "keys never end up in a log");

        let mut new = Pretend::fresh("t-echo", "3", 0xAB);
        assert_ne!(meet(&mut new).settings().unwrap(), settings);
        for order in settings.put_back(0xAB).unwrap() {
            assert!(new.talk(&order).is_empty());
        }
        assert_eq!(meet(&mut new).settings().unwrap(), settings);
        assert_eq!(meet(&mut new).name().as_deref(), Some("Robin's house"));
        assert!(Settings::read(b"{}").is_none());
    }

    #[test]
    fn the_app_gets_a_file_it_knows() {
        let settings = meet(&mut Pretend::used("t", "2", 9)).settings().unwrap();
        let file = settings.for_the_app().unwrap();
        assert_eq!((text(&file, 1), text(&file, 2)), (Some("Robin's house".into()), Some("RBN".into())));
        let config = bytes(&file, 4).unwrap();
        assert_eq!(number(bytes(config, 6).unwrap(), 7), Some(1), "the region");
        assert_eq!(bytes(bytes(config, 9).unwrap(), 2).unwrap().len(), 32, "the key moved from 8 to 9");
        let modules = bytes(&file, 5).unwrap();
        assert!(bytes(modules, 10).is_some() && bytes(modules, 9).is_none());
        let link = text(&file, 3).unwrap();
        assert!(link.starts_with("https://meshtastic.org/e/#") && !link.contains('='), "{link}");
        for (plain, coded) in [("", ""), ("f", "Zg"), ("fo", "Zm8"), ("foo", "Zm9v"), ("\u{3ff}>?", "z78-Pw")] {
            assert_eq!(base64(plain.as_bytes()), coded);
            assert_eq!(unbase64(&format!("{}==", coded.replace('-', "+"))).as_deref(), Some(plain.as_bytes()));
        }
    }

    #[test]
    fn a_new_radio_gets_a_name_and_a_region() {
        let mut radio = Pretend::fresh("t", "2", 9);
        let known = meet(&mut radio);
        let band = |name| Band::named(name).unwrap();
        for (name, number) in [("US", 1), ("EU_868", 3), ("JP", 5)] {
            for order in first_settings(&known, "Raft at the corner", "RAFT", band(name)).unwrap() {
                radio.talk(&order);
            }
            let after = meet(&mut radio);
            assert_eq!(after.name().as_deref(), Some("Raft at the corner"));
            assert_eq!(super::number(after.lora(), 7), Some(number), "{name}");
            assert!(after.has_region());
            assert_eq!(after.hops(), 3, "the rest stays");
        }
        let refused = |long, short| first_settings(&known, long, short, band("US")).is_none();
        assert!(refused("", "RAFT") && refused("Raft", "TOOLONG"));
    }
}
