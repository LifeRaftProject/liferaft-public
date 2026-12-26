//! How far a radio has come, from the socket to a text that arrived, and what
//! helps where it got stuck.
//!
//! A step is good only if the hub has seen that it is. A cable, a board and an
//! antenna can't be looked at from here, so whatever may be behind a problem
//! is a guess, and the pages say that.

use super::messages::{ago, why_lost};
use super::radios::named;
use jiff::Timestamp;
use liferaft_core::chat::{State as Sent, Why as Lost};
use liferaft_core::radio::{Firmware, Role, Running};
use liferaft_core::radios::{LATELY, Link, Seen, Silence, State};

/// What a step is about, how it stands, and that in words. The mood is `good`,
/// `wait`, `look`, `bad` or `off`.
pub(super) type Step = (&'static str, &'static str, String);

/// Every step needs the one before it.
pub(super) const STEPS: [&str; 10] = [
    "USB cable",
    "Data line",
    "Board",
    "Software",
    "Language",
    "Connection",
    "Hearing",
    "Sending",
    "Other radios",
    "Last text",
];

/// A text has this long to be confirmed, in seconds.
const PATIENCE: i64 = 120;

/// Where a radio is stuck, or what comes next for it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Snag {
    /// It may not be a radio, so nobody has asked it anything.
    Stranger,
    Denied,
    Taken,
    Broken,
    /// Its loader waits for software. With a drive of its own or without.
    Loader {
        drive: bool,
    },
    Mute,
    Crash,
    Babble,
    Partial,
    Unused,
    Stopped,
    NoRegion,
    SendingOff,
    NoChannel,
    Nobody,
    First,
    Unconfirmed,
    Lost(Lost),
}

/// Something to press on the page about a snag.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Act {
    /// The hub asks the radio who it is.
    Greet(&'static str),
    /// The radio gets used for messages.
    Use,
    /// Another page. `{at}` and `{id}` stand for this radio.
    Page(&'static str, &'static str),
}

/// Somebody stands high up or keeps a group's messages, and writes nothing.
pub(super) fn keeps(radio: &Seen) -> bool {
    radio.running.as_ref().is_some_and(|r| matches!(r.role, Some(Role::Repeater | Role::RoomServer)))
}

fn meshtastic(radio: &Seen) -> bool {
    radio.running.as_ref().is_some_and(|r| r.firmware == Firmware::Meshtastic)
}

fn count(n: usize, one: &str, many: &str) -> String {
    if n == 1 { format!("1 {one}") } else { format!("{n} {many}") }
}

/// From the socket to a text that somebody has. Being plugged in, being known,
/// being connected and being able to send are different things.
pub(super) fn steps(radio: &Seen, now: Timestamp) -> [Step; 10] {
    let (signs, known, keeper) = (&radio.signs, radio.state == State::Known, keeps(radio));
    let ago = |at: i64| ago(at, now);
    let line = match (radio.state, signs.silence) {
        (State::Unasked, _) => ("wait", "Not opened yet, because this may not be a radio"),
        (State::Asking, _) => ("wait", "The hub is opening it"),
        (State::Busy, _) => ("wait", "The hub is working on the radio"),
        (State::Drive, _) => ("off", "It shows a drive instead"),
        (State::Quiet, Some(Silence::Denied)) => ("bad", "The hub's system refuses to open it"),
        (State::Quiet, Some(Silence::Taken)) => ("bad", "Something else on the hub is using it"),
        (State::Quiet, Some(Silence::Broken)) => ("bad", "It doesn't open"),
        _ => ("good", "It opens"),
    };
    let opens = line.0 == "good";
    let board = match (&radio.board, radio.running.as_ref().and_then(|r| r.board.as_ref()), &radio.found) {
        (Some(board), ..) => ("good", board.clone()),
        (None, Some(says), _) => ("look", format!("{says}. The hub has no software for it")),
        (None, None, Some(found)) => {
            ("look", format!("Its chip is {}. Which board that is, nobody knows yet", found.chip.name()))
        }
        (None, None, None) if known => ("look", "Its software didn't say".into()),
        _ => ("off", "Not known yet".into()),
    };
    let software = match (radio.state, signs.silence) {
        (State::Known, _) => ("good", radio.running.as_ref().map_or_else(|| "The hub knows it".into(), named)),
        (State::Asking, _) => ("wait", "The hub is asking what is on it".into()),
        (State::Unasked, _) => ("off", "Not asked yet".into()),
        (State::Busy, _) => ("wait", "The hub is working on it".into()),
        (State::Drive, _) | (_, Some(Silence::Loader)) => ("look", "Its loader waits for new software".into()),
        (_, Some(Silence::Crash)) => ("bad", "It doesn't start".into()),
        (_, Some(Silence::Babble)) => ("look", "Something runs on it".into()),
        (_, Some(Silence::Denied | Silence::Taken | Silence::Broken)) => ("off", "Not asked yet".into()),
        (State::Quiet, _) => ("bad", "It doesn't answer over USB".into()),
    };
    let language = match (radio.state, signs.silence) {
        (State::Known, _) if signs.whole => ("good", "The hub understands it"),
        (State::Known, _) => ("look", "It answered only in part"),
        (State::Quiet, Some(Silence::Babble)) => ("bad", "The hub doesn't understand what it says"),
        _ => ("off", "Not yet"),
    };
    let connection = match radio.link {
        Link::Open => ("good", "Connected to the hub"),
        Link::Opening => ("wait", "Connecting"),
        Link::Busy => ("wait", "It goes on after the hub's work on this radio"),
        Link::Silent => ("bad", "It stopped answering. The hub keeps trying"),
        Link::Off | Link::Gone if known && keeper => ("off", "It passes on what others write"),
        Link::Off | Link::Gone if known => ("off", "The hub doesn't use it for messages yet"),
        Link::Off | Link::Gone => ("off", "Not yet"),
    };
    let hearing = match signs.heard {
        _ if !known || keeper => ("off", if known { "It doesn't tell the hub".into() } else { "Not yet".into() }),
        Some(at) if now.as_second() - at <= LATELY => ("good", format!("It heard another radio {}", ago(at))),
        Some(at) => ("look", format!("It last heard another radio {}", ago(at))),
        None => ("wait", "It hasn't heard another radio yet".into()),
    };
    let sending = match (radio.region, radio.link) {
        _ if !known => ("off", "Not yet"),
        (Some(false), _) if meshtastic(radio) => ("bad", "It has no region, so it stays silent"),
        (Some(false), _) => ("bad", "Its frequency isn't one for your region"),
        _ if signs.sends == Some(false) => ("bad", "Its own switch for sending is off"),
        (Some(true), _) if keeper => ("good", "It works by itself"),
        _ if radio.channels.is_empty() && !keeper => ("bad", "It has no channel to send on"),
        (Some(true), Link::Open) => ("good", "Ready to send"),
        (None, Link::Open) => ("wait", "The hub can't tell whether its region is right here"),
        _ => ("off", "Not yet"),
    };
    let others = match (signs.others, signs.near) {
        _ if !known || keeper => ("off", if known { "It doesn't tell the hub".into() } else { "Not yet".into() }),
        (0, _) => ("wait", "It knows none yet".into()),
        (all, 0) => {
            ("look", format!("It knows {}, and heard none in the last two hours", count(all, "radio", "radios")))
        }
        (all, near) => {
            ("good", format!("It heard {} in the last two hours, and knows {all}", count(near, "radio", "radios")))
        }
    };
    let texts = &signs.texts;
    let went = texts.went.filter(|(at, _)| texts.came.is_none_or(|came| came < *at));
    let last = match (went, texts.came) {
        _ if !known || keeper => ("off", if known { "It keeps none for the hub".into() } else { "Not yet".into() }),
        (Some((at, Sent::Arrived)), _) => ("good", format!("Yours arrived, written {}", ago(at))),
        (Some((at, Sent::Passed)), _) => ("good", format!("Another radio has yours, written {}", ago(at))),
        (Some((_, Sent::Lost(why))), _) => ("look", format!("Yours: {}", lower(why_lost(why)))),
        (Some((at, _)), _) => ("look", format!("Yours went out {}, and nobody has confirmed it", ago(at))),
        (None, Some(at)) => ("good", format!("One came in {}", ago(at))),
        (None, None) if texts.waiting > 0 => {
            ("wait", format!("{} for the radio", count(texts.waiting, "waits", "wait")))
        }
        (None, None) => ("wait", "None yet".into()),
    };
    let plain = |(mood, words): (&'static str, &'static str)| (mood, words.to_string());
    let usb = ("good", "The hub sees it".to_string());
    // A drive has no line, and a line that never opened says nothing.
    let software = if opens || radio.state != State::Quiet { software } else { ("off", "Not asked yet".into()) };
    let all =
        [usb, plain(line), board, software, plain(language), plain(connection), hearing, plain(sending), others, last];
    let mut names = STEPS.into_iter();
    all.map(|(mood, text)| (names.next().unwrap_or(""), mood, text))
}

fn lower(text: &str) -> String {
    let mut letters = text.chars();
    letters.next().map_or_else(String::new, |first| first.to_lowercase().chain(letters).collect())
}

/// The first thing that keeps a radio from doing all of its work. Nothing is
/// the matter while the hub is still busy with it.
pub(super) fn snag(radio: &Seen, now: Timestamp) -> Option<Snag> {
    let signs = &radio.signs;
    match (radio.state, signs.silence) {
        (State::Asking | State::Busy, _) => return None,
        (State::Unasked, _) => return Some(Snag::Stranger),
        (State::Drive, _) => return Some(Snag::Loader { drive: true }),
        (State::Quiet, silence) => {
            return Some(match silence {
                None | Some(Silence::Mute) => Snag::Mute,
                Some(Silence::Babble) => Snag::Babble,
                Some(Silence::Loader) => Snag::Loader { drive: false },
                Some(Silence::Crash) => Snag::Crash,
                Some(Silence::Denied) => Snag::Denied,
                Some(Silence::Taken) => Snag::Taken,
                Some(Silence::Broken) => Snag::Broken,
            });
        }
        (State::Known, _) => {}
    }
    let keeper = keeps(radio);
    // What can't work comes before what may only need some time.
    let bad = [
        (radio.link == Link::Silent, Snag::Stopped),
        (radio.region == Some(false), Snag::NoRegion),
        (signs.sends == Some(false), Snag::SendingOff),
        (radio.channels.is_empty() && !keeper, Snag::NoChannel),
        (!signs.whole, Snag::Partial),
    ];
    if let Some((_, snag)) = bad.into_iter().find(|(is, _)| *is) {
        return Some(snag);
    }
    match radio.link {
        _ if keeper => return None,
        Link::Off | Link::Gone => return Some(Snag::Unused),
        Link::Opening | Link::Busy | Link::Silent => return None,
        Link::Open => {}
    }
    let (texts, now) = (&signs.texts, now.as_second());
    let newest = texts.went.filter(|(at, _)| texts.came.is_none_or(|came| came < *at));
    match newest {
        Some((_, Sent::Lost(why))) => return Some(Snag::Lost(why)),
        Some((at, Sent::Sent | Sent::Unheard)) if now - at > PATIENCE => return Some(Snag::Unconfirmed),
        _ => {}
    }
    if signs.near == 0 && signs.heard.is_none_or(|at| now - at > LATELY) {
        return Some(Snag::Nobody);
    }
    (texts.came.is_none() && texts.went.is_none() && texts.waiting == 0).then_some(Snag::First)
}

impl Snag {
    /// The number of its step, from 1 on.
    pub(super) fn step(self) -> usize {
        match self {
            Snag::Stranger | Snag::Denied | Snag::Taken | Snag::Broken => 2,
            Snag::Loader { .. } | Snag::Mute | Snag::Crash => 4,
            Snag::Babble | Snag::Partial => 5,
            Snag::Unused | Snag::Stopped => 6,
            Snag::NoRegion | Snag::SendingOff | Snag::NoChannel => 8,
            Snag::Nobody => 9,
            Snag::First | Snag::Unconfirmed | Snag::Lost(_) => 10,
        }
    }

    /// For the problem report.
    pub(super) fn code(self) -> &'static str {
        match self {
            Snag::Stranger => "stranger",
            Snag::Denied => "denied",
            Snag::Taken => "taken",
            Snag::Broken => "broken",
            Snag::Loader { .. } => "loader",
            Snag::Mute => "mute",
            Snag::Crash => "crash",
            Snag::Babble => "babble",
            Snag::Partial => "partial",
            Snag::Unused => "unused",
            Snag::Stopped => "stopped",
            Snag::NoRegion => "no-region",
            Snag::SendingOff => "sending-off",
            Snag::NoChannel => "no-channel",
            Snag::Nobody => "nobody",
            Snag::First => "first-text",
            Snag::Unconfirmed => "unconfirmed",
            Snag::Lost(_) => "lost",
        }
    }

    /// Whether something is wrong, or only next.
    pub(super) fn is_next(self) -> bool {
        matches!(self, Snag::Stranger | Snag::Unused | Snag::First)
    }

    /// In a few words, for a button or a title.
    pub(super) fn title(self) -> &'static str {
        match self {
            Snag::Stranger => "Is this a radio?",
            Snag::Denied => "The hub isn't allowed to talk to it",
            Snag::Taken => "Something else is using it",
            Snag::Broken => "Its data line doesn't open",
            Snag::Loader { .. } => "It waits for software",
            Snag::Mute => "It doesn't answer",
            Snag::Crash => "Its software doesn't start",
            Snag::Babble => "The hub doesn't understand it",
            Snag::Partial => "It answers only in part",
            Snag::Unused => "It isn't used for messages yet",
            Snag::Stopped => "It stopped answering",
            Snag::NoRegion => "It has no region, so it can't send",
            Snag::SendingOff => "Its sending is switched off",
            Snag::NoChannel => "It has no channel",
            Snag::Nobody => "It hears no other radio",
            Snag::First => "Everything is ready for a first text",
            Snag::Unconfirmed => "Nobody has confirmed the last text",
            Snag::Lost(_) => "The last text didn't get through",
        }
    }

    /// What the hub has seen. All of this is certain.
    pub(super) fn knows(self, radio: &Seen, now: Timestamp) -> String {
        let signs = &radio.signs;
        match self {
            Snag::Stranger => format!("It calls itself “{}” on USB. The hub hasn't asked it anything yet, because other devices use the same kinds of chips.", radio.usb),
            Snag::Denied => "The radio is plugged in, and the hub's own system refused to open its data line.".into(),
            Snag::Taken => "The radio is plugged in, and another program on the hub is using its data line.".into(),
            Snag::Broken => "The radio is plugged in, and its data line didn't open.".into(),
            Snag::Loader { drive: true } => "It shows the drive of its loader. That is the small program in a radio that takes new software.".into(),
            Snag::Loader { drive: false } => "It says over USB that it waits for new software. Its loader is open, and nothing else runs.".into(),
            Snag::Mute => "Its data line opens, and nothing came back. The hub asked in the language of Meshtastic and in both languages of MeshCore.".into(),
            Snag::Crash => "What it says over USB shows that it starts over and over, or that it finds no software to start.".into(),
            Snag::Babble => "It says something over USB, in none of the languages that the hub knows.".into(),
            Snag::Partial => "It said who it is, but it didn't answer everything that the hub has to know.".into(),
            Snag::Unused => "The hub knows this radio. It leaves it alone until you say that it should use it for messages.".into(),
            Snag::Stopped => match signs.answered {
                Some(at) => format!("The hub was connected to it. It last answered {}, and the hub keeps trying.", ago(at, now)),
                None => "The hub was connected to it, and it stopped answering. The hub keeps trying.".into(),
            },
            Snag::NoRegion if meshtastic(radio) => "It has no region set. Meshtastic sends nothing until it has one.".into(),
            Snag::NoRegion => "Its frequency isn't one for your region, so nobody here hears it.".into(),
            Snag::SendingOff => "It has a switch of its own for sending, and that is off. It hears others, and nobody hears it.".into(),
            Snag::NoChannel => "None of its channels is in use. Without one it can't write to everybody, and it doesn't understand what others write to all.".into(),
            Snag::Nobody => match signs.heard {
                Some(at) => format!("The radio works. It last heard another one {}.", ago(at, now)),
                None => "The radio works. It hasn't heard another one yet.".into(),
            },
            Snag::First => "The radio is connected and has heard others. No text has gone through it yet.".into(),
            Snag::Unconfirmed => match signs.texts.went {
                Some((at, _)) => format!("Your last text went out {}, and no other radio has said that it has it.", ago(at, now)),
                None => "Your last text went out, and no other radio has said that it has it.".into(),
            },
            Snag::Lost(why) => format!("This became of your last text: {}.", lower(why_lost(why))),
        }
    }

    /// What may be behind it, the likely things first. The hub can't tell which.
    pub(super) fn maybe(self) -> &'static [&'static str] {
        match self {
            Snag::Stranger | Snag::Unused | Snag::First => &[],
            Snag::Denied => &["A fault in the hub itself. The radio and its cable are hardly to blame."],
            Snag::Taken => {
                &["Somebody works on the hub from a computer.", "A program from before hasn't let go of the radio yet."]
            }
            Snag::Broken => &[
                "A plug is loose, or the cable is damaged.",
                "The radio was just starting again.",
                "The hub's USB sockets don't have enough power for everything in them.",
            ],
            Snag::Loader { .. } => &[
                "Its BOOT button was held while it got power.",
                "A change of its software was cut off.",
                "It never had any software.",
            ],
            Snag::Mute => &[
                "Its software only talks to phones, over Bluetooth. MeshCore has a version like that.",
                "It sleeps, or it is switched off. The chip for its USB socket has power all the same.",
                "Its software doesn't start.",
                "It isn't a LoRa radio.",
            ],
            Snag::Crash => &[
                "A change of its software was cut off.",
                "The software on it is for another board.",
                "It doesn't get enough power.",
            ],
            Snag::Babble => &[
                "It has software for something else, such as a tracker or a weather station.",
                "Its software only talks to phones, and what comes over USB is for its makers.",
                "Its software is much older or newer than what this hub knows.",
            ],
            Snag::Partial => {
                &["It was still starting.", "Its software is much older or newer than what this hub knows."]
            }
            Snag::Stopped => &["It is starting again.", "Its plug is loose.", "Its software got stuck."],
            Snag::NoRegion => &["It has fresh software, or somebody cleared its settings."],
            Snag::SendingOff => &["Somebody switched it off to change the antenna."],
            Snag::NoChannel => &["Somebody removed it, or cleared the settings."],
            Snag::Nobody => &[
                "Nobody with such a radio is in reach right now.",
                "The others use another network, speed or region. Meshtastic and MeshCore never hear each other.",
                "The antenna is loose, or it is made for another frequency.",
                "The radio was just turned on. Radios tell about themselves only now and then.",
            ],
            Snag::Unconfirmed => {
                &["No other radio was in reach.", "It arrived, and the confirmation got lost on the way back."]
            }
            Snag::Lost(why) => match why {
                Lost::NoAnswer => {
                    &["Their radio is off or out of reach.", "It arrived, and the answer got lost on the way back."]
                }
                Lost::NoKey => &["The two radios haven't heard each other yet."],
                Lost::TooFast | Lost::AirFull => &["Many texts went out in a short time, from here or from others."],
                Lost::NoChannel => &["Somebody changed the radio's channels or people with an app."],
                Lost::TooLong => &["Letters such as é and signs such as 🙂 need more room than others."],
                Lost::Refused => &["Its settings don't allow it.", "It was busy with something else."],
                Lost::Away => &["It was unplugged, or it was starting again."],
                Lost::Cut => &["The power went out, or the hub was restarted."],
            },
        }
    }

    /// What to do, one after the other.
    pub(super) fn tries(self) -> &'static [&'static str] {
        const ANTENNA: &str =
            "Unplug the radio, and then make sure that its antenna sits tight. A radio should never run without one.";
        const RESET: &str = "Press the button marked RST once, and wait ten seconds.";
        const AGAIN: &str = "Unplug the radio, wait five seconds, and plug it in again without touching a button.";
        const CABLE: &str = "Take another cable that carries data, straight into the Raspberry Pi.";
        match self {
            Snag::Stranger => &[
                "If it is a radio, let the hub ask it who it is. If it is something else, leave it alone. The hub doesn't touch it.",
            ],
            Snag::Denied => &[
                "Restart the hub on the Hub page.",
                "If that doesn't help, save a problem report for whoever helps you.",
            ],
            Snag::Taken => {
                &["Wait a minute. The hub tries again by itself.", AGAIN, "Restart the hub on the Hub page."]
            }
            Snag::Broken => &["Push both plugs in until they sit tight.", CABLE, "Unplug what the hub doesn't need."],
            Snag::Loader { .. } => &[AGAIN, "If it comes back here, put software on it."],
            Snag::Mute => &[
                RESET,
                "Look for it with a phone over Bluetooth. If the phone finds it, the radio works, and only the hub can't use it.",
                "Put software on it that talks to the hub.",
            ],
            Snag::Crash => &[CABLE, "Put software on it once more. The hub helps to find the right board."],
            Snag::Babble => &[
                "Let the hub ask again. A radio that is just starting says many things.",
                "Put Meshtastic on it, or MeshCore for computers.",
            ],
            Snag::Partial => &[
                "Let the hub ask again in a minute.",
                "If it stays like this, put the software on it that this hub has.",
            ],
            Snag::Unused => &["Press the button. The hub then connects to the radio by itself, also after a restart."],
            Snag::Stopped => &["Wait a minute.", RESET, AGAIN, CABLE],
            Snag::NoRegion => &[ANTENNA, "Give it a name and the region."],
            Snag::SendingOff => &[
                ANTENNA,
                "Switch it on in the Meshtastic app, in the radio's settings under LoRa: “Transmit Enabled”. The hub leaves that switch alone, because it can't see whether there is an antenna.",
            ],
            Snag::NoChannel => {
                &["Add the channel that your family or your neighbors use. The app for the radio can do that."]
            }
            Snag::Nobody => &[
                ANTENNA,
                "Bring it higher, or to a window, and away from metal.",
                "Compare it with a radio nearby. Network, speed and region have to be the same on both.",
                "Leave it on for a few hours.",
            ],
            Snag::First => {
                &["Write to somebody who knows that you are trying it out. This page never sends anything by itself."]
            }
            Snag::Unconfirmed => &[
                "Write to one person. Their radio confirms a text, and a channel can't tell who has it.",
                "Bring the radio higher, or to a window, and away from metal.",
                ANTENNA,
            ],
            Snag::Lost(why) => match why {
                Lost::NoAnswer => &[
                    "Send it again later. It stays in the conversation.",
                    "Ask them to turn on their radio, if you can reach them another way.",
                    "Bring your radio higher, or to a window, and away from metal.",
                ],
                Lost::NoKey => &[
                    "Wait until the two radios have heard each other. On the page about people, your radio can say hello.",
                ],
                Lost::TooFast | Lost::AirFull => &["Wait a while. Everybody in reach shares the same air."],
                Lost::NoChannel => &["Look at the radio's channels and people, and add what is missing."],
                Lost::TooLong => &["Write it shorter, or in two texts."],
                Lost::Refused | Lost::Away | Lost::Cut => &["Send it again. It stays in the conversation."],
            },
        }
    }

    /// Where that gets done.
    pub(super) fn acts(self, radio: &Seen) -> Vec<Act> {
        const SOFTWARE: Act = Act::Page("/radios/at/{at}/software", "Choose software");
        const MESSAGES: Act = Act::Page("/messages", "Open Messages");
        const HUB: Act = Act::Page("/hub", "Open the Hub page");
        const REPORT: Act = Act::Page("/hub/report", "Save a problem report");
        const PHONES: Act = Act::Page("/radios/phone", "Apps for phones");
        let again = Act::Greet("Ask it again");
        let acts = match self {
            Snag::Stranger => vec![Act::Greet("It is a radio. Ask it")],
            Snag::Denied => vec![HUB, REPORT],
            Snag::Taken | Snag::Broken => vec![again, HUB],
            Snag::Loader { drive: true } => vec![SOFTWARE],
            Snag::Loader { drive: false } | Snag::Crash | Snag::Babble | Snag::Partial => vec![again, SOFTWARE],
            Snag::Mute => vec![again, PHONES, SOFTWARE],
            Snag::Unused => vec![Act::Use],
            Snag::Stopped => vec![REPORT],
            Snag::NoRegion => vec![Act::Page("/radios/at/{at}#region", "Set its region")],
            Snag::SendingOff | Snag::NoChannel => vec![PHONES],
            Snag::Nobody => vec![Act::Page("/messages/{id}/people", "Who the radio knows")],
            Snag::Lost(Lost::NoKey) => vec![Act::Page("/messages/{id}/people", "Say hello")],
            Snag::Lost(Lost::NoChannel) => vec![Act::Page("/messages/{id}/channels", "Its channels")],
            Snag::First | Snag::Unconfirmed | Snag::Lost(_) => vec![MESSAGES],
        };
        // A radio without a number of its own has no pages for messages.
        acts.into_iter()
            .filter(|a| {
                radio.id.is_some()
                    || !matches!(a, Act::Use | Act::Page("/messages/{id}/people" | "/messages/{id}/channels", _))
            })
            .collect()
    }
}

/// What both ends have to have in common, for comparing two radios.
pub(super) fn compare(radio: &Seen) -> Option<String> {
    let Running { firmware, .. } = radio.running.as_ref()?;
    let speed = radio.signs.speed.as_ref().map(|s| format!(", {s}")).unwrap_or_default();
    Some(format!("This radio uses {}{speed}.", firmware.name()))
}

#[cfg(test)]
mod tests {
    use super::super::radios::standing;
    use super::*;
    use liferaft_core::chat::{Channel, Traffic};
    use liferaft_core::radios::Signs;

    const NOW: i64 = 1_798_000_000;

    fn now() -> Timestamp {
        Timestamp::from_second(NOW).unwrap()
    }

    /// A Heltec that works, and somebody near it who answers.
    fn good() -> Seen {
        let channel = Channel { index: 0, chat: "k1".into(), name: "Public".into(), open: true };
        let board = Some("Heltec V3".to_string());
        let (firmware, version) = (Firmware::Meshtastic, "2.7.26.54e0d8d".to_string());
        Seen {
            at: "1-1.1".into(),
            usb: "CP2102 USB to UART Bridge Controller".into(),
            state: State::Known,
            name: Some("Robin".into()),
            running: Some(Running { firmware, version, env: None, role: Some(Role::Node), board: board.clone() }),
            found: None,
            way: None,
            board,
            channels: vec![channel],
            region: Some(true),
            id: Some("m43001234".into()),
            link: Link::Open,
            room: 200,
            signs: Signs {
                answered: Some(NOW - 5),
                whole: true,
                sends: Some(true),
                speed: Some("LongFast".into()),
                others: 3,
                near: 2,
                heard: Some(NOW - 600),
                texts: Traffic {
                    came: None,
                    went: Some((NOW - 300, Sent::Arrived)),
                    arrived: Some(NOW - 300),
                    waiting: 0,
                },
                ..Signs::default()
            },
        }
    }

    fn with(change: impl FnOnce(&mut Seen)) -> Seen {
        let mut radio = good();
        change(&mut radio);
        radio
    }

    /// Without anything that only a radio with a name can have.
    fn unknown(state: State, silence: Option<Silence>) -> Seen {
        with(|r| {
            (r.state, r.link, r.id, r.running, r.board) = (state, Link::Off, None, None, None);
            (r.name, r.region, r.channels, r.signs) = (None, None, vec![], Signs { silence, ..Signs::default() });
        })
    }

    #[test]
    fn a_radio_that_works_has_ten_good_steps() {
        let radio = good();
        let all = steps(&radio, now());
        assert_eq!(all.each_ref().map(|s| s.0), STEPS);
        assert!(all.iter().all(|s| s.1 == "good"), "{all:?}");
        assert_eq!(snag(&radio, now()), None);
        assert_eq!(all[9].2, "Yours arrived, written 5 minutes ago");
    }

    #[test]
    fn every_snag_is_found_at_its_step() {
        let quiet = |silence| unknown(State::Quiet, Some(silence));
        let sent = |state| with(|r| r.signs.texts = Traffic { went: Some((NOW - 300, state)), ..Traffic::default() });
        let cases = [
            (Snag::Stranger, unknown(State::Unasked, None)),
            (Snag::Denied, quiet(Silence::Denied)),
            (Snag::Taken, quiet(Silence::Taken)),
            (Snag::Broken, quiet(Silence::Broken)),
            (Snag::Loader { drive: true }, unknown(State::Drive, None)),
            (Snag::Loader { drive: false }, quiet(Silence::Loader)),
            (Snag::Mute, quiet(Silence::Mute)),
            (Snag::Mute, unknown(State::Quiet, None)),
            (Snag::Crash, quiet(Silence::Crash)),
            (Snag::Babble, quiet(Silence::Babble)),
            (Snag::Partial, with(|r| r.signs.whole = false)),
            (Snag::Unused, with(|r| r.link = Link::Off)),
            (Snag::Stopped, with(|r| r.link = Link::Silent)),
            (Snag::NoRegion, with(|r| r.region = Some(false))),
            // The region is missing, whether or not the hub uses the radio.
            (Snag::NoRegion, with(|r| (r.region, r.link) = (Some(false), Link::Off))),
            (Snag::SendingOff, with(|r| r.signs.sends = Some(false))),
            (Snag::NoChannel, with(|r| r.channels.clear())),
            (Snag::Nobody, with(|r| (r.signs.near, r.signs.heard) = (0, Some(NOW - 3 * 3600)))),
            (Snag::Nobody, with(|r| (r.signs.others, r.signs.near, r.signs.heard) = (0, 0, None))),
            (Snag::First, with(|r| r.signs.texts = Traffic::default())),
            (Snag::Unconfirmed, sent(Sent::Unheard)),
            (Snag::Unconfirmed, sent(Sent::Sent)),
            (Snag::Lost(Lost::NoAnswer), sent(Sent::Lost(Lost::NoAnswer))),
        ];
        let mut codes = std::collections::BTreeSet::new();
        for (wanted, radio) in &cases {
            assert_eq!(snag(radio, now()), Some(*wanted), "{radio:?}");
            let all = steps(radio, now());
            assert_ne!(all[wanted.step() - 1].1, "good", "{wanted:?}: {all:?}");
            // Whatever comes before it is all right, or can't be told.
            let before = &all[..wanted.step() - 1];
            assert!(before.iter().all(|s| s.1 != "bad"), "{wanted:?}: {all:?}");
            codes.insert(wanted.code());
        }
        assert_eq!(codes.len(), 18, "one case for each at least");
        // A text needs some time, and an answer says more than any confirmation.
        let fresh = with(|r| r.signs.texts = Traffic { went: Some((NOW - 30, Sent::Sent)), ..Traffic::default() });
        assert_eq!(snag(&fresh, now()), None);
        let lost = Some((NOW - 300, Sent::Lost(Lost::NoAnswer)));
        let answered = with(|r| r.signs.texts = Traffic { went: lost, came: Some(NOW - 60), ..Traffic::default() });
        assert_eq!(snag(&answered, now()), None);
    }

    /// A repeater stands on a roof and does its work without the hub.
    #[test]
    fn nothing_is_the_matter_with_a_repeater() {
        let radio = with(|r| {
            r.running.as_mut().unwrap().role = Some(Role::Repeater);
            (r.link, r.id, r.channels) = (Link::Off, None, vec![]);
            (r.signs.near, r.signs.others, r.signs.heard, r.signs.texts) = (0, 0, None, Traffic::default());
        });
        assert_eq!(snag(&radio, now()), None);
        let all = steps(&radio, now());
        assert!(all.iter().all(|s| matches!(s.1, "good" | "off")), "{all:?}");
        assert_eq!(all[7].2, "It works by itself");
        let silent = Seen { region: Some(false), ..radio };
        assert_eq!(snag(&silent, now()), Some(Snag::NoRegion));
    }

    #[test]
    fn a_guess_is_never_told_as_a_fact() {
        let all = [
            Snag::Stranger,
            Snag::Denied,
            Snag::Taken,
            Snag::Broken,
            Snag::Loader { drive: true },
            Snag::Loader { drive: false },
            Snag::Mute,
            Snag::Crash,
            Snag::Babble,
            Snag::Partial,
            Snag::Unused,
            Snag::Stopped,
            Snag::NoRegion,
            Snag::SendingOff,
            Snag::NoChannel,
            Snag::Nobody,
            Snag::First,
            Snag::Unconfirmed,
        ];
        let radio = good();
        for snag in all.into_iter().chain(Lost::ALL.map(Snag::Lost)) {
            let knows = snag.knows(&radio, now());
            assert!(knows.ends_with('.') && !knows.contains(".."), "{knows}");
            // What the hub says as a fact has none of the causes in it.
            for word in ["antenna", "cable", "probably", "maybe", "might"] {
                assert!(!knows.contains(word), "{snag:?} is sure of too much: {knows}");
            }
            assert!(!snag.tries().is_empty(), "{snag:?}");
            for text in snag.maybe().iter().chain(snag.tries()) {
                assert!(text.ends_with(['.', '”']), "{text}");
            }
            assert!(!snag.acts(&radio).is_empty(), "{snag:?}");
            assert!(!snag.title().ends_with('.') && (1..=10).contains(&snag.step()));
            // Something that only comes next has nothing to suspect.
            assert_eq!(snag.maybe().is_empty(), snag.is_next(), "{snag:?}");
        }
        // Without a number of its own a radio has no conversations.
        let nameless = with(|r| r.id = None);
        assert!(Snag::Nobody.acts(&nameless).is_empty() && Snag::Unused.acts(&nameless).is_empty());
    }

    /// Whatever state a radio is in, nobody is told more than is true.
    #[test]
    fn only_a_connected_radio_with_a_region_is_ready() {
        let states = [State::Unasked, State::Asking, State::Known, State::Quiet, State::Drive, State::Busy];
        let links = [Link::Off, Link::Open, Link::Opening, Link::Silent, Link::Busy, Link::Gone];
        let regions = [None, Some(false), Some(true)];
        let mut ready = 0;
        for (state, link) in states.into_iter().flat_map(|s| links.map(|l| (s, l))) {
            for (region, sends) in regions.into_iter().flat_map(|r| regions.map(|s| (r, s))) {
                for (channels, whole) in [(false, false), (false, true), (true, false), (true, true)] {
                    let radio = with(|r| {
                        (r.state, r.link, r.region) = (state, link, region);
                        (r.signs.sends, r.signs.whole) = (sends, whole);
                        if state != State::Known {
                            r.running = None;
                        }
                        if !channels {
                            r.channels.clear();
                        }
                    });
                    let (all, (mood, word)) = (steps(&radio, now()), standing(&radio));
                    let connected = link == Link::Open;
                    assert_eq!(all[5].1 == "good", connected, "{all:?}");
                    assert!(connected || !all.iter().any(|s| s.2.starts_with("Connected")), "{all:?}");
                    assert!(connected || !word.starts_with("Connected"), "{word}");
                    let known = state == State::Known;
                    assert!(!known || region != Some(false) || all[7].1 == "bad", "{all:?}");
                    assert!(mood != "good" || all[7].1 == "good", "{word}: {all:?}");
                    // Nobody reads that all is well while the page has a problem for them.
                    let snag = snag(&radio, now());
                    assert!(mood != "good" || matches!(snag, None | Some(Snag::Partial)), "{word}: {snag:?}");
                    if word == "Ready to send" {
                        let may = known && connected && region == Some(true) && sends != Some(false) && channels;
                        assert!(may && all[7] == ("Sending", "good", "Ready to send".into()), "{all:?}");
                        ready += 1;
                    }
                }
            }
        }
        // Its switch may be on or unknown, and it may have told all or not.
        assert_eq!(ready, 4);
    }
}
