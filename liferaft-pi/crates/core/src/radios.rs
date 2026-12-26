//! What the dashboard can ask the part that looks after the LoRa radios, and
//! what it hears back.
//!
//! That part has a user of its own. It can open the USB sockets and nothing
//! else, and no other part can. The rules for changing a radio are in
//! [`crate::radio`]; whoever sends these requests can't get around them.

use crate::chat::{Care, Channel, Chat, Going, Message, Person, Traffic, Which};
use crate::control::Secret;
use crate::lang::Lang;
use crate::radio::{Choice, Firmware, Found, Image, Kept, Role, Running, Stop, Way};
use crate::repeat::{Pace, Repeat};
use crate::roll::{Key, Member, Tally};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

/// Radios are named by the USB socket they are in, such as "1-1.2". That stays
/// the same while a radio restarts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "kebab-case")]
pub enum Ask {
    /// Everything there is to see.
    View,
    /// Asks something that may not be a radio at all who it is.
    Greet {
        radio: String,
    },
    /// Looks at the chip and its memory. The radio starts again afterwards.
    Inspect {
        radio: String,
    },
    /// The boards that this radio could be.
    Boards {
        radio: String,
    },
    /// The software for one of them.
    Images {
        radio: String,
        board: String,
    },
    /// What a change would mean, before the owner agrees to it.
    Plan {
        radio: String,
        board: String,
        image: String,
    },
    PlanBack {
        radio: String,
        copy: String,
    },
    /// Copies what is on the radio and changes nothing.
    Save {
        radio: String,
    },
    /// Copies only the radio's live settings and keys over serial, without
    /// entering its bootloader or interrupting reception for a full flash read.
    SaveSettings {
        radio: String,
    },
    /// Whether radio messages may be opened with the password on a screen and
    /// keyboard plugged into the hub.
    ScreenMessages {
        on: bool,
    },
    /// Somebody at the hub's own keyboard typed the dashboard's password. Only
    /// the dashboard can tell, so only it may say so.
    ScreenOpen,
    /// Somebody is still using that keyboard.
    ScreenStay,
    ScreenLock,
    Write {
        radio: String,
        board: String,
        image: String,
        typed: String,
        lose: bool,
        then: Then,
    },
    Back {
        radio: String,
        copy: String,
        typed: String,
        lose: bool,
    },
    /// A name and the rules of the air for a radio that has neither.
    SetUp {
        radio: String,
        first: First,
    },
    /// Stops the work, as long as nothing on the radio has changed.
    Cancel,
    /// The owner has read how the last work ended.
    Noted,
    /// Deletes a copy.
    Forget {
        copy: String,
    },
    /// Sends one text, also with a radio that isn't used for messages. With a
    /// pace, the hub goes on saying it.
    Say {
        radio: String,
        chat: String,
        text: String,
        #[serde(default)]
        pace: Option<Pace>,
    },
    /// The hub doesn't say an announcement again.
    NoMore {
        id: u64,
    },
    /// Uses a radio for messages from now on, also after a restart, or not any
    /// more. From here on, radios go by their own number, because their
    /// messages stay when they move to another socket.
    Use {
        radio: String,
        on: bool,
    },
    /// All conversations.
    Chats,
    /// A piece of one conversation: the newest, or what came before a message.
    Chat {
        radio: String,
        chat: String,
        before: Option<u64>,
    },
    Send {
        radio: String,
        chat: String,
        text: String,
        #[serde(default)]
        care: Care,
    },
    /// Sends a text again that didn't get there.
    Again {
        id: u64,
        #[serde(default)]
        care: Care,
    },
    /// The hub doesn't go on with texts that haven't arrived.
    Enough {
        which: Which,
    },
    /// The owner has seen everything up to this message.
    Read {
        radio: String,
        chat: String,
        id: u64,
    },
    /// Deletes a conversation from the hub.
    Clear {
        radio: String,
        chat: String,
    },
    /// Everybody that a radio knows.
    People {
        radio: String,
    },
    /// Lets a radio tell the others who it is.
    Hello {
        radio: String,
    },
    /// The channels of a radio, with what others need to join them.
    Channels {
        radio: String,
    },
    /// A name makes a new channel, and a link joins one.
    AddChannel {
        radio: String,
        typed: Secret,
    },
    RemoveChannel {
        radio: String,
        chat: String,
    },
    /// Lets the hub answer people who send this radio "?" and a word, or stops
    /// that.
    Answers {
        radio: String,
        on: bool,
    },
    /// Chooses the one person whom the hub tells over this radio when
    /// something is wrong with it, or nobody.
    Warn {
        radio: String,
        whom: Option<Whom>,
    },
    /// The radios that people can ask right now. For the guest page.
    Answering,
    /// The people whom the owner asks whether they are OK, and what they said.
    Group,
    /// Puts somebody into that group, who hears about it.
    Join {
        radio: String,
        chat: String,
        lang: Lang,
    },
    Leave {
        radio: String,
        chat: String,
    },
    /// Asks everybody in the group whether they are OK, or only one of them.
    AskGroup {
        only: Option<Key>,
    },
    /// Nobody gets the question any more from now on.
    StopAsking,
    /// The same text for everybody in the group, each on their own.
    Tell {
        text: String,
        care: Care,
    },
    /// The owner knows from somewhere else that somebody is OK.
    Safe {
        radio: String,
        chat: String,
    },
}

/// Somebody for the hub to write to by itself.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Whom {
    pub chat: String,
    pub lang: Lang,
    /// Also when it only runs on its battery. With a solar panel that happens
    /// every night.
    pub battery: bool,
}

impl Ask {
    /// The hub's own screen shows messages and sends some. Whatever could cost
    /// a radio its software or its settings needs the dashboard.
    pub fn for_the_screen(&self) -> bool {
        matches!(
            self,
            Ask::View | Ask::Chats | Ask::Chat { .. } | Ask::Send { .. } | Ask::Read { .. } | Ask::Use { on: true, .. }
        )
    }
}

/// What comes after new software has been written.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "then", rename_all = "kebab-case")]
pub enum Then {
    /// It stays as it is after its first start.
    Nothing,
    /// The settings that were on it just before. Only the same project
    /// understands them.
    Keep,
    /// The settings from an older copy.
    Copy {
        key: String,
    },
    First(First),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct First {
    pub name: String,
    /// Up to four letters, for Meshtastic.
    pub short: String,
    /// For managing a repeater or a room server over the air.
    pub password: Option<Secret>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "answer", rename_all = "kebab-case")]
pub enum Answer {
    View(Box<View>),
    Boards { boards: Vec<Choice> },
    Images { images: Vec<Offer> },
    Plan(Box<Proposal>),
    Chats(Box<Chats>),
    Chat(Box<Page>),
    People(Box<People>),
    Channels(Box<Channels>),
    Answering { radios: Vec<Asked> },
    Group(Box<Group>),
    Done,
    No { why: No },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum No {
    /// One radio at a time.
    Busy,
    /// It isn't plugged in any more.
    Gone,
    /// Nothing to stop, or it is too late for that.
    Late,
    /// The hub's battery is too low to start something like this.
    Battery,
    /// The hub might restart, because an update is on trial.
    Trial,
    /// The memory card has no room for another copy.
    Full,
    NoCopy,
    /// This card came without radio software.
    NoLibrary,
    /// Empty, too long, or for a channel that is off.
    Text,
    Name,
    Password,
    /// The radio took nothing in.
    Refused,
    Silent,
    NotYours,
    /// That channel or person isn't there any more.
    NoChat,
    /// The radio isn't used for messages, or not ready for them yet.
    NotReady,
    /// Neither a good name for a channel nor a link to one.
    Channel,
    /// The radio can't hold more channels.
    Places,
    /// The group can't hold more people.
    Crowd,
    /// The hub is trying to send so many texts already that others on the air
    /// would hardly get a word in.
    Queue,
    /// Enough announcements go out again and again already.
    Repeats,
    /// The hub can't know when something ends, because its clock may be wrong.
    Clock,
    /// Nobody has said yet in which region the hub is, so no radio can be set
    /// up for it.
    Region,
    #[serde(untagged)]
    Stop(Stop),
}

impl No {
    /// The word for the address of a page. The dashboard has a sentence for
    /// each.
    pub fn code(self) -> String {
        match serde_json::to_value(self) {
            Ok(serde_json::Value::String(code)) => code,
            _ => String::new(),
        }
    }

    pub fn all() -> Vec<No> {
        let own = [
            No::Busy,
            No::Gone,
            No::Late,
            No::Battery,
            No::Trial,
            No::Full,
            No::NoCopy,
            No::NoLibrary,
            No::Text,
            No::Name,
            No::Password,
            No::Refused,
            No::Silent,
            No::NotYours,
            No::NoChat,
            No::NotReady,
            No::Channel,
            No::Places,
            No::Crowd,
            No::Queue,
            No::Repeats,
            No::Clock,
            No::Region,
        ];
        own.into_iter().chain(Stop::ALL.map(No::Stop)).collect()
    }
}

impl From<Stop> for No {
    fn from(stop: Stop) -> No {
        No::Stop(stop)
    }
}

/// Everything the dashboard shows about radios.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct View {
    pub radios: Vec<Seen>,
    pub job: Option<Job>,
    /// The newest first.
    pub copies: Vec<Kept>,
    pub unfinished: Vec<Unfinished>,
    pub stock: Option<Stock>,
    /// Messages that the owner hasn't seen.
    pub unread: usize,
    /// The number of the last message that came in.
    pub newest: u64,
    #[serde(default)]
    pub group: Tally,
    #[serde(default)]
    pub usb: Sockets,
    /// When this was looked up, in seconds since 1970.
    #[serde(default)]
    pub now: i64,
    /// Whether the owner lets the password open messages on the hub's own
    /// screen, and whether they are open there now.
    #[serde(default)]
    pub screen_messages: bool,
    #[serde(default)]
    pub screen_open: bool,
}

impl View {
    /// What anybody may know who stands in front of the hub: that there are
    /// radios and how many messages wait, but no names, channels or numbers.
    pub fn for_a_stranger(mut self) -> View {
        for r in &mut self.radios {
            (r.name, r.found, r.region, r.signs) = (None, None, None, Signs::default());
            r.channels.clear();
            r.id = r.id.take().map(|_| String::new());
        }
        if let Some(job) = &mut self.job {
            job.name = self.radios.iter().find(|r| r.at == job.radio).map_or("LoRa", |r| &r.usb).into();
        }
        self.copies.clear();
        self.unfinished.clear();
        self.usb = Sockets::default();
        self.screen_open = false;
        self
    }
}

/// Messages on the hub's own screen: closed after every start, opened by the
/// password, and closed again when nobody presses a key for a while.
#[derive(Clone, Copy, Debug, Default)]
pub struct Door {
    /// When it was opened, and when somebody was last there.
    open: Option<(Instant, Instant)>,
}

impl Door {
    pub const IDLE: Duration = Duration::from_secs(5 * 60);
    pub const LONGEST: Duration = Duration::from_secs(60 * 60);

    pub fn open(&mut self, now: Instant) {
        self.open = Some((now, now));
    }

    pub fn lock(&mut self) {
        self.open = None;
    }

    pub fn is_open(&self, now: Instant) -> bool {
        self.open.is_some_and(|(opened, seen)| now - opened < Door::LONGEST && now - seen < Door::IDLE)
    }

    /// Doesn't open it again once it has closed.
    pub fn stay(&mut self, now: Instant) {
        if !self.is_open(now) {
            self.open = None;
        } else if let Some((_, seen)) = &mut self.open {
            *seen = now;
        }
    }
}

/// What the hub sees on its USB sockets beside the radios. It tells a cable
/// that only carries power from a radio that doesn't talk.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sockets {
    /// Sockets where no data comes from. Something in them gets power at most.
    pub empty: usize,
    /// Sockets with something in them that doesn't say what it is.
    pub stuck: usize,
    /// How often something took too much power since the start.
    pub overloads: usize,
    /// Everything else that is plugged in, such as a keyboard, by its name.
    pub others: Vec<String>,
    /// Those whose makers have their chips in radios, and that have no serial
    /// line to talk over.
    #[serde(default)]
    pub lineless: Vec<String>,
}

/// The radio software on this hub.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stock {
    pub boards: usize,
    pub meshtastic: String,
    pub meshcore: String,
}

/// Something in a USB socket.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Seen {
    pub at: String,
    /// What it calls itself over USB.
    pub usb: String,
    pub state: State,
    pub name: Option<String>,
    pub running: Option<Running>,
    pub found: Option<Found>,
    /// How it takes new software, as far as its USB numbers tell.
    pub way: Option<Way>,
    /// The name of the board, once that is certain.
    pub board: Option<String>,
    pub channels: Vec<Channel>,
    /// Without a region a radio is silent. `None` if that isn't known.
    pub region: Option<bool>,
    /// Its own number, once it can be used for messages.
    pub id: Option<String>,
    pub link: Link,
    /// Bytes that fit into one text on a channel.
    pub room: usize,
    #[serde(default)]
    pub signs: Signs,
}

/// What the hub has noticed that shows how well a radio works. All of this
/// happened. What may be behind it is another matter.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Signs {
    /// Why it has no name yet, after the hub asked.
    pub silence: Option<Silence>,
    /// When it last said something over the cable that the hub understood.
    pub answered: Option<i64>,
    /// It answered everything that the hub has to know.
    pub whole: bool,
    /// Its own switch for sending. `None` if it has none or didn't tell.
    pub sends: Option<bool>,
    /// The speed that others have to use as well, by its name.
    pub speed: Option<String>,
    /// How many others it knows, and how many of them it heard lately.
    pub others: usize,
    pub near: usize,
    /// When it last heard another radio.
    pub heard: Option<i64>,
    pub texts: Traffic,
}

/// Somebody was heard lately if it wasn't longer ago than this.
pub const LATELY: i64 = 2 * 3600;

/// How a radio didn't answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Silence {
    /// Its line opens, and nothing comes.
    Mute,
    /// It says something in none of the languages that the hub knows.
    Babble,
    /// It says itself that it waits for new software.
    Loader,
    /// It says itself that it can't start.
    Crash,
    /// The hub's system doesn't let the hub open the line.
    Denied,
    /// Something else on the hub is using the line.
    Taken,
    /// The line didn't open for another reason.
    Broken,
}

impl Silence {
    /// Tells it from what came over the line. The words are those of the
    /// loader in an ESP32:
    /// https://docs.espressif.com/projects/esptool/en/latest/esp32s3/advanced-topics/boot-mode-selection.html
    pub fn of(heard: &[u8]) -> Silence {
        let text = String::from_utf8_lossy(heard).to_lowercase();
        let says = |words: &str| text.contains(words);
        // A few wrong signs come up when any line is opened.
        if heard.len() < 8 {
            Silence::Mute
        } else if says("waiting for download") {
            Silence::Loader
        } else if says("invalid header") || says("flash read err") || text.matches("rst:0x").count() > 2 {
            Silence::Crash
        } else {
            Silence::Babble
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum State {
    /// May be anything. Nobody has asked it yet.
    Unasked,
    Asking,
    Known,
    /// Has a serial line and didn't answer in any language.
    Quiet,
    /// Shows its drive and waits for software.
    Drive,
    /// Being worked on.
    Busy,
}

/// How the hub is connected to a radio for messages.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Link {
    /// The owner doesn't use it for messages.
    #[default]
    Off,
    /// Messages come and go.
    Open,
    /// The hub is getting to know it.
    Opening,
    /// It doesn't answer. The hub keeps trying.
    Silent,
    /// New software is going on it, or something like that.
    Busy,
    /// It isn't plugged in.
    Gone,
}

/// A radio that messages go through, or went through once.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Station {
    pub id: String,
    pub name: String,
    pub firmware: Firmware,
    /// The socket, while it is plugged in.
    pub at: Option<String>,
    pub link: Link,
    /// It has no rules for the air here yet, so it sends nothing.
    pub silent: bool,
    pub channels: Vec<Channel>,
    /// The hub answers people who send it "?" and a word.
    pub answers: bool,
    /// Whom the hub tells when something is wrong with it.
    pub warns: Option<Warned>,
    /// When it last answered the hub, as long as the hub remembers.
    #[serde(default)]
    pub contact: Option<i64>,
}

/// The one person whom the hub writes to by itself.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Warned {
    #[serde(flatten)]
    pub whom: Whom,
    pub name: String,
}

/// A radio that answers people, as guests see it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Asked {
    pub name: String,
    pub firmware: Firmware,
    /// With this link the app on a phone knows the radio at once.
    pub card: Option<String>,
}

/// The people whom the owner asks whether they are OK.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Group {
    /// The most urgent first.
    pub people: Vec<InGroup>,
    pub tally: Tally,
    pub stations: Vec<Station>,
    /// Those whom a radio can write to and who aren't in it, by radio.
    pub others: Vec<(String, Person)>,
    /// The last text for all of them, with one message for each.
    #[serde(default)]
    pub told: Vec<Message>,
    /// Those of them that the hub goes on trying to send.
    #[serde(default)]
    pub going: Vec<Going>,
    /// Bytes that fit into one text to any of them. 0 if none can go out.
    #[serde(default)]
    pub room: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct InGroup {
    #[serde(flatten)]
    pub member: Member,
    /// Seconds until the hub asks them again. `None` if it won't.
    pub next: Option<u64>,
    /// The question is on its way.
    pub going: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Chats {
    pub stations: Vec<Station>,
    /// The newest first. Channels without messages aren't among them.
    pub chats: Vec<Chat>,
    /// What the hub goes on trying to send, the oldest first.
    #[serde(default)]
    pub going: Vec<Going>,
    /// The announcements that it says again and again.
    #[serde(default)]
    pub repeats: Vec<Repeat>,
    /// The memory card doesn't take new messages, so they are gone after the
    /// next restart.
    pub unsaved: bool,
}

/// A piece of one conversation.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Page {
    pub station: Station,
    pub chat: String,
    pub name: String,
    /// Whom it is with, if it is with one person alone.
    pub person: Option<Person>,
    /// Everybody can read along.
    pub open: bool,
    /// The newest last.
    pub messages: Vec<Message>,
    /// Those of them that the hub goes on trying to send.
    #[serde(default)]
    pub going: Vec<Going>,
    /// There are older ones.
    pub more: bool,
    /// Bytes that fit into one text. 0 if nothing can go out here.
    pub room: usize,
    /// Messages in other conversations that the owner hasn't seen.
    pub elsewhere: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct People {
    pub station: Station,
    pub people: Vec<Person>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Channels {
    pub station: Station,
    /// For each channel of the station what others need to join it. Everybody
    /// has the usual one already.
    pub links: Vec<Option<Secret>>,
    /// With this link the app on a phone knows the radio at once.
    pub card: Option<String>,
    /// There is room for more channels.
    pub room: bool,
}

/// Software to pick.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Offer {
    pub key: String,
    pub firmware: Firmware,
    pub version: String,
    pub role: Role,
    pub look: String,
    pub supported: bool,
    pub bytes: u64,
}

impl From<&Image> for Offer {
    fn from(image: &Image) -> Offer {
        Offer {
            key: image.key.clone(),
            firmware: image.firmware,
            version: image.version.clone(),
            role: image.role,
            look: image.look.clone(),
            supported: image.supported,
            bytes: image.bytes(),
        }
    }
}

/// What a change would mean.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Proposal {
    /// `None` when an old copy goes back.
    pub offer: Option<Offer>,
    pub board: Option<String>,
    /// What the owner has to type.
    pub phrase: String,
    pub way: Way,
    pub clears: bool,
    /// The settings that are on it now would fit the new software.
    pub keeps: bool,
    /// Older copies with settings that would fit, and when they were made.
    pub copies: Vec<(String, i64)>,
}

/// The one thing that is being done to a radio, or how it ended.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Job {
    pub radio: String,
    /// What people would call it.
    pub name: String,
    pub work: Work,
    pub step: Step,
    pub percent: Option<u8>,
    /// Nothing on the radio has changed yet, so it can be stopped.
    pub harmless: bool,
    pub end: Option<End>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Work {
    Inspect,
    Save,
    Write,
    Back,
    SetUp,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Step {
    /// Reads its settings over the serial line.
    Settings,
    /// Restarts it into its loader.
    Loader,
    /// Waits for the owner's hands.
    Press(Press),
    Reading,
    /// Reads the new software from the memory card and checks it.
    Checking,
    Clearing,
    Writing,
    /// Waits for the new software to answer.
    Starting,
    /// Puts settings on it.
    Naming,
}

/// What only a person can do.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Press {
    /// Twice, quickly, on the reset button.
    ResetTwice,
    /// Hold BOOT, press RST once, let go of BOOT.
    HoldBoot,
    /// Hold BOOTSEL while plugging it in.
    HoldBootsel,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "end", rename_all = "kebab-case")]
pub enum End {
    Good {
        running: Option<Running>,
        /// Whether the settings went on. `None` if there were none to put on.
        settings: Option<bool>,
        copy: Option<String>,
    },
    Cancelled,
    Failed {
        why: Trouble,
        /// Something was written already, so the radio may not start.
        changed: bool,
        copy: Option<String>,
    },
}

/// What can go wrong on the way.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Trouble {
    /// Pulled out, or it lost power.
    Unplugged,
    /// Its loader didn't open, also not by hand.
    NoLoader,
    /// The chip only takes software from its maker.
    Locked,
    Reading,
    /// What was read back differs from what was written.
    Writing,
    /// Written and checked, but it doesn't say who it is.
    NoAnswer,
    /// The hub's memory card.
    Storage,
    #[serde(untagged)]
    Stop(Stop),
}

impl Trouble {
    pub const OWN: [Trouble; 7] = [
        Trouble::Unplugged,
        Trouble::NoLoader,
        Trouble::Locked,
        Trouble::Reading,
        Trouble::Writing,
        Trouble::NoAnswer,
        Trouble::Storage,
    ];

    pub fn code(self) -> String {
        match serde_json::to_value(self) {
            Ok(serde_json::Value::String(code)) => code,
            _ => String::new(),
        }
    }
}

impl From<Stop> for Trouble {
    fn from(stop: Stop) -> Trouble {
        Trouble::Stop(stop)
    }
}

/// A write that was cut off, for example by a power cut. The radio's own
/// loader still works, so it can be repeated or put back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Unfinished {
    /// The number of the radio, as in [`Found`].
    pub id: String,
    pub name: String,
    /// What was on it before.
    pub copy: Option<String>,
    pub found: Found,
    /// Seconds since 1970.
    pub since: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_radio_that_nobody_understands_still_tells_something() {
        for (heard, means) in [
            ("", Silence::Mute),
            ("\u{0}?\r\n", Silence::Mute),
            (
                "ESP-ROM:esp32s3-20210327\r\nrst:0x1 (POWERON),boot:0x0 (DOWNLOAD(USB/UART0))\r\nwaiting for download\r\n",
                Silence::Loader,
            ),
            (
                "rst:0x7 (TG0WDT_SYS_RST),boot:0x8 (SPI_FAST_FLASH_BOOT)\r\ninvalid header: 0xffffffff\r\n",
                Silence::Crash,
            ),
            ("rst:0x3\r\nrst:0x3\r\nrst:0x3\r\n", Silence::Crash),
            ("INFO  | 12:00:01 [Router] Nothing for you\r\n", Silence::Babble),
            ("rst:0x1 (POWERON)\r\nHello from a weather station\r\n", Silence::Babble),
        ] {
            assert_eq!(Silence::of(heard.as_bytes()), means, "{heard:?}");
        }
    }

    #[test]
    fn requests_and_answers_survive_the_line() {
        let write = Ask::Write {
            radio: "1-1.2".into(),
            board: "heltec-v4".into(),
            image: "x".into(),
            typed: "WRITE MESHCORE".into(),
            lose: false,
            then: Then::First(First {
                name: "Raft".into(),
                short: "RAFT".into(),
                password: Some(Secret("letmein".into())),
            }),
        };
        assert!(!format!("{write:?}").contains("letmein"));
        // Whoever only stands at the hub's keyboard can't cost a radio
        // anything.
        let radio = || "m00000009".to_string();
        assert!(!write.for_the_screen() && !Ask::Use { radio: radio(), on: false }.for_the_screen());
        assert!(!Ask::Channels { radio: radio() }.for_the_screen(), "those have keys in them");
        // Nor can they have the hub write to somebody.
        let whom = Whom { chat: "p00001234".into(), lang: Lang::Es, battery: true };
        let warn = Ask::Warn { radio: radio(), whom: Some(whom.clone()) };
        assert!(!warn.for_the_screen() && !Ask::Answers { radio: radio(), on: true }.for_the_screen());
        assert_eq!(serde_json::from_str::<Ask>(&serde_json::to_string(&warn).unwrap()).unwrap(), warn);
        let warned = Warned { whom, name: "Alex".into() };
        assert_eq!(serde_json::from_str::<Warned>(&serde_json::to_string(&warned).unwrap()).unwrap(), warned);
        for ask in [Ask::ScreenOpen, Ask::ScreenStay, Ask::ScreenLock, Ask::ScreenMessages { on: true }] {
            assert!(!ask.for_the_screen(), "{ask:?}");
        }
        assert!(Ask::View.for_the_screen() && Ask::Use { radio: radio(), on: true }.for_the_screen());
        let text = serde_json::to_string(&write).unwrap();
        assert_eq!(serde_json::from_str::<Ask>(&text).unwrap(), write);
        assert_eq!(serde_json::from_str::<Ask>(r#"{"ask":"view"}"#).unwrap(), Ask::View);
        for why in No::all() {
            let answer = Answer::No { why };
            assert_eq!(serde_json::from_str::<Answer>(&serde_json::to_string(&answer).unwrap()).unwrap(), answer);
            assert!(!why.code().is_empty());
        }
        let job = Job {
            radio: "1-1".into(),
            name: "x".into(),
            work: Work::Write,
            step: Step::Press(Press::ResetTwice),
            percent: None,
            harmless: false,
            end: Some(End::Failed { why: Stop::SoftDevice.into(), changed: true, copy: None }),
        };
        let view = Answer::View(Box::new(View { job: Some(job), ..View::default() }));
        assert_eq!(serde_json::from_str::<Answer>(&serde_json::to_string(&view).unwrap()).unwrap(), view);
        let link =
            Ask::AddChannel { radio: "m00000009".into(), typed: Secret("meshcore://channel/add?secret=07".into()) };
        assert!(!format!("{link:?}").contains("07\""), "keys never end up in a log");
    }

    #[test]
    fn the_door_closes_by_itself_and_stays_closed() {
        let (t0, minute) = (Instant::now(), Duration::from_secs(60));
        let mut door = Door::default();
        door.stay(t0);
        assert!(!door.is_open(t0), "closed at the start, and a key alone doesn't open it");
        door.open(t0);
        assert!(door.is_open(t0 + minute * 4) && !door.is_open(t0 + minute * 5));
        door.stay(t0 + minute * 4);
        assert!(door.is_open(t0 + minute * 8));
        door.stay(t0 + minute * 9);
        assert!(!door.is_open(t0 + minute * 9), "too late to stay");
        door.open(t0);
        (1..30).for_each(|n| door.stay(t0 + minute * 2 * n));
        assert!(door.is_open(t0 + minute * 59) && !door.is_open(t0 + minute * 60), "an hour at most");
        door.open(t0);
        door.lock();
        assert!(!door.is_open(t0));
    }
}
