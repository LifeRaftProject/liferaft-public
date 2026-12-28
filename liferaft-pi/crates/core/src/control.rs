//! The part of Life Raft that touches the device: networks, clock and power.
//!
//! It is small, starts first and keeps running when a website fails. The
//! dashboard and the screen can only ask for the things listed in [`Ask`], and
//! every request is checked here again, so a fault in a web page can't turn
//! into a command of its own.

use crate::access::Proof;
use crate::bulletin::Clock;
use crate::health::{self, Health, LITTLE_ROOM, Saver, Supply};
use crate::keep::{self, Found};
use crate::label;
use crate::logbook::{self, Began, Logbook};
use crate::mode::{Choice, Mode, Modes};
use crate::net::{self, Event, Fault, Network, OpenError, Pretend, Psk, Security, System, Zone};
use crate::rescue;
use crate::shelf::Selection;
use crate::spare;
use crate::update::{Layers, Refused};
use ed25519_dalek::VerifyingKey;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Text that must never end up in a log.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(pub String);

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(hidden)")
    }
}

/// How guest Wi-Fi should be opened.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Opening {
    /// `None` lets anyone nearby join.
    pub password: Option<Secret>,
    /// The owner said yes to a network without a password.
    pub confirmed: bool,
    /// `None` leaves it on until somebody turns it off.
    pub minutes: Option<u32>,
    /// Open it again by itself after a power cut. Only if the owner asks for
    /// it, because then nobody has looked first.
    pub again: bool,
    /// Whoever asks is connected to the private Wi-Fi. If that has to go off,
    /// wait until they have the answer.
    #[serde(default)]
    pub wait: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Power {
    Restart,
    Off,
}

/// Everything that can be asked for.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "kebab-case")]
pub enum Ask {
    Status,
    /// As much of it as Life Raft Command may know (see [`crate::link`]).
    Brief,
    OpenGuests(Opening),
    CloseGuests,
    PrivateWifi {
        key: Psk,
        /// Answer first, because whoever asks is connected to it.
        #[serde(default)]
        wait: bool,
    },
    Welcome {
        on: bool,
    },
    SetClock {
        seconds: i64,
    },
    SavePower {
        saver: Saver,
    },
    Power {
        to: Power,
    },
    /// A one-time password for the dashboard. Only for whoever is let in by
    /// the maintenance door and may do everything there.
    NewCode,
    /// Whether this is that password, or the one from the owner's computer,
    /// which came on a USB drive (see [`rescue`]). Each counts once.
    UseCode {
        code: Secret,
    },
    /// What the hub is for from now on.
    SetMode {
        mode: Mode,
    },
    /// Something that the owner has changed about a mode.
    TuneMode {
        mode: Mode,
        choice: Choice,
    },
    /// Something for the logbook.
    Happened {
        what: Happened,
    },
    /// Takes the update file that the dashboard has put in its folder.
    TakeUpdate,
    /// Starts without any update from the next start on.
    GoBack,
    /// The owner has read that an update failed.
    FailureSeen,
    /// Lets the holder of this public key in over the network cable. `None`
    /// closes the door.
    Maintenance {
        key: Option<String>,
    },
    /// This part's half of a backup.
    Keepsake,
    /// Puts back what a [`Keepsake`] holds, from the next start on.
    TakeBack {
        kept: Keepsake,
    },
    /// Which cards could become a spare, and how far one is.
    Spares,
    /// Makes one, or brings one up to date. What the owner typed is only
    /// needed when something gets erased.
    MakeSpare {
        order: spare::Order,
        typed: String,
    },
    StopSpare,
    /// What has happened to the hub.
    Logbook,
    /// What a problem report says about the device, without anything secret.
    Facts,
}

/// What the dashboard can have written down in the logbook. The words for it
/// are here, so nothing else gets in there.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Happened {
    NewPassword,
    NewCodes,
    /// Somebody has used a recovery code, and so many are left.
    CodeUsed(usize),
    /// Too many wrong passwords in a row.
    Guessing,
}

impl Happened {
    /// Whether it needs a closer look, and the words.
    fn words(self) -> (bool, String) {
        let (bad, text) = match self {
            Happened::NewPassword => (false, "The dashboard got a new password."),
            Happened::NewCodes => (false, "New recovery codes were made. The old ones no longer work."),
            Happened::CodeUsed(left) => {
                return (false, format!("Somebody signed in with a recovery code. Codes left: {left}."));
            }
            Happened::Guessing => (true, "Somebody tried too many wrong passwords for the dashboard."),
        };
        (bad, text.into())
    }
}

/// Where a new password from the owner's computer stands (see [`rescue`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Rescue {
    #[default]
    None,
    /// The one-time password works now.
    Ready,
    /// There is a file, but another computer made it, or it was used before.
    Refused,
}

/// What a backup keeps of this part.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Keepsake {
    pub private_wifi: Option<Psk>,
    pub welcome: bool,
    pub saver: Saver,
    #[serde(default)]
    pub modes: Modes,
}

/// Who is asking. Each part of Life Raft runs as a user of its own, and the
/// device part can see which one it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Caller {
    /// The device part itself, and everything in the preview.
    Device,
    Dashboard,
    Screen,
    Radio,
    /// The part that checks in with Life Raft Command.
    Link,
}

impl Caller {
    /// A part that was taken over by a stranger still can't ask for more than
    /// it needs for its own work.
    pub fn may(self, ask: &Ask) -> bool {
        match self {
            Caller::Device => true,
            // It has a way of its own for a new password, with more questions.
            Caller::Dashboard => !matches!(ask, Ask::NewCode),
            // Anybody can stand in front of it.
            Caller::Screen => {
                matches!(ask, Ask::Status | Ask::OpenGuests(_) | Ask::CloseGuests | Ask::Power { .. })
            }
            Caller::Radio => matches!(ask, Ask::Status),
            Caller::Link => matches!(ask, Ask::Brief | Ask::Power { to: Power::Restart }),
        }
    }
}

/// Why something wasn't done.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum No {
    Confirm,
    Minutes,
    /// One radio, so guest Wi-Fi needs a time when it ends.
    End,
    Radio,
    /// Guest Wi-Fi didn't start. The private one is back.
    Failed,
    /// Neither is on yet.
    Both,
    GuestKey,
    /// The private Wi-Fi password could not be changed.
    WifiFailed,
    Clock,
    Save,
    Power,
    Code,
    /// This device can't take updates, such as the preview.
    NoUpdates,
    /// The battery could run empty in the middle of it.
    Battery,
    /// That isn't a public key.
    Key,
    Maintenance,
    /// The maintenance door stays closed away from home.
    Traveling,
    /// The card for a spare is gone or isn't the same any more.
    Drive,
    /// The word that has to be typed before a card is erased.
    Typed,
    /// It has less room than this hub needs.
    TooSmall,
    /// A spare card is being made already.
    Busy,
    Spare,
    /// Another part has to ask for this.
    NotYours,
    /// The device part didn't answer.
    Silent,
    #[serde(untagged)]
    Update(Refused),
}

impl No {
    /// Every one of them. Each needs words on the dashboard.
    pub const ALL: [No; 30] = [
        No::Confirm,
        No::Minutes,
        No::End,
        No::Radio,
        No::Failed,
        No::Both,
        No::GuestKey,
        No::WifiFailed,
        No::Clock,
        No::Save,
        No::Power,
        No::Code,
        No::NoUpdates,
        No::Battery,
        No::Key,
        No::Maintenance,
        No::Traveling,
        No::Drive,
        No::Typed,
        No::TooSmall,
        No::Busy,
        No::Spare,
        No::NotYours,
        No::Silent,
        No::Update(Refused::NotAnUpdate),
        No::Update(Refused::Signature),
        No::Update(Refused::Damaged),
        No::Update(Refused::OtherBase),
        No::Update(Refused::Same),
        No::Update(Refused::Save),
    ];

    /// A short word for web addresses.
    pub fn code(self) -> String {
        serde_json::to_value(self).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "answer", rename_all = "kebab-case")]
pub enum Answer {
    Done,
    /// Will be done in a few seconds, when this answer has arrived.
    Soon,
    No {
        why: No,
    },
    Status(Box<Status>),
    Brief(Brief),
    Keepsake(Keepsake),
    Spares(spare::View),
    Logbook {
        entries: Vec<logbook::Entry>,
    },
    Facts {
        text: String,
    },
    Code {
        code: Secret,
    },
}

/// How the hub is, without a name, a password or an address.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Brief {
    pub version: String,
    pub clock: Clock,
    pub health: Health,
    /// The update that was taken back because it didn't work.
    pub failed: Option<String>,
}

/// What the device is doing right now.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Status {
    pub version: String,
    pub network: net::Status,
    /// Kept in memory only, unless the owner chose to reopen by itself.
    pub guest_password: Option<Secret>,
    pub again: bool,
    pub welcome: bool,
    pub clock: Clock,
    pub health: Health,
    pub saver: Saver,
    pub saving: bool,
    pub updates: Option<Updates>,
    /// Somebody with the right key can come in over the network cable.
    pub maintenance: bool,
    /// Where to knock, such as "owner@192.168.1.23", while it is open.
    #[serde(default)]
    pub doorstep: Vec<String>,
    /// Things the owner should know, in full sentences.
    pub notes: Vec<String>,
    /// Seconds since this part started.
    pub up: u64,
    /// How the hub came to be on.
    #[serde(default)]
    pub start: Began,
    /// Whether a new password has come from the owner's computer.
    #[serde(default)]
    pub rescue: Rescue,
    #[serde(default)]
    pub modes: Modes,
    /// The mode that may fit better right now.
    #[serde(default)]
    pub hint: Option<Mode>,
}

/// Where updates stand.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Updates {
    /// The update that runs now, or `None` for the system on the card.
    pub running: Option<String>,
    /// It runs, but it has to prove itself first.
    pub on_trial: bool,
    /// Starts with the next restart.
    pub waiting: Option<String>,
    /// What is new in the one that waits. Each line is one point.
    #[serde(default)]
    pub news: Option<String>,
    /// Was taken back because it didn't work.
    pub failed: Option<String>,
    /// Works, but this start left it out after several bad starts in a row.
    pub asleep: Option<String>,
}

/// What keeps the time on this device.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Timekeeper {
    /// The time of a clock chip with a battery, if the chip trusts itself.
    pub chip: Option<i64>,
    /// The time came from the internet since the last start.
    pub internet: bool,
}

/// The device itself, beyond its networks.
pub trait Device: System {
    /// Looking closely takes more work: it also finds a part that hangs.
    fn health(&mut self, closely: bool) -> Health;
    /// Seconds since 1970 by the device's own clock.
    fn time(&mut self) -> i64;
    fn timekeeper(&mut self) -> Timekeeper;
    fn set_time(&mut self, seconds: i64) -> Result<(), Fault>;
    /// Writes the time into the clock chip, if there is one.
    fn keep_time(&mut self);
    fn save_power(&mut self, on: bool) -> Result<(), Fault>;
    fn power(&mut self, to: Power) -> Result<(), Fault>;
    /// Lets these keys in over the network cable, or nobody.
    fn maintenance(&mut self, keys: &[String]) -> Result<(), Fault>;
    /// The name and the addresses for that.
    fn doorstep(&mut self) -> Vec<String>;
    /// Which cards could become a spare, and how far one is.
    fn spares(&mut self) -> spare::View;
    /// Begins with one. It takes minutes, so another program does it.
    fn make_spare(&mut self, drive: &spare::Drive) -> Result<(), Fault>;
    fn stop_spare(&mut self) -> Result<(), Fault>;
    /// The parts of the hub, and how often each was started again.
    fn falls(&mut self) -> Vec<(String, u32)>;
    /// What a part said before it stopped.
    fn last_words(&mut self, part: &str) -> String;
    /// Whatever helps to find out why something doesn't work.
    fn facts(&mut self) -> String;
    /// What the text file on the card says, if this card has one.
    fn label(&mut self) -> Option<label::State>;
    /// Writes into it. `sure` is whether somebody has checked the clock.
    fn write_label(&mut self, state: label::State, words: &str, sure: bool) -> Result<(), Fault>;
    /// A small file at the top of the USB drive that the system opens by
    /// itself, as long as such a drive is plugged in.
    fn stick(&mut self, name: &str) -> Option<Vec<u8>>;
}

/// What a new card brings along for its very first start. The boot part of the
/// card keeps it, so a hub that has lost its data can be reached again too.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct FirstStart {
    pub device: FirstDevice,
    pub owner: FirstOwner,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct FirstDevice {
    pub private_wifi: Option<Psk>,
    pub maintenance: Vec<String>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct FirstOwner {
    pub owner: Option<Proof>,
    /// What was shared before, if anything.
    pub selection: Option<Selection>,
}

/// Reads one half of a [`FirstStart`]. A card without one is fine.
pub fn first_start<T: serde::de::DeserializeOwned + Default>(path: &Path) -> T {
    let text = std::fs::read(path).unwrap_or_default();
    serde_json::from_slice(&text).unwrap_or_default()
}

/// Everything the device part starts with.
#[derive(Default)]
pub struct Setup {
    /// Where it keeps its settings.
    pub folder: PathBuf,
    pub first: FirstDevice,
    pub layers: Option<Layers>,
    /// Who may sign updates.
    pub signer: Option<VerifyingKey>,
    /// The computer that made the card can't set a new password. So it is on
    /// a hub that belongs to somebody else.
    pub no_helper: bool,
    /// Where the dashboard puts an update file.
    pub incoming: PathBuf,
    /// How this start of the hub came about.
    pub start: Option<logbook::Start>,
}

impl Setup {
    pub fn without_updates(folder: &Path) -> Setup {
        Setup { folder: folder.into(), incoming: folder.join("incoming"), ..Setup::default() }
    }
}

impl<T: Device + ?Sized> Device for Box<T> {
    fn health(&mut self, closely: bool) -> Health {
        (**self).health(closely)
    }
    fn time(&mut self) -> i64 {
        (**self).time()
    }
    fn timekeeper(&mut self) -> Timekeeper {
        (**self).timekeeper()
    }
    fn set_time(&mut self, seconds: i64) -> Result<(), Fault> {
        (**self).set_time(seconds)
    }
    fn keep_time(&mut self) {
        (**self).keep_time();
    }
    fn save_power(&mut self, on: bool) -> Result<(), Fault> {
        (**self).save_power(on)
    }
    fn power(&mut self, to: Power) -> Result<(), Fault> {
        (**self).power(to)
    }
    fn maintenance(&mut self, keys: &[String]) -> Result<(), Fault> {
        (**self).maintenance(keys)
    }
    fn doorstep(&mut self) -> Vec<String> {
        (**self).doorstep()
    }
    fn spares(&mut self) -> spare::View {
        (**self).spares()
    }
    fn make_spare(&mut self, drive: &spare::Drive) -> Result<(), Fault> {
        (**self).make_spare(drive)
    }
    fn stop_spare(&mut self) -> Result<(), Fault> {
        (**self).stop_spare()
    }
    fn falls(&mut self) -> Vec<(String, u32)> {
        (**self).falls()
    }
    fn last_words(&mut self, part: &str) -> String {
        (**self).last_words(part)
    }
    fn facts(&mut self) -> String {
        (**self).facts()
    }
    fn label(&mut self) -> Option<label::State> {
        (**self).label()
    }
    fn write_label(&mut self, state: label::State, words: &str, sure: bool) -> Result<(), Fault> {
        (**self).write_label(state, words, sure)
    }
    fn stick(&mut self, name: &str) -> Option<Vec<u8>> {
        (**self).stick(name)
    }
}

/// Kept between starts, for this part's eyes only.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
struct Kept {
    private_wifi: Option<Psk>,
    welcome: bool,
    /// Guest Wi-Fi to open again after a power cut.
    again: Option<Opening>,
    saver: Saver,
    /// The latest time this device has known. The clock never goes back
    /// behind it, even without a clock chip.
    seen: i64,
    /// Public keys that may come in over the network cable. Usually none.
    maintenance: Vec<String>,
    /// New passwords from the owner's computer that were used already.
    rescued: Vec<String>,
    modes: Modes,
}

impl Default for Kept {
    fn default() -> Kept {
        Kept {
            private_wifi: None,
            welcome: true,
            again: None,
            saver: Saver::Auto,
            seen: 0,
            maintenance: vec![],
            rescued: vec![],
            modes: Modes::default(),
        }
    }
}

impl Kept {
    /// The keys that may come in right now.
    fn let_in(&self) -> &[String] {
        if self.modes.now.shuts_the_door() { &[] } else { &self.maintenance }
    }
}

/// December 1, 2026. A phone that claims an earlier time is wrong.
const EARLIEST: i64 = 1_796_083_200;
/// January 1, 2100.
const LATEST: i64 = 4_102_444_800;
/// Seconds between looks at the temperature, the battery and the clock.
const LOOK_EVERY: u64 = 20;
/// The same for parts that aren't there yet while the hub starts.
const LOOK_SOON: u64 = 3;
const LOOK_CLOSELY_EVERY: u64 = 300;
const HOUR: i64 = 3600;
/// Seconds that everything has to run before a start counts as a good one.
const SETTLED: u64 = 120;
/// An update that isn't well after so many seconds is started again.
const GIVE_UP: u64 = 600;
/// Seconds that something has to be wrong before the text file on the card
/// says so, and how often that gets the newest facts if it stays wrong.
const WRONG: u64 = 180;
const STILL_WRONG: u64 = 1800;
/// Files with a new password that are remembered, so that each counts once.
const MOST_RESCUED: usize = 50;
/// Seconds after the start. Until somebody has joined the private Wi-Fi for
/// the first time, the text file gets what the hub has seen by then.
const NOBODY_YET: [u64; 4] = [60, 300, 900, 3600];

/// Runs the device and answers questions. Times called `now` are seconds on a
/// clock that only counts up.
pub struct Controller<D> {
    network: Network<D>,
    path: PathBuf,
    kept: Kept,
    guest_password: Option<Secret>,
    /// A one-time password, and the name of the file that brought it from the
    /// owner's computer. Without a name it is for whoever came in by the
    /// maintenance door. Gone after a restart, until the drive is plugged in
    /// again.
    rescue: Option<(Option<String>, Proof)>,
    /// The file that the drive has right now.
    stick: Option<Vec<u8>>,
    /// It is none that this hub takes.
    refused: bool,
    clock: Clock,
    health: Health,
    saving: bool,
    /// How many looks in a row found the battery nearly empty.
    empty: u32,
    next_look: u64,
    next_close_look: u64,
    next_glance: u64,
    layers: Option<Layers>,
    signer: Option<VerifyingKey>,
    no_helper: bool,
    incoming: PathBuf,
    /// Since when everything has been running without a break.
    well_since: Option<u64>,
    settled: bool,
    notes: Vec<String>,
    /// What cuts off the phone that asked for it, and when to do it.
    later: Option<(u64, Later)>,
    log: Logbook,
    /// The clock minus `now`. A jump means that somebody has set it.
    offset: i64,
    /// The mode was changed in this start, by the clock of this start.
    changed: bool,
    /// What is wrong at the moment and stands in the logbook already.
    noted: Vec<&'static str>,
    /// A spare card is in the making.
    copying: bool,
    /// What the text file on the card says. `None` leaves it alone.
    label: Option<label::State>,
    /// When it was written in this start.
    labeled: Option<u64>,
    began: u64,
    wrong_since: Option<u64>,
    /// The part of the card with everything on it can't be used.
    lost: bool,
}

enum Later {
    Open(Opening),
    PrivateWifi(Psk),
}

/// Enough seconds for a phone to load the answer.
const MOMENT: u64 = 4;

impl<D: Device> Controller<D> {
    /// Starts from what was kept. Always ends up running, because a hub
    /// without its settings is still better than none.
    pub fn start(mut device: D, setup: Setup, now: u64) -> Controller<D> {
        let path = setup.folder.join("device.json");
        let mut notes: Vec<String> = Vec::new();
        let FirstDevice { private_wifi, maintenance } = setup.first;
        let new = Kept { private_wifi, maintenance, ..Kept::default() };
        let kept = match keep::load_json::<Kept>(&path) {
            Ok(Found::Newest(kept)) => kept,
            Ok(Found::Nothing) => new,
            Ok(Found::Older(kept)) => {
                notes.push("The device settings were damaged, so the ones from before the last change are in use. Check the Wi-Fi password.".into());
                kept
            }
            Ok(Found::Damaged) | Err(_) => {
                notes.push(
                    if new.private_wifi.is_some() {
                        "The device settings could not be read, so the ones from the first day are back. Set the Wi-Fi password again, or restore a backup."
                    } else {
                        "The device settings could not be read, so your private Wi-Fi is off. Set its password again, or restore a backup."
                    }
                    .into(),
                );
                new
            }
        };
        let _ = device.save_power(false);
        if !kept.let_in().is_empty() && device.maintenance(kept.let_in()).is_err() {
            notes.push("The maintenance door could not be opened.".into());
        }
        // Without a battery, a Pi wakes up in the past.
        if device.time() < kept.seen.max(EARLIEST) {
            let _ = device.set_time(kept.seen.max(EARLIEST));
        }
        let time = device.time();
        let mut log = Logbook::open(&setup.folder, setup.start.as_ref(), env!("CARGO_PKG_VERSION"), time, kept.seen);
        notes.iter().for_each(|note| log.write(time, false, true, note, ""));
        if let Some(version) = setup.layers.as_ref().and_then(Layers::failed) {
            let text = format!("Version {version} didn't work here, so the hub went back to the one before it.");
            if !log.has(&text) {
                log.write(time, false, true, &text, "");
            }
        }
        let label = device.label();
        let owner = kept.private_wifi.clone().map(Security::Password);
        let network = Network::start(device, owner, kept.welcome);
        let again = kept.again.clone();
        let mut controller = Controller {
            network,
            path,
            kept,
            guest_password: None,
            rescue: None,
            stick: None,
            refused: false,
            clock: Clock::Unchecked,
            health: Health::default(),
            saving: false,
            empty: 0,
            next_look: now,
            next_close_look: now,
            next_glance: now,
            layers: setup.layers,
            signer: setup.signer,
            no_helper: setup.no_helper,
            incoming: setup.incoming,
            well_since: None,
            settled: false,
            notes,
            later: None,
            log,
            offset: time - now as i64,
            changed: false,
            noted: vec![],
            copying: false,
            label,
            labeled: None,
            began: now,
            wrong_since: None,
            lost: setup.start.as_ref().is_some_and(|s| s.data == "lost"),
        };
        if let Some(opening) = again {
            let _ = controller.open(opening, now);
        }
        controller.tick(now);
        controller
    }

    fn device(&mut self) -> &mut D {
        &mut self.network.system
    }

    fn save(&self) -> Result<(), No> {
        keep::save_json(&self.path, &self.kept, true).map_err(|_| No::Save)
    }

    /// Writes into the logbook.
    fn log(&mut self, bad: bool, text: &str, detail: &str) {
        let (time, sure) = (self.device().time(), self.clock.checked());
        self.log.write(time, sure, bad, text, detail);
    }

    /// Corrects the logbook when the clock was set.
    fn follow_clock(&mut self, now: u64) {
        let time = self.device().time();
        let moved = time - now as i64 - self.offset;
        if moved.abs() > 2 {
            self.offset += moved;
            self.log.clock_moved(moved);
            if self.changed {
                self.kept.modes.since += moved;
                let _ = self.save();
            }
        }
        if self.clock.checked() {
            self.log.clock_checked(time);
        }
    }

    pub fn answer(&mut self, ask: Ask, now: u64) -> Answer {
        if !matches!(ask, Ask::Status) {
            self.do_it_now(now);
        }
        let done = match ask {
            Ask::Status => return Answer::Status(Box::new(self.status(now))),
            Ask::Brief => {
                let Status { version, clock, health, updates, .. } = self.status(now);
                return Answer::Brief(Brief { version, clock, health, failed: updates.and_then(|u| u.failed) });
            }
            Ask::NewCode => {
                let (code, proof) = Proof::one_time(now as i64);
                self.rescue = Some((None, Proof { until: now as i64 + HOUR, ..proof }));
                let text = "Somebody at the maintenance door asked for a one-time password for the dashboard.";
                self.log(false, text, "");
                return Answer::Code { code: Secret(code) };
            }
            Ask::UseCode { code: Secret(code) } => self.use_rescue(&code, now),
            Ask::SetMode { mode } => self.set_mode(mode),
            Ask::TuneMode { mode, choice } => {
                let good = self.kept.modes.choose(mode, choice);
                if good { self.save() } else { Err(No::Minutes) }
            }
            Ask::Happened { what } => {
                let (bad, text) = what.words();
                self.log(bad, &text, "");
                Ok(())
            }
            Ask::OpenGuests(opening) if opening.wait => match self.request(&opening) {
                Ok((_, false)) => self.open(opening, now),
                Ok((_, true)) => {
                    self.later = Some((now + MOMENT, Later::Open(opening)));
                    return Answer::Soon;
                }
                Err(why) => Err(why),
            },
            Ask::OpenGuests(opening) => self.open(opening, now),
            Ask::CloseGuests => {
                if self.network.status(now).guest.is_some() {
                    self.log(false, "Guest Wi-Fi was turned off.", "");
                }
                self.close()
            }
            Ask::PrivateWifi { key, wait: true } => {
                self.later = Some((now + MOMENT, Later::PrivateWifi(key)));
                return Answer::Soon;
            }
            Ask::PrivateWifi { key, .. } => self.private_wifi(key),
            Ask::Welcome { on } => {
                self.kept.welcome = on;
                self.network.welcome = on;
                self.save()
            }
            Ask::SetClock { seconds } => {
                let done = self.set_clock(seconds);
                self.follow_clock(now);
                done
            }
            Ask::SavePower { saver } => {
                self.kept.saver = saver;
                self.save_power();
                self.save()
            }
            Ask::Power { to } => self.power(to),
            Ask::Maintenance { key } => {
                let text =
                    if key.is_some() { "The maintenance door was opened." } else { "The maintenance door was closed." };
                self.maintenance(key).inspect(|()| self.log(false, text, ""))
            }
            Ask::TakeUpdate => self.take_update(),
            Ask::GoBack => {
                let done = self.layers.as_ref().map_or(Err(No::NoUpdates), |l| l.go_back().map_err(|_| No::Save));
                done.inspect(|()| self.log(false, "The updates were left out, from the next start on.", ""))
            }
            Ask::FailureSeen => self.layers.as_ref().map_or(Ok(()), |l| l.forget_failure().map_err(|_| No::Save)),
            Ask::Keepsake => {
                let Kept { private_wifi, welcome, saver, modes, .. } = self.kept.clone();
                return Answer::Keepsake(Keepsake { private_wifi, welcome, saver, modes });
            }
            Ask::TakeBack { kept } => {
                self.take_back(kept).inspect(|()| self.log(false, "The settings from a backup were put back.", ""))
            }
            Ask::Spares => return Answer::Spares(self.device().spares()),
            Ask::Logbook => return Answer::Logbook { entries: self.log.entries().to_vec() },
            Ask::Facts => return Answer::Facts { text: logbook::without_names(&self.device().facts()) },
            Ask::MakeSpare { order, typed } => self.make_spare(&order, &typed),
            Ask::StopSpare => self.device().stop_spare().map_err(|_| No::Spare),
        };
        done.map_or_else(|why| Answer::No { why }, |()| Answer::Done)
    }

    /// Does what was waiting for its answer to arrive.
    fn do_it_now(&mut self, now: u64) {
        match self.later.take() {
            Some((_, Later::Open(opening))) => {
                if self.open(opening, now).is_err() {
                    self.note("Guest Wi-Fi didn't start the last time you turned it on. Nothing was shared.");
                }
            }
            Some((_, Later::PrivateWifi(key))) => {
                if self.private_wifi(key).is_err() {
                    self.note("The Wi-Fi password could not be changed, so the old one still counts.");
                }
            }
            None => {}
        }
    }

    /// Checks an opening, and whether it would cut off the private Wi-Fi.
    fn request(&mut self, opening: &Opening) -> Result<(net::Request, bool), No> {
        let security = match &opening.password {
            None => Security::Open,
            Some(Secret(p)) => Security::Password(Psk::from_password(p, Zone::Guest).ok_or(No::GuestKey)?),
        };
        let request = net::Request { security, minutes: opening.minutes, open_confirmed: opening.confirmed };
        let cuts_off = self.network.would_cut_off(&request).map_err(why)?;
        Ok((request, cuts_off))
    }

    fn open(&mut self, opening: Opening, now: u64) -> Result<(), No> {
        let (request, _) = self.request(&opening)?;
        if let Err(e) = self.network.open_guests(&request, now) {
            if let OpenError::Failed { fault, .. } = &e {
                self.log(true, "Guest Wi-Fi didn't start.", &fault.0);
            }
            return Err(why(e));
        }
        let who = if opening.password.is_some() { "for people with its password" } else { "for anyone nearby" };
        let end = opening.minutes.map_or("until somebody turns it off".into(), |m| format!("for {m} minutes"));
        self.log(false, &format!("Guest Wi-Fi was turned on {who}, {end}."), "");
        self.guest_password.clone_from(&opening.password);
        self.remember_guests(opening.again.then_some(opening));
        Ok(())
    }

    fn close(&mut self) -> Result<(), No> {
        self.remember_guests(None);
        self.guest_password = None;
        if self.network.close_guests() { Ok(()) } else { Err(No::Both) }
    }

    /// What to open again after a power cut, or nothing.
    fn remember_guests(&mut self, opening: Option<Opening>) {
        if self.kept.again != opening {
            self.kept.again = opening;
            if self.save().is_err() {
                self.note("The choice to open guest Wi-Fi again after a power cut could not be saved.");
            }
        }
    }

    fn private_wifi(&mut self, key: Psk) -> Result<(), No> {
        let before = self.kept.private_wifi.replace(key.clone());
        let done =
            self.save().and_then(|()| self.network.set_owner(Security::Password(key)).map_err(|_| No::WifiFailed));
        if done.is_ok() {
            self.log(false, "The password of the private Wi-Fi was changed.", "");
        } else {
            self.log(true, "The password of the private Wi-Fi could not be changed.", "");
            // Go back, so that the owner isn't locked out by half a change.
            self.kept.private_wifi.clone_from(&before);
            let _ = self.save();
            if let Some(old) = before {
                let _ = self.network.set_owner(Security::Password(old));
            }
        }
        done
    }

    /// Looks for a new password from the owner's computer.
    fn look_for_rescue(&mut self, now: u64) {
        if self.no_helper {
            return;
        }
        let file = self.device().stick(rescue::NAME);
        if file == self.stick {
            return;
        }
        self.stick = file;
        self.refused = false;
        let Some(file) = &self.stick else { return };
        let opened = self.signer.as_ref().and_then(|key| rescue::open(file, key, now as i64));
        let fits = opened.filter(|(id, _)| !self.kept.rescued.contains(id));
        self.refused = fits.is_none();
        if let Some((id, proof)) = fits {
            self.log(false, "A one-time password for the dashboard came from your computer, on a USB drive.", "");
            self.rescue = Some((Some(id), proof));
        } else {
            let text =
                "The USB drive has a file for a new password, but it was used before, or another computer has made it.";
            self.log(true, text, "");
        }
    }

    /// Signs somebody in with it, once.
    fn use_rescue(&mut self, code: &str, now: u64) -> Result<(), No> {
        let right = self.rescue.take_if(|(_, proof)| proof.matches(code, now as i64));
        let (id, _) = right.ok_or(No::Code)?;
        let from = if id.is_some() { "your computer" } else { "the maintenance door" };
        self.log(false, &format!("Somebody signed in with the one-time password from {from}."), "");
        self.kept.rescued.extend(id);
        let extra = self.kept.rescued.len().saturating_sub(MOST_RESCUED);
        self.kept.rescued.drain(..extra);
        // If that can't be saved, the way in still counts. It is a last resort.
        let _ = self.save();
        Ok(())
    }

    /// Counts from the next start on. Changing the Wi-Fi right away would
    /// cut off the owner's phone before it has seen the answer.
    fn take_back(&mut self, back: Keepsake) -> Result<(), No> {
        let before = self.kept.clone();
        self.kept.private_wifi = back.private_wifi.or(before.private_wifi.clone());
        self.kept.welcome = back.welcome;
        self.kept.saver = back.saver;
        self.kept.modes.take_choices(back.modes);
        self.save().inspect_err(|_| self.kept = before)
    }

    /// Changes over to another mode. Only somebody who asks for it can do that.
    fn set_mode(&mut self, mode: Mode) -> Result<(), No> {
        let before = self.kept.clone();
        if mode == before.modes.now {
            return Ok(());
        }
        let time = self.device().time();
        (self.kept.modes.now, self.kept.modes.since) = (mode, time);
        let keys = self.kept.let_in().to_vec();
        let turns = keys != before.let_in();
        if turns && self.device().maintenance(&keys).is_err() {
            self.kept = before;
            return Err(No::Maintenance);
        }
        if let Err(why) = self.save() {
            if turns {
                let _ = self.device().maintenance(before.let_in());
            }
            self.kept = before;
            return Err(why);
        }
        self.changed = true;
        self.log(false, &format!("The mode was changed from {} to {}.", before.modes.now.name(), mode.name()), "");
        self.save_power();
        Ok(())
    }

    fn set_clock(&mut self, seconds: i64) -> Result<(), No> {
        if self.clock == Clock::Internet {
            return Ok(());
        }
        if !(EARLIEST..LATEST).contains(&seconds) {
            return Err(No::Clock);
        }
        let off = (seconds - self.device().time()).abs();
        // A minute off is good enough for notices, if it can't be set.
        if off > 1 && self.device().set_time(seconds).is_err() && off > 60 {
            return Err(No::Clock);
        }
        self.device().keep_time();
        self.clock = Clock::Owner;
        self.kept.seen = seconds;
        self.save()
    }

    /// Looks for something that knows the time better. The internet and even
    /// the clock chip can turn up a while after the start.
    fn check_time(&mut self) {
        let keeper = self.device().timekeeper();
        if keeper.internet {
            if self.clock != Clock::Internet {
                self.clock = Clock::Internet;
                self.device().keep_time();
            }
        } else if self.clock == Clock::Unchecked
            && let Some(time) = keeper.chip
            // A chip that is behind had an empty battery.
            && (self.kept.seen.max(EARLIEST)..LATEST).contains(&time)
        {
            let near = (time - self.device().time()).abs() <= 1;
            if near || self.device().set_time(time).is_ok() {
                self.clock = Clock::Chip;
            }
        }
    }

    fn save_power(&mut self) {
        let saver = self.kept.modes.now.saver(self.kept.saver, &self.health);
        let wanted = saver.wanted(&self.health, self.saving);
        if wanted != self.saving && self.device().save_power(wanted).is_ok() {
            self.saving = wanted;
        }
    }

    fn power(&mut self, to: Power) -> Result<(), No> {
        let time = self.device().time();
        self.kept.seen = self.kept.seen.max(time);
        let _ = self.save();
        self.log.told_to_end(true, time);
        self.device().power(to).map_err(|fault| {
            eprintln!("the hub can't restart or go off: {fault}");
            self.log.told_to_end(false, time);
            No::Power
        })
    }

    /// Writes down what isn't as it should be, once for each time it happens.
    fn note_condition(&mut self) {
        let h = &self.health;
        let bad = [
            (h.heat.is_some_and(|c| c >= 80.0), "The hub got hotter than 80 °C (176 °F). Give it more air."),
            (
                matches!(h.supply, Some(Supply::Low | Supply::WasLow)),
                "The power supply was too weak. Use a shorter cable or a stronger supply.",
            ),
            (h.battery.is_some_and(|b| !b.charging && b.percent <= 10), "The battery was nearly empty."),
            (
                h.storage.is_some_and(|(free, _)| free < LITTLE_ROOM),
                "There is hardly any room left on the memory card.",
            ),
            (
                h.card_faults.is_some_and(|n| n > 0),
                "The memory card reported a fault. Save a backup and make a spare card.",
            ),
        ];
        for (now, text) in bad {
            let known = self.noted.contains(&text);
            if now && !known {
                self.noted.push(text);
                self.log(true, text, "");
            } else if !now && known {
                self.noted.retain(|t| *t != text);
            }
        }
    }

    /// Systemd starts a part again within seconds, so only its count shows
    /// that something was wrong.
    fn note_falls(&mut self) {
        for (part, times) in self.device().falls() {
            if self.log.fell(&part, times) {
                let words = self.device().last_words(&part);
                self.log(true, &format!("{part} stopped and was started again."), &words);
            }
        }
    }

    fn note_spare(&mut self) {
        let Some(end) = self.device().spares().making.map(|m| m.end) else { return };
        self.copying = end.is_none();
        match end {
            Some(spare::End::Good { unread }) if unread.is_empty() => self.log(false, "A spare card was finished.", ""),
            Some(spare::End::Good { unread }) => {
                let text = "A spare card was finished, but some files on the hub's own card can't be read any more.";
                self.log(true, text, &unread.join(", "));
            }
            Some(spare::End::Failed { why }) => self.log(true, "A spare card could not be made.", &format!("{why:?}")),
            Some(spare::End::Stopped) | None => {}
        }
    }

    /// What keeps people out, or what they should know before anything else.
    fn trouble(&mut self, now: u64) -> Option<String> {
        let net = self.network.status(now);
        if !net.owner && net.guest.is_none() {
            let why = net.trouble.map(|t| format!(" The problem: {}", logbook::without_names(&t)));
            return Some(format!(
                "The hub has started, but its private Wi-Fi isn't on.{}\nIt keeps trying.\n\n{HELP_WITH_WIFI}",
                why.unwrap_or_default(),
            ));
        }
        if !self.health.stopped.is_empty() {
            let parts = self.health.stopped.join(", ").to_lowercase();
            return Some(format!(
                "The hub has started and its Wi-Fi is on, but something isn't running: {parts}.\n\n{HELP_WITH_PARTS}"
            ));
        }
        self.lost.then(|| LOST.into())
    }

    /// Keeps the text file on the card true. That takes a few times in the
    /// life of a card, and more only when something stays wrong.
    fn keep_label(&mut self, now: u64) {
        use label::State::{Alone, Fine, New, Trouble};
        let Some(state) = self.label else { return };
        if let Some(wrong) = self.trouble(now) {
            let since = *self.wrong_since.get_or_insert(now);
            let known = state == Trouble && self.labeled.is_some_and(|at| now - at < STILL_WRONG);
            if now - since >= WRONG && !known {
                self.write_label(Trouble, &wrong, now);
            }
            return;
        }
        self.wrong_since = None;
        // Not while guests have the only radio.
        if state == Fine || !self.network.status(now).owner {
            return;
        }
        let passed = |at: &u64| now >= self.began + at && self.labeled.is_none_or(|l| l < self.began + at);
        // The first minute belongs to the start itself.
        let due = (now >= self.began + NOBODY_YET[0] && state != Alone) || NOBODY_YET[1..].iter().any(passed);
        if self.device().crowd(Zone::Owner).is_some_and(|c| c.now > 0) {
            self.write_label(Fine, SOMEBODY_CAME, now);
        } else if due && matches!(state, New | Alone | Trouble) {
            self.write_label(Alone, NOBODY_CAME, now);
        }
    }

    fn write_label(&mut self, state: label::State, words: &str, now: u64) {
        let sure = self.clock.checked();
        let done = self.device().write_label(state, words, sure);
        if let Err(why) = &done {
            eprintln!("the text file on the card: {why}");
        }
        self.label = done.is_ok().then_some(state);
        self.labeled = Some(now);
    }

    fn maintenance(&mut self, key: Option<String>) -> Result<(), No> {
        let key = key.map(|k| public_key(&k).ok_or(No::Key)).transpose()?;
        let keys: Vec<String> = key.into_iter().collect();
        if !keys.is_empty() && self.kept.modes.now.shuts_the_door() {
            return Err(No::Traveling);
        }
        self.device().maintenance(&keys).map_err(|_| No::Maintenance)?;
        self.kept.maintenance = keys;
        self.save()
    }

    fn make_spare(&mut self, order: &spare::Order, typed: &str) -> Result<(), No> {
        let view = self.device().spares();
        if view.is_busy() {
            return Err(No::Busy);
        }
        let same = |d: &&spare::Drive| d.at == order.at && d.size == order.size && d.holds != spare::Holds::Locked;
        let drive = view.drives.iter().find(same).ok_or(No::Drive)?;
        if drive.size < view.needs {
            return Err(No::TooSmall);
        }
        if drive.typed().is_some_and(|word| !typed.trim().eq_ignore_ascii_case(&word)) {
            return Err(No::Typed);
        }
        self.device().make_spare(drive).map_err(|fault| {
            eprintln!("the spare card: {fault}");
            No::Spare
        })?;
        self.copying = true;
        Ok(())
    }

    fn take_update(&mut self) -> Result<(), No> {
        let (Some(layers), Some(key)) = (&self.layers, &self.signer) else { return Err(No::NoUpdates) };
        if !health::lasts(&self.health) {
            return Err(No::Battery);
        }
        let file = std::fs::File::open(&self.incoming).map_err(|_| No::Update(Refused::NotAnUpdate))?;
        let update = layers.install(file, key).map_err(No::Update)?;
        self.log(false, &format!("Version {} was taken in. It runs from the next start on.", update.version), "");
        Ok(())
    }

    /// Decides whether this start counts as a good one. An update that doesn't
    /// get well is started again, and the start-up script takes it back when
    /// that has happened too often.
    fn judge(&mut self, now: u64) {
        if !self.health.stopped.is_empty() {
            self.well_since = None;
        } else if self.well_since.is_none() {
            self.well_since = Some(now);
        }
        let Some(layers) = self.layers.as_ref().filter(|_| !self.settled) else { return };
        if self.well_since.is_some_and(|since| now - since >= SETTLED) {
            self.settled = layers.all_is_well().is_ok();
        } else if layers.on_trial() && now >= GIVE_UP {
            let missing = self.health.stopped.join(", ");
            self.log(true, "The new version didn't get well, so the hub started again.", &missing);
            let _ = self.power(Power::Restart);
        }
    }

    fn note(&mut self, text: &str) {
        if !self.notes.iter().any(|n| n == text) {
            self.notes.push(text.into());
        }
    }

    /// Call every few seconds.
    pub fn tick(&mut self, now: u64) {
        if self.later.as_ref().is_some_and(|(at, _)| now >= *at) {
            self.do_it_now(now);
        }
        self.follow_clock(now);
        let event = self.network.tick(now);
        if matches!(event, Some(Event::TimeUp | Event::GuestLost)) {
            self.guest_password = None;
            self.remember_guests(None);
        }
        match event {
            Some(Event::TimeUp) => self.log(false, "The time for guest Wi-Fi was up.", ""),
            Some(Event::GuestBack) => {
                self.log(true, "Guest Wi-Fi stopped by itself, and the hub turned it on again.", "")
            }
            Some(Event::GuestLost) => {
                let text = "Guest Wi-Fi stopped by itself before its time was up, so your private Wi-Fi is back on.";
                self.note(text);
                self.log(true, text, "");
            }
            Some(Event::OwnerRestored) => {
                self.log(true, "The private Wi-Fi had stopped by itself, and the hub turned it on again.", "");
            }
            Some(Event::Revived) => {
                let trouble = self.network.status(now).trouble.unwrap_or_default();
                self.log(true, "The Wi-Fi didn't start, so the hub turned its radio off and on again.", &trouble);
            }
            // Only Wi-Fi leads to the dashboard, so somebody would have to
            // pull the plug. A spare card in the making may finish first.
            Some(Event::Hopeless) if self.device().spares().making.is_none_or(|m| m.end.is_some()) => {
                self.log(true, "The Wi-Fi didn't come back for ten minutes, so the hub started again.", "");
                let _ = self.power(Power::Restart);
            }
            Some(Event::Hopeless) | None => {}
        }
        if now < self.next_look {
            // A part that has just come shouldn't be called missing any more.
            if now < GIVE_UP && !self.health.stopped.is_empty() && now >= self.next_glance {
                self.next_glance = now + LOOK_SOON;
                self.health.stopped = self.device().health(true).stopped;
            }
            return;
        }
        self.next_look = now + LOOK_EVERY;
        self.next_glance = now + LOOK_SOON;
        let closely = !self.settled || !self.health.stopped.is_empty() || now >= self.next_close_look;
        if closely {
            self.next_close_look = now + LOOK_CLOSELY_EVERY;
        }
        self.health = self.device().health(closely);
        self.check_time();
        self.follow_clock(now);
        self.look_for_rescue(now);
        self.note_condition();
        if closely {
            self.note_falls();
        }
        if self.copying {
            self.note_spare();
        }
        let time = self.device().time();
        self.log.settle(time);
        if time - self.kept.seen >= HOUR && time < LATEST {
            self.kept.seen = time;
            let _ = self.save();
        }
        self.save_power();
        self.keep_label(now);
        self.judge(now);
        self.empty = if health::nearly_empty(&self.health) { self.empty + 1 } else { 0 };
        if self.empty == 3 {
            self.log(true, "The battery was empty, so the hub switched itself off.", "");
            let _ = self.power(Power::Off);
        }
    }

    pub fn status(&mut self, now: u64) -> Status {
        let open = !self.kept.let_in().is_empty();
        let doorstep = if open { self.device().doorstep() } else { vec![] };
        Status {
            version: env!("CARGO_PKG_VERSION").into(),
            network: self.network.status(now),
            guest_password: self.guest_password.clone(),
            again: self.kept.again.is_some(),
            welcome: self.kept.welcome,
            clock: self.clock,
            health: self.health.clone(),
            saver: self.kept.saver,
            saving: self.saving,
            updates: self.layers.as_ref().map(|l| {
                let waiting = l.next().filter(|_| !l.on_trial());
                Updates {
                    running: l.running.clone(),
                    on_trial: l.on_trial(),
                    news: waiting.as_ref().and_then(|v| l.news(v)),
                    waiting,
                    failed: l.failed(),
                    asleep: l.asleep(),
                }
            }),
            maintenance: open,
            doorstep,
            notes: self.notes.clone(),
            up: now,
            start: self.log.began(),
            rescue: match &self.rescue {
                Some((Some(_), proof)) if proof.until > now as i64 => Rescue::Ready,
                _ if self.refused => Rescue::Refused,
                _ => Rescue::None,
            },
            modes: self.kept.modes.clone(),
            hint: self.kept.modes.now.hint(&self.health),
        }
    }
}

// Words for the text file on the card. Somebody reads them on a computer,
// with the card taken out of the hub.

const HELP_WITH_WIFI: &str = "What may help:
- Take the power away for ten seconds, then plug it in again.
- Use the power supply for the Raspberry Pi 4 (USB-C, 3 amps).
- If a USB Wi-Fi adapter is plugged in, take it out.

If it stays like this, show this file to whoever helps you with the hub.";

const HELP_WITH_PARTS: &str = "Take the power away for ten seconds, then plug it in again. If it stays like this,
show this file to whoever helps you with the hub.";

const LOST: &str = "The hub has started, but the part of this card with your library and settings
can't be read. It runs with the most important guides only. Use your spare card,
or write this one again.";

const NOBODY_CAME: &str = "The hub has started, and its private Wi-Fi \"Life Raft\" is on. So far no phone
has joined it.

If your phone doesn't find that Wi-Fi or can't join it:
- Stay within a few steps of the hub, and turn the phone's Wi-Fi off and on.
- Type the password by hand. Big and small letters matter.
- Try another phone, or a laptop.

If nobody gets in, show this file to whoever helps you with the hub.";

const SOMEBODY_CAME: &str = "The hub has started, its private Wi-Fi \"Life Raft\" is on, and a phone has joined
it. In that Wi-Fi, the dashboard is at http://192.168.51.1

If something doesn't work, the dashboard says more than this file, under Hub.";

fn why(e: OpenError) -> No {
    match e {
        OpenError::ConfirmOpen => No::Confirm,
        OpenError::BadMinutes => No::Minutes,
        OpenError::NeedsEnd => No::End,
        OpenError::NoRadio => No::Radio,
        OpenError::Failed { fault, owner_back } => {
            eprintln!("guest Wi-Fi did not start: {fault}");
            if owner_back { No::Failed } else { No::Both }
        }
    }
}

/// Checks a line like `ssh-ed25519 AAAA... name`. Nothing else may stand in
/// front of it, because that would be a command for the other side.
pub fn public_key(line: &str) -> Option<String> {
    const KINDS: [&str; 6] = [
        "ssh-ed25519",
        "ssh-rsa",
        "ecdsa-sha2-nistp256",
        "ecdsa-sha2-nistp384",
        "sk-ssh-ed25519@openssh.com",
        "sk-ecdsa-sha2-nistp256@openssh.com",
    ];
    let mut words = line.split_ascii_whitespace();
    let (kind, key) = (words.next()?, words.next()?);
    let good = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=');
    (KINDS.contains(&kind) && (60..2000).contains(&key.len()) && key.bytes().all(good)).then(|| format!("{kind} {key}"))
}

impl Device for Pretend {
    fn health(&mut self, _: bool) -> Health {
        self.health.lock().map(|h| h.clone()).unwrap_or_default()
    }

    fn time(&mut self) -> i64 {
        self.time.unwrap_or_else(|| jiff::Timestamp::now().as_second())
    }

    fn timekeeper(&mut self) -> Timekeeper {
        self.keeper
    }

    fn set_time(&mut self, seconds: i64) -> Result<(), Fault> {
        match &mut self.time {
            Some(time) => {
                *time = seconds;
                Ok(())
            }
            None => Err(Fault("The preview doesn't change this computer's clock.".into())),
        }
    }

    fn keep_time(&mut self) {
        self.keeper.chip = self.keeper.chip.and(self.time);
    }

    fn save_power(&mut self, on: bool) -> Result<(), Fault> {
        self.saving = on;
        Ok(())
    }

    fn power(&mut self, to: Power) -> Result<(), Fault> {
        self.went = Some(to);
        Ok(())
    }

    fn maintenance(&mut self, keys: &[String]) -> Result<(), Fault> {
        self.keys = keys.to_vec();
        Ok(())
    }

    fn doorstep(&mut self) -> Vec<String> {
        vec!["owner@192.168.1.23".into()]
    }

    fn spares(&mut self) -> spare::View {
        let view = self.spares.clone();
        if let Some(making) = &mut self.spares.making {
            making.pretend();
        }
        view
    }

    fn make_spare(&mut self, drive: &spare::Drive) -> Result<(), Fault> {
        self.spares.making = Some(spare::Making::begin(&drive.name, drive.size));
        Ok(())
    }

    fn stop_spare(&mut self) -> Result<(), Fault> {
        if let Some(making) = self.spares.making.as_mut().filter(|m| m.end.is_none()) {
            making.end = Some(spare::End::Stopped);
        }
        Ok(())
    }

    fn falls(&mut self) -> Vec<(String, u32)> {
        self.falls.clone()
    }

    fn last_words(&mut self, part: &str) -> String {
        format!("{part} says goodbye to 3c:22:fb:01:9a:0f")
    }

    fn facts(&mut self) -> String {
        "== Device\nA pretend hub on this computer, eth0 3c:22:fb:01:9a:0f\n".into()
    }

    fn label(&mut self) -> Option<label::State> {
        self.label.as_ref().map(|l| l.0)
    }

    fn write_label(&mut self, state: label::State, words: &str, _: bool) -> Result<(), Fault> {
        let old = self.label.take().ok_or(Fault("there is no such file".into()))?;
        self.labels += 1;
        let facts = self.facts();
        self.label = Some((state, label::next(state, words, &old, || facts)));
        Ok(())
    }

    fn stick(&mut self, _: &str) -> Option<Vec<u8>> {
        self.stick.lock().unwrap().clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::health::{Battery, Supply};

    const TODAY: i64 = EARLIEST + 22 * 24 * HOUR;

    fn pretend(radios: usize) -> Pretend {
        Pretend { time: Some(TODAY), ..Pretend::with_radios(radios) }
    }

    fn key(text: &str) -> Psk {
        Psk::from_password(text, Zone::Owner).unwrap()
    }

    fn opening(password: Option<&str>) -> Opening {
        let password = password.map(|p| Secret(p.into()));
        Opening { password, confirmed: false, minutes: Some(30), again: false, wait: false }
    }

    struct Bench {
        dir: tempfile::TempDir,
    }

    impl Bench {
        fn new() -> Bench {
            Bench { dir: tempfile::tempdir().unwrap() }
        }

        /// Starts the device part the way it starts after a power cut.
        fn start(&self, device: Pretend) -> Controller<Pretend> {
            Controller::start(device, Setup::without_updates(self.dir.path()), 0)
        }

        fn ready(&self, radios: usize) -> Controller<Pretend> {
            let mut c = self.start(pretend(radios));
            assert_eq!(c.answer(Ask::PrivateWifi { key: key("a private password"), wait: false }, 0), Answer::Done);
            c
        }
    }

    /// What the text file on the card says after so many seconds.
    fn label(c: &mut Controller<Pretend>, seconds: std::ops::RangeInclusive<u64>) -> (label::State, String, usize) {
        seconds.step_by(3).for_each(|now| c.tick(now));
        let (state, text) = c.device().label.clone().unwrap();
        (state, text, c.device().labels)
    }

    #[test]
    fn the_card_says_how_the_first_start_went() {
        use label::State::{Alone, Fine, New};
        let bench = Bench::new();
        let device = || Pretend { label: Some((New, "Nothing yet.".into())), ..pretend(1) };
        let mut c = bench.start(device());
        c.answer(Ask::PrivateWifi { key: key("a private password"), wait: false }, 0);
        assert_eq!(label(&mut c, 1..=50), (New, "Nothing yet.".into(), 0));
        let (state, text, times) = label(&mut c, 51..=290);
        assert!(state == Alone && text.contains("no phone\nhas joined") && text.contains("A pretend hub"), "{text}");
        assert_eq!(times, 1);
        // Whoever tries in vain finds the newest words of the system in it.
        assert_eq!(label(&mut c, 291..=890).2, 2);
        assert_eq!(label(&mut c, 891..=3500).2, 3);
        assert_eq!(label(&mut c, 3501..=9000).2, 4);
        assert_eq!(label(&mut c, 9001..=20_000).2, 4);

        // The next start knows that nobody has been in so far.
        let before = c.device().label.clone();
        let mut c = bench.start(Pretend { label: before, ..pretend(1) });
        assert_eq!(label(&mut c, 1..=290).2, 0);
        assert_eq!(label(&mut c, 291..=400).2, 1);
        *c.device().crowd.lock().unwrap() = Some(net::Crowd { now: 1, most: Some(19) });
        let (state, text, times) = label(&mut c, 401..=440);
        assert!(state == Fine && text.contains("a phone has joined") && times == 2, "{text}");
        *c.device().crowd.lock().unwrap() = None;
        assert_eq!(label(&mut c, 441..=9000).2, 2, "that is all, for as long as everything works");

        // A card without that file is left alone.
        let mut c = bench.start(pretend(1));
        (1..500).for_each(|now| c.tick(now));
        assert!(c.device().label.is_none() && c.device().labels == 0);
    }

    #[test]
    fn the_card_says_what_is_wrong() {
        use label::State::{Alone, Fine, Trouble};
        let bench = Bench::new();
        bench.ready(1);
        let fine = Some((Fine, "All is well.".to_string()));
        let mut c = bench.start(Pretend { label: fine.clone(), radios: vec![], ..pretend(1) });
        assert_eq!(label(&mut c, 1..=170).0, Fine, "it gets a while to come on");
        let (state, text, times) = label(&mut c, 171..=590);
        assert!(state == Trouble && times == 1, "{text}");
        assert!(text.contains("private Wi-Fi isn't on") && text.contains("A pretend hub"), "{text}");

        // It comes back. What was wrong stays below.
        c.device().radios = pretend(1).radios;
        let (state, text, _) = label(&mut c, 591..=700);
        assert!(state == Alone && text.starts_with("The hub has started, and its private Wi-Fi"), "{text}");
        assert!(label::complains(&(state, text.clone())) && text.contains("private Wi-Fi isn't on"), "{text}");

        // The dashboard doesn't run, so nobody can look there.
        let mut c = bench.start(Pretend { label: fine.clone(), ..pretend(1) });
        c.device().health.lock().unwrap().stopped = vec!["The dashboard".into()];
        let (state, text, times) = label(&mut c, 1..=400);
        assert!(state == Trouble && text.contains("isn't running: the dashboard.") && times == 1, "{text}");
        assert_eq!(label(&mut c, 401..=2300).2, 2, "with the newest facts, half an hour later");

        // Guests have the only radio, so the private Wi-Fi is off on purpose.
        let mut c = bench.start(Pretend { label: fine, ..pretend(1) });
        c.answer(Ask::OpenGuests(opening(Some("blue-lamp-42"))), 1);
        let (state, text, times) = label(&mut c, 1..=1000);
        assert!(state == Fine && times == 0, "{text}");

        // The library is gone.
        let start = logbook::Start { id: "7".into(), cut: true, data: "lost".into() };
        let setup = Setup { start: Some(start), ..Setup::without_updates(bench.dir.path()) };
        let device = Pretend { label: Some((Fine, String::new())), ..pretend(1) };
        let mut c = Controller::start(device, setup, 0);
        let (state, text, _) = label(&mut c, 1..=400);
        assert!(state == Trouble && text.contains("can't be read"), "{text}");
    }

    #[test]
    fn requests_and_answers_survive_the_trip() {
        let asks = [
            Ask::Status,
            Ask::OpenGuests(opening(Some("blue-lamp-42"))),
            Ask::PrivateWifi { key: key("a private password"), wait: false },
            Ask::SetClock { seconds: TODAY },
            Ask::Power { to: Power::Off },
        ];
        for ask in asks {
            let text = serde_json::to_string(&ask).unwrap();
            assert_eq!(serde_json::from_str::<Ask>(&text).unwrap(), ask, "{text}");
            assert!(!format!("{ask:?}").contains("blue-lamp"), "passwords stay out of logs");
        }
        let status = Bench::new().ready(1).answer(Ask::Status, 5);
        let refused = Answer::No { why: No::Update(Refused::OtherBase) };
        for answer in [Answer::Done, Answer::No { why: No::GuestKey }, refused, status] {
            let text = serde_json::to_string(&answer).unwrap();
            assert_eq!(serde_json::from_str::<Answer>(&text).unwrap(), answer, "{text}");
        }
        assert!(serde_json::from_str::<Ask>(r#"{"ask":"run","program":"sh"}"#).is_err());
        assert_eq!(No::GuestKey.code(), "guest-key");
        assert_eq!(No::Update(Refused::OtherBase).code(), "other-base");
    }

    #[test]
    fn the_private_wifi_comes_back_after_a_power_cut() {
        let bench = Bench::new();
        bench.ready(1);
        let c = bench.start(pretend(1));
        assert_eq!(c.network.system.on[0].security, Security::Password(key("a private password")));
        assert!(c.notes.is_empty());

        // The newest copy is damaged: the one before is used, and it says so.
        let mut c = bench.start(pretend(1));
        c.answer(Ask::PrivateWifi { key: key("a second password"), wait: false }, 0);
        std::fs::write(bench.dir.path().join("device.json"), "junk").unwrap();
        let mut c = bench.start(pretend(1));
        assert_eq!(c.network.system.on[0].security, Security::Password(key("a private password")));
        assert!(c.status(0).notes[0].contains("before the last change"));

        // Both are damaged: it runs, and says what to do.
        for name in ["device.json", ".device.json.before"] {
            std::fs::write(bench.dir.path().join(name), "junk").unwrap();
        }
        let mut c = bench.start(pretend(1));
        assert!(c.network.system.on.is_empty());
        assert!(c.status(0).notes[0].contains("Set its password again"));
        assert_eq!(c.answer(Ask::PrivateWifi { key: key("a third password"), wait: false }, 0), Answer::Done);
        assert!(c.status(0).network.owner);
    }

    #[test]
    fn guests_stay_out_after_a_power_cut_unless_the_owner_chose_otherwise() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        assert_eq!(c.answer(Ask::OpenGuests(opening(Some("blue-lamp-42"))), 0), Answer::Done);
        assert_eq!(c.status(0).guest_password, Some(Secret("blue-lamp-42".into())));
        let kept = std::fs::read_to_string(bench.dir.path().join("device.json")).unwrap();
        assert!(!kept.contains("blue-lamp"), "not written down");
        assert!(bench.start(pretend(1)).status(0).network.guest.is_none());

        let again = Opening { again: true, ..opening(Some("blue-lamp-42")) };
        assert_eq!(c.answer(Ask::OpenGuests(again.clone()), 0), Answer::Done);
        let mut later = bench.start(pretend(1));
        let status = later.status(0);
        assert_eq!(status.network.guest.unwrap().seconds_left, Some(1800));
        assert_eq!(status.guest_password, Some(Secret("blue-lamp-42".into())));

        // It ends for good when the time is up or the owner says so.
        later.tick(1800);
        assert!(later.status(1800).network.owner && later.status(1800).guest_password.is_none());
        assert!(bench.start(pretend(1)).status(0).network.guest.is_none());
        later.answer(Ask::OpenGuests(again), 2000);
        assert_eq!(later.answer(Ask::CloseGuests, 2001), Answer::Done);
        assert!(bench.start(pretend(1)).status(0).network.guest.is_none());
    }

    #[test]
    fn a_phone_gets_its_answer_before_its_network_goes_off() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        let from_the_phone = Opening { wait: true, ..opening(Some("blue-lamp-42")) };
        let wrong = Opening { password: Some(Secret("short".into())), ..from_the_phone.clone() };
        assert_eq!(c.answer(Ask::OpenGuests(wrong), 0), Answer::No { why: No::GuestKey });
        assert_eq!(c.answer(Ask::OpenGuests(from_the_phone.clone()), 0), Answer::Soon);
        c.tick(MOMENT - 1);
        assert!(c.status(3).network.owner && c.status(3).network.guest.is_none());
        c.tick(MOMENT);
        assert!(!c.status(4).network.owner);
        assert_eq!(c.status(4).network.guest.unwrap().seconds_left, Some(1800));
        c.answer(Ask::CloseGuests, 10);

        assert_eq!(c.answer(Ask::PrivateWifi { key: key("a second password"), wait: true }, 20), Answer::Soon);
        assert_eq!(c.network.system.on[0].security, Security::Password(key("a private password")));
        c.tick(20 + MOMENT);
        assert_eq!(c.network.system.on[0].security, Security::Password(key("a second password")));

        // Whatever is asked next comes after it, not in between.
        c.answer(Ask::OpenGuests(from_the_phone.clone()), 30);
        assert_eq!(c.answer(Ask::CloseGuests, 31), Answer::Done);
        c.tick(60);
        assert!(c.status(60).network.guest.is_none());

        // A second radio carries the guests, so nobody has to wait.
        let mut two = Bench::new().ready(2);
        assert_eq!(two.answer(Ask::OpenGuests(from_the_phone), 0), Answer::Done);
        assert!(two.status(0).network.owner);
    }

    #[test]
    fn a_backup_comes_back_with_the_next_start() {
        let (old, new) = (Bench::new(), Bench::new());
        let mut c = old.ready(1);
        c.answer(Ask::SavePower { saver: Saver::On }, 0);
        c.answer(Ask::Welcome { on: false }, 0);
        let Answer::Keepsake(kept) = c.answer(Ask::Keepsake, 0) else { panic!() };

        let mut c = new.start(pretend(1));
        c.answer(Ask::PrivateWifi { key: key("only for the first day"), wait: false }, 0);
        assert_eq!(c.answer(Ask::TakeBack { kept: kept.clone() }, 0), Answer::Done);
        let on = |c: &Controller<Pretend>| c.network.system.on[0].security.clone();
        assert_eq!(on(&c), Security::Password(key("only for the first day")), "the phone stays connected");
        let mut c = new.start(pretend(1));
        assert_eq!(on(&c), Security::Password(key("a private password")));
        assert_eq!(c.answer(Ask::Keepsake, 0), Answer::Keepsake(kept));
        assert!(c.saving && !c.network.welcome);
    }

    #[test]
    fn a_new_password_from_the_owners_computer_counts_once_and_for_a_day() {
        use ed25519_dalek::SigningKey;
        let bench = Bench::new();
        let (ours, strange) = (SigningKey::from_bytes(&[7; 32]), SigningKey::from_bytes(&[8; 32]));
        let start = |now| {
            let setup = Setup { signer: Some(ours.verifying_key()), ..Setup::without_updates(bench.dir.path()) };
            Controller::start(pretend(1), setup, now)
        };
        let plug_in = |c: &mut Controller<Pretend>, file: &str, now| {
            *c.device().stick.lock().unwrap() = Some(file.as_bytes().to_vec());
            c.tick(now);
            c.status(now).rescue
        };
        let try_it = |c: &mut Controller<Pretend>, code: &str, now| {
            c.answer(Ask::UseCode { code: Secret(code.into()) }, now) == Answer::Done
        };
        let mut c = start(0);
        assert!(c.status(0).rescue == Rescue::None && !try_it(&mut c, "ABCD-EFGH-JKLM-NPQR", 0));
        let (code, file) = rescue::make(&strange);
        assert_eq!(plug_in(&mut c, &file, 30), Rescue::Refused);
        assert!(!try_it(&mut c, &code, 31), "another computer has made it");

        let ((late, first), (code, second)) = (rescue::make(&ours), rescue::make(&ours));
        assert_eq!(plug_in(&mut c, &first, 60), Rescue::Ready);
        assert!(!try_it(&mut c, &late, 60 + 24 * 3600) && c.status(60 + 24 * 3600).rescue == Rescue::None);
        assert_eq!(plug_in(&mut c, &second, 100_000), Rescue::Ready);
        assert!(!try_it(&mut c, &late, 100_010), "a new file replaces the old one");
        assert!(try_it(&mut c, &code.to_lowercase(), 100_020) && c.status(100_020).rescue == Rescue::None);
        assert!(!try_it(&mut c, &code, 100_030), "it works once");
        assert_eq!(plug_in(&mut c, &second, 100_060), Rescue::None, "the drive is still there");
        *c.device().stick.lock().unwrap() = None;
        c.tick(100_090);
        assert_eq!(plug_in(&mut c, &second, 100_120), Rescue::Refused);
        *c.device().stick.lock().unwrap() = None;
        c.tick(100_150);
        assert_eq!(c.status(100_150).rescue, Rescue::None, "nothing is there any more");

        let mut c = start(0);
        assert_eq!(plug_in(&mut c, &second, 30), Rescue::Refused, "also after a restart");
        let said: Vec<&str> = c.log.entries().iter().map(|e| e.text.as_str()).collect();
        assert!(said.iter().any(|t| t.contains("came from your computer")), "{said:?}");
        assert!(said.iter().any(|t| t.contains("signed in with the one-time password")), "{said:?}");
    }

    #[test]
    fn the_maker_of_a_card_for_somebody_else_has_no_way_in() {
        let bench = Bench::new();
        let ours = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
        let signer = Some(ours.verifying_key());
        let setup = Setup { signer, no_helper: true, ..Setup::without_updates(bench.dir.path()) };
        let mut c = Controller::start(pretend(1), setup, 0);
        let (code, file) = rescue::make(&ours);
        *c.device().stick.lock().unwrap() = Some(file.into_bytes());
        c.tick(30);
        assert_eq!(c.status(30).rescue, Rescue::None);
        assert_ne!(c.answer(Ask::UseCode { code: Secret(code) }, 31), Answer::Done);
    }

    #[test]
    fn whoever_has_the_maintenance_key_gets_a_password_for_an_hour() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        let new = |c: &mut Controller<Pretend>, now| {
            let Answer::Code { code } = c.answer(Ask::NewCode, now) else { panic!() };
            code
        };
        let try_it = |c: &mut Controller<Pretend>, code: &Secret, now| {
            c.answer(Ask::UseCode { code: code.clone() }, now) == Answer::Done
        };
        let (old, code) = (new(&mut c, 0), new(&mut c, 10));
        assert_eq!(c.status(10).rescue, Rescue::None, "the page for signing in doesn't talk about it");
        assert!(!try_it(&mut c, &old, 20), "a new one replaces the old one");
        assert!(try_it(&mut c, &Secret(code.0.to_lowercase()), 30) && !try_it(&mut c, &code, 40));
        let late = new(&mut c, 50);
        assert!(!try_it(&mut c, &late, 50 + 3600));
        assert!(c.kept.rescued.is_empty());
        let said: Vec<&str> = c.log.entries().iter().map(|e| e.text.as_str()).collect();
        assert!(said.iter().any(|t| t.ends_with("one-time password from the maintenance door.")), "{said:?}");
        assert!(!format!("{:?}", Answer::Code { code }).contains(&late.0[..4]));
    }

    #[test]
    fn a_mode_stays_until_somebody_picks_another_one() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        assert_eq!((c.status(0).modes.now, c.saving), (Mode::Normal, false));
        assert_eq!(c.answer(Ask::SetMode { mode: Mode::Outage }, 0), Answer::Done);
        assert!(c.saving && c.device().saving, "at once");
        assert_eq!(c.answer(Ask::SavePower { saver: Saver::Off }, 0), Answer::Done);
        assert!(c.saving, "the mode counts more than the choice for every day");
        // The clock was 100 seconds slow.
        c.answer(Ask::SetClock { seconds: TODAY + 100 }, 0);
        assert_eq!(c.status(0).modes.since, TODAY + 100);

        // A power cut changes nothing, and a full day neither.
        let mut c = bench.start(Pretend { time: Some(TODAY + 200), ..pretend(1) });
        assert!(c.saving && c.status(0).modes.now == Mode::Outage);
        c.answer(Ask::SetClock { seconds: TODAY + 900 }, 0);
        assert_eq!(c.status(0).modes.since, TODAY + 100);
        (0..86_400).step_by(600).for_each(|now| c.tick(now));
        assert_eq!(c.status(86_400).modes.now, Mode::Outage);

        // With a battery that charges there is power, but nobody has said yet
        // that it is over.
        let battery = |percent, charging| Some(Battery { percent, charging });
        c.device().health.lock().unwrap().battery = battery(70, true);
        c.tick(86_430);
        let status = c.status(86_430);
        assert!(!c.saving && status.modes.now == Mode::Outage && status.hint == Some(Mode::Recovery));
        c.device().health.lock().unwrap().battery = battery(70, false);
        c.tick(86_460);
        assert!(c.saving && c.status(86_460).hint.is_none());
        c.answer(Ask::SetMode { mode: Mode::Normal }, 86_470);
        assert!(!c.saving && c.status(86_470).hint == Some(Mode::Outage));
        assert!(c.status(86_470).network.guest.is_none(), "nothing goes on by itself");
        let last = log(&mut c).pop().unwrap();
        assert_eq!((last.text.as_str(), last.bad), ("The mode was changed from Outage to Normal.", false));
        c.answer(Ask::SetMode { mode: Mode::Normal }, 86_480);
        assert_eq!(log(&mut c).pop().unwrap(), last);

        // What was changed about a mode is kept, and comes along in a backup.
        let tune = |minutes| Ask::TuneMode { mode: Mode::Travel, choice: Choice { minutes, media: false } };
        assert_eq!(c.answer(tune(7), 86_490), Answer::No { why: No::Minutes });
        assert_eq!(c.answer(tune(15), 86_490), Answer::Done);
        let Answer::Keepsake(mut kept) = c.answer(Ask::Keepsake, 86_490) else { panic!() };
        kept.modes.now = Mode::Travel;
        let other = Bench::new();
        assert_eq!(other.ready(1).answer(Ask::TakeBack { kept }, 0), Answer::Done);
        let status = other.start(pretend(1)).status(0);
        assert_eq!((status.modes.now, status.modes.choice(Mode::Travel).minutes), (Mode::Normal, 15));
    }

    #[test]
    fn away_from_home_the_maintenance_door_stays_closed() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        let line = format!("ssh-ed25519 {}", "A".repeat(68));
        let open = || Ask::Maintenance { key: Some(line.clone()) };
        assert_eq!(c.answer(open(), 0), Answer::Done);
        assert!(c.status(0).maintenance && c.device().keys == [line.clone()]);
        assert_eq!(c.answer(Ask::SetMode { mode: Mode::Travel }, 1), Answer::Done);
        let status = c.status(1);
        assert!(!status.maintenance && status.doorstep.is_empty() && c.device().keys.is_empty());
        assert_eq!(c.answer(open(), 2), Answer::No { why: No::Traveling });

        let mut c = bench.start(pretend(1));
        assert!(!c.status(0).maintenance && c.device().keys.is_empty(), "also after a new start");
        assert_eq!(c.answer(Ask::SetMode { mode: Mode::Normal }, 1), Answer::Done);
        assert!(c.status(1).maintenance && c.device().keys == [line.clone()], "the same key as before");
        // It can still be closed for good.
        c.answer(Ask::SetMode { mode: Mode::Travel }, 2);
        assert_eq!(c.answer(Ask::Maintenance { key: None }, 3), Answer::Done);
        c.answer(Ask::SetMode { mode: Mode::Recovery }, 4);
        assert!(!c.status(4).maintenance && c.device().keys.is_empty());
    }

    #[test]
    fn the_dashboard_has_things_written_down_in_fixed_words() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        for what in [Happened::NewPassword, Happened::NewCodes, Happened::CodeUsed(7), Happened::Guessing] {
            let sent = serde_json::to_string(&Ask::Happened { what }).unwrap();
            assert_eq!(c.answer(serde_json::from_str(&sent).unwrap(), 0), Answer::Done, "{sent}");
        }
        let last = &c.log.entries()[c.log.entries().len() - 4..];
        assert_eq!(last.iter().map(|e| e.bad).collect::<Vec<_>>(), [false, false, false, true]);
        assert!(last[2].text.ends_with("Codes left: 7."));
        assert!(serde_json::from_str::<Ask>(r#"{"ask":"happened","what":"<b>anything</b>"}"#).is_err());
    }

    #[test]
    fn a_card_is_only_erased_when_the_owner_means_it() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        let Answer::Spares(view) = c.answer(Ask::Spares, 0) else { panic!() };
        let [used, known, small] = &view.drives[..] else { panic!() };
        let mut make = |drive: &spare::Drive, typed: &str| {
            let order = spare::Order { at: drive.at.clone(), size: drive.size };
            c.answer(Ask::MakeSpare { order, typed: typed.into() }, 1)
        };
        let no = |why| Answer::No { why };
        for word in ["", "ERASE", "ERASE 63 GB", "yes"] {
            assert_eq!(make(used, word), no(No::Typed));
        }
        assert_eq!(make(small, "ERASE 8 GB"), no(No::TooSmall));
        // Another card in the same reader.
        assert_eq!(make(&spare::Drive { size: used.size + 512, ..used.clone() }, "ERASE 64 GB"), no(No::Drive));
        assert_eq!(make(&spare::Drive { at: "sdz".into(), ..used.clone() }, "ERASE 64 GB"), no(No::Drive));
        assert_eq!(make(used, " erase 64 gb "), Answer::Done);
        // One at a time.
        assert_eq!(make(known, ""), no(No::Busy));
        assert_eq!(c.answer(Ask::StopSpare, 2), Answer::Done);
        let Answer::Spares(view) = c.answer(Ask::Spares, 3) else { panic!() };
        assert_eq!(view.making.unwrap().end, Some(spare::End::Stopped));
        // Nothing is lost by bringing a spare up to date, so nothing is typed.
        let order = spare::Order { at: known.at.clone(), size: known.size };
        assert_eq!(c.answer(Ask::MakeSpare { order, typed: String::new() }, 4), Answer::Done);
    }

    #[test]
    fn a_card_that_cannot_be_written_is_left_alone() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        c.network.system.spares.drives[0].holds = spare::Holds::Locked;
        let drive = c.network.system.spares.drives[0].clone();
        let order = spare::Order { at: drive.at.clone(), size: drive.size };
        let typed = drive.typed().unwrap();
        assert_eq!(c.answer(Ask::MakeSpare { order, typed }, 1), Answer::No { why: No::Drive });
    }

    #[test]
    fn every_part_can_ask_for_its_own_things_only() {
        let asks = [
            Ask::Status,
            Ask::CloseGuests,
            Ask::Power { to: Power::Restart },
            Ask::NewCode,
            Ask::UseCode { code: Secret("x".into()) },
            Ask::SetMode { mode: Mode::Travel },
            Ask::PrivateWifi { key: Psk::from_password("long enough", Zone::Owner).unwrap(), wait: false },
            Ask::Maintenance { key: None },
            Ask::TakeUpdate,
            Ask::SetClock { seconds: 0 },
            Ask::Spares,
            Ask::Happened { what: Happened::NewCodes },
        ];
        let may = |who: Caller| asks.iter().map(|ask| u8::from(who.may(ask))).collect::<Vec<_>>();
        assert_eq!(may(Caller::Device), [1; 12]);
        assert_eq!(may(Caller::Dashboard), [1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
        assert_eq!(may(Caller::Screen), [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(may(Caller::Radio), [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(
            may(Caller::Link),
            [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            "not even the status, which has the guests' password"
        );
        assert!(Caller::Link.may(&Ask::Brief) && !Caller::Link.may(&Ask::Power { to: Power::Off }));
    }

    #[test]
    fn bad_requests_change_nothing() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        let cases = [
            (opening(None), No::Confirm),
            (opening(Some("short")), No::GuestKey),
            (Opening { minutes: Some(7), ..opening(Some("long enough")) }, No::Minutes),
            (Opening { minutes: None, ..opening(Some("long enough")) }, No::End),
        ];
        for (bad, why) in cases {
            assert_eq!(c.answer(Ask::OpenGuests(bad), 0), Answer::No { why });
        }
        let s = c.status(0);
        assert!(s.network.owner && s.network.guest.is_none() && s.guest_password.is_none());
    }

    #[test]
    fn a_wifi_password_that_fails_is_taken_back() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        let calls = c.network.system.calls;
        c.network.system.fail = (calls + 1..calls + 4).collect();
        let answer = c.answer(Ask::PrivateWifi { key: key("a new private password"), wait: false }, 0);
        assert_eq!(answer, Answer::No { why: No::WifiFailed });
        // Even the way back failed at first. The hub keeps trying.
        assert!(c.network.system.on.is_empty());
        (1..4).for_each(|now| c.tick(now));
        assert_eq!(c.network.system.on[0].security, Security::Password(key("a private password")));
        let c = bench.start(pretend(1));
        assert_eq!(c.network.system.on[0].security, Security::Password(key("a private password")));
    }

    #[test]
    fn the_clock_never_goes_back() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        assert_eq!(c.status(0).clock, Clock::Unchecked);
        for wrong in [0, EARLIEST - 1, LATEST] {
            assert_eq!(c.answer(Ask::SetClock { seconds: wrong }, 0), Answer::No { why: No::Clock });
        }
        assert_eq!(c.answer(Ask::SetClock { seconds: TODAY + 500 }, 0), Answer::Done);
        assert_eq!((c.device().time(), c.status(0).clock), (TODAY + 500, Clock::Owner));

        // After a power cut a Pi without a clock chip wakes up in the past.
        let past = Pretend { time: Some(1_700_000_000), ..Pretend::with_radios(1) };
        let mut c = bench.start(past.clone());
        assert_eq!((c.device().time(), c.status(0).clock), (TODAY + 500, Clock::Unchecked));
        // A clock battery that was empty is no better than none.
        let chip = |time| Pretend { keeper: Timekeeper { chip: Some(time), internet: false }, ..past.clone() };
        for wrong in [1_700_000_000, TODAY + 499, LATEST] {
            let mut c = bench.start(chip(wrong));
            assert_eq!((c.device().time(), c.status(0).clock), (TODAY + 500, Clock::Unchecked));
        }
        let mut c = bench.start(chip(TODAY + 9000));
        assert_eq!((c.device().time(), c.status(0).clock), (TODAY + 9000, Clock::Chip));
        // The chip can turn up late, and the owner's time goes into it.
        let mut c = bench.start(past);
        c.network.system.keeper.chip = Some(TODAY + 9000);
        c.tick(LOOK_EVERY);
        assert_eq!((c.device().time(), c.status(0).clock), (TODAY + 9000, Clock::Chip));
        assert_eq!(c.answer(Ask::SetClock { seconds: TODAY + 9500 }, 0), Answer::Done);
        assert_eq!((c.device().timekeeper().chip, c.status(0).clock), (Some(TODAY + 9500), Clock::Owner));
        c.network.system.keeper.chip = Some(TODAY + 9900);
        c.tick(LOOK_EVERY * 2);
        assert_eq!(c.device().time(), TODAY + 9500, "the chip doesn't overrule the owner");
        // The time from the internet wins, also when it arrives later.
        let mut c = bench.start(pretend(1));
        c.network.system.keeper.internet = true;
        c.tick(LOOK_EVERY);
        assert_eq!(c.status(0).clock, Clock::Internet);
        assert_eq!(c.answer(Ask::SetClock { seconds: TODAY + HOUR * 9 }, 0), Answer::Done);
        assert_eq!(c.device().time(), TODAY + 9500, "a phone doesn't overrule it");
    }

    #[test]
    fn the_time_is_written_down_once_an_hour() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        for minute in 0..300 {
            c.network.system.time = Some(TODAY + 60 * minute);
            c.tick(60 * minute as u64);
        }
        let past = Pretend { time: Some(0), ..Pretend::with_radios(1) };
        let woke = bench.start(past).device().time();
        assert!((TODAY + 60 * 299 - HOUR..=TODAY + 60 * 299).contains(&woke), "{}", woke - TODAY);
    }

    #[test]
    fn an_update_has_to_prove_itself() {
        use ed25519_dalek::SigningKey;
        let bench = Bench::new();
        let key = SigningKey::from_bytes(&[7; 32]);
        let dir = bench.dir.path().join("system");
        std::fs::create_dir(&dir).unwrap();
        let start = |device: Pretend, running: Option<&str>| {
            let setup = Setup {
                layers: Some(Layers::new(&dir, "card-1", running.map(str::to_string))),
                signer: Some(key.verifying_key()),
                ..Setup::without_updates(bench.dir.path())
            };
            Controller::start(device, setup, 0)
        };
        let mut c = start(pretend(1), None);
        assert_eq!(c.answer(Ask::TakeUpdate, 0), Answer::No { why: No::Update(Refused::NotAnUpdate) });
        let mut file = std::fs::File::create(bench.dir.path().join("incoming")).unwrap();
        crate::update::make(b"new", "2.0.1", "card-1", "News", &key, &mut file).unwrap();
        c.health.battery = Some(Battery { percent: 19, charging: false });
        assert_eq!(c.answer(Ask::TakeUpdate, 0), Answer::No { why: No::Battery });
        assert_eq!(c.status(0).updates.unwrap().waiting, None);
        c.health.battery = Some(Battery { percent: 19, charging: true });
        assert_eq!(c.answer(Ask::TakeUpdate, 0), Answer::Done);
        let updates = c.status(0).updates.unwrap();
        assert_eq!((updates.waiting.as_deref(), updates.news.as_deref()), (Some("2.0.1"), Some("News")));

        // The first start of the update: the dashboard doesn't run.
        let broken = pretend(1);
        broken.health.lock().unwrap().stopped = vec!["The dashboard".into()];
        let mut c = start(broken, Some("2.0.1"));
        (0..GIVE_UP).step_by(10).for_each(|now| c.tick(now));
        assert!(c.status(0).updates.unwrap().on_trial && c.network.system.went.is_none());
        c.tick(GIVE_UP + LOOK_EVERY);
        assert_eq!(c.network.system.went, Some(Power::Restart));

        // The second start: a short trouble at first, then all is well.
        let mut c = start(pretend(1), Some("2.0.1"));
        c.network.system.health.lock().unwrap().stopped = vec!["The dashboard".into()];
        c.tick(100);
        c.network.system.health.lock().unwrap().stopped.clear();
        c.tick(140);
        c.tick(200);
        assert!(c.status(0).updates.unwrap().on_trial);
        c.tick(260);
        assert_eq!(c.status(0).updates.unwrap(), Updates { running: Some("2.0.1".into()), ..Updates::default() });
        assert_eq!(c.answer(Ask::GoBack, 300), Answer::Done);
        assert_eq!(bench.ready(1).answer(Ask::GoBack, 0), Answer::No { why: No::NoUpdates });
    }


    #[test]
    fn failed_distinct_update_keeps_waiting_status_until_successful_retry() {
        use ed25519_dalek::SigningKey;
        let bench = Bench::new();
        let key = SigningKey::from_bytes(&[7; 32]);
        let dir = bench.dir.path().join("system");
        std::fs::create_dir(&dir).unwrap();
        let file = |version, layer: &[u8], news| {
            let mut bytes = Vec::new();
            crate::update::make(layer, version, "card-1", news, &key, &mut bytes).unwrap();
            bytes
        };
        let public = key.verifying_key();
        Layers::new(&dir, "card-1", None).install(&file("2.0.1", b"known good", "Current")[..], &public).unwrap();
        let current = Layers::new(&dir, "card-1", Some("2.0.1".into()));
        current.all_is_well().unwrap();
        current.install(&file("2.0.2", b"queued", "Previous trial")[..], &public).unwrap();
        let setup = Setup {
            layers: Some(current),
            signer: Some(public),
            ..Setup::without_updates(bench.dir.path())
        };
        let mut c = Controller::start(pretend(1), setup, 0);
        c.health.battery = Some(Battery { percent: 100, charging: true });
        let incoming = bench.dir.path().join("incoming");
        std::fs::write(&incoming, file("2.0.3", b"replacement", "New trial")).unwrap();
        let blocked = dir.join(".next.new");
        std::fs::create_dir(&blocked).unwrap();

        assert_eq!(c.status(0).updates.unwrap().waiting.as_deref(), Some("2.0.2"));
        assert_eq!(c.answer(Ask::TakeUpdate, 0), Answer::No { why: No::Update(Refused::Save) });
        let waiting = c.status(0).updates.unwrap();
        assert_eq!(waiting.waiting.as_deref(), Some("2.0.2"));
        assert_eq!(waiting.news.as_deref(), Some("Previous trial"));
        assert_eq!(waiting.running.as_deref(), Some("2.0.1"));
        assert_eq!(std::fs::read(dir.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(std::fs::read(dir.join("next")).unwrap(), b"2.0.2 0\n");
        assert_eq!(std::fs::read(dir.join("2.0.1.layer")).unwrap(), b"known good");
        assert_eq!(std::fs::read(dir.join("2.0.2.layer")).unwrap(), b"queued");

        std::fs::remove_dir(blocked).unwrap();
        assert_eq!(c.answer(Ask::TakeUpdate, 1), Answer::Done);
        let waiting = c.status(1).updates.unwrap();
        assert_eq!(waiting.waiting.as_deref(), Some("2.0.3"));
        assert_eq!(waiting.news.as_deref(), Some("New trial"));
        assert_eq!(waiting.running.as_deref(), Some("2.0.1"));
        assert_eq!(std::fs::read(dir.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(std::fs::read(dir.join("next")).unwrap(), b"2.0.3 0\n");
        assert_eq!(std::fs::read(dir.join("2.0.1.layer")).unwrap(), b"known good");
        assert_eq!(std::fs::read(dir.join("2.0.2.layer")).unwrap(), b"queued");
    }

    /// While the hub starts, the other parts come one after the other.
    #[test]
    fn a_part_that_has_come_is_not_called_missing_for_long() {
        let bench = Bench::new();
        let mut c = bench.start(pretend(1));
        let missing = |c: &mut Controller<Pretend>, names: &[&str]| {
            c.network.system.health.lock().unwrap().stopped = names.iter().map(|n| n.to_string()).collect();
        };
        missing(&mut c, &["The dashboard", "The guest page"]);
        c.tick(LOOK_EVERY);
        assert_eq!(c.status(0).health.stopped.len(), 2);
        missing(&mut c, &["The guest page"]);
        c.tick(LOOK_EVERY + LOOK_SOON);
        assert_eq!(c.status(0).health.stopped, ["The guest page"]);
        missing(&mut c, &[]);
        c.tick(LOOK_EVERY + LOOK_SOON + 1);
        assert_eq!(c.status(0).health.stopped, ["The guest page"], "not with every step");
        c.tick(LOOK_EVERY + LOOK_SOON * 2);
        assert!(c.status(0).health.stopped.is_empty());

        // Something that stays broken isn't worth more power than the rest.
        missing(&mut c, &["The dashboard"]);
        c.tick(GIVE_UP);
        missing(&mut c, &[]);
        c.tick(GIVE_UP + LOOK_SOON * 2);
        assert_eq!(c.status(0).health.stopped, ["The dashboard"]);
        c.tick(GIVE_UP + LOOK_EVERY);
        assert!(c.status(0).health.stopped.is_empty());
    }

    fn log(c: &mut Controller<Pretend>) -> Vec<logbook::Entry> {
        let Answer::Logbook { entries } = c.answer(Ask::Logbook, 0) else { panic!() };
        entries
    }

    #[test]
    fn the_logbook_tells_the_day() {
        let bench = Bench::new();
        let start = |id: &str, cut, device| {
            let start = Some(logbook::Start { id: id.into(), cut, data: "good".into() });
            Controller::start(device, Setup { start, ..Setup::without_updates(bench.dir.path()) }, 0)
        };
        let mut c = start("a", false, pretend(1));
        c.answer(Ask::PrivateWifi { key: key("private password"), wait: false }, 1);
        c.answer(Ask::OpenGuests(opening(Some("blue-lamp-42"))), 2);
        c.answer(Ask::CloseGuests, 3);
        c.answer(Ask::CloseGuests, 4);
        // The clock was an hour and a half slow.
        assert_eq!(c.answer(Ask::SetClock { seconds: TODAY + 5400 }, 5), Answer::Done);
        c.network.system.health.lock().unwrap().supply = Some(Supply::WasLow);
        c.network.system.falls = vec![("The dashboard".into(), 1), ("The text screen".into(), 0)];
        [310, 320, 620, 930].into_iter().for_each(|now| c.tick(now));
        c.answer(Ask::Power { to: Power::Restart }, 940);
        let entries = log(&mut c);
        let texts: Vec<&str> = entries.iter().map(|e| e.text.as_str()).collect();
        assert_eq!(
            texts,
            [
                "The hub started for the first time.",
                "The password of the private Wi-Fi was changed.",
                "Guest Wi-Fi was turned on for people with its password, for 30 minutes.",
                "Guest Wi-Fi was turned off.",
                "The power supply was too weak. Use a shorter cable or a stronger supply.",
                "The dashboard stopped and was started again.",
            ]
        );
        assert!(entries.iter().all(|e| e.at >= TODAY + 5390 && e.sure && e.times == 1), "{entries:?}");
        assert_eq!(entries[5].detail, "The dashboard says goodbye to (address)");
        assert!(entries[5].bad && !entries[3].bad);

        // The next start knows that it was told to, and the one after it doesn't.
        let later = Pretend { time: Some(TODAY + 9000), ..Pretend::with_radios(1) };
        let mut c = start("b", true, later.clone());
        assert_eq!(log(&mut c)[6].text, "The hub started again, as it was told to.");
        let mut c = start("c", true, later);
        let last = &log(&mut c)[7];
        assert!(last.text.contains("after a power cut") && last.seen() == Some(TODAY + 9000), "{last:?}");
        let Answer::Facts { text } = c.answer(Ask::Facts, 0) else { panic!() };
        assert!(text.contains("eth0 (address)"));
        let saved = std::fs::read_to_string(bench.dir.path().join("logbook.json")).unwrap();
        assert!(!saved.contains("blue-lamp") && !saved.contains("private password"));
    }

    #[test]
    fn a_hub_without_wifi_starts_again() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        c.answer(Ask::PrivateWifi { key: key("private password"), wait: false }, 0);
        c.tick(30);
        c.network.system.radios.clear();
        c.network.system.on.clear();
        // Something that nobody would want to begin again.
        c.network.system.spares.making = Some(spare::Making::begin("card", 1));
        (40..1000).step_by(3).for_each(|now| c.tick(now));
        assert!(c.network.system.revived > 1 && c.network.system.went.is_none());
        c.network.system.spares.making = None;
        (1000..1900).step_by(3).for_each(|now| c.tick(now));
        assert_eq!(c.network.system.went, Some(Power::Restart));
        let entries = log(&mut c);
        assert!(entries.iter().any(|e| e.text.contains("turned its radio off and on") && e.times > 1), "{entries:?}");
        assert!(entries.last().unwrap().text.contains("for ten minutes"), "{entries:?}");
    }

    #[test]
    fn a_new_card_brings_its_first_settings() {
        let bench = Bench::new();
        let line = format!("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA{}", "x".repeat(44));
        let first = FirstDevice { private_wifi: Some(key("from the card")), maintenance: vec![line.clone()] };
        let start = || {
            let setup = Setup { first: first.clone(), ..Setup::without_updates(bench.dir.path()) };
            Controller::start(pretend(1), setup, 0)
        };
        let mut c = start();
        assert_eq!(c.network.system.on[0].security, Security::Password(key("from the card")));
        assert_eq!((c.network.system.keys.clone(), c.status(0).maintenance), (vec![line.clone()], true));
        // What the owner changes later wins.
        assert_eq!(c.answer(Ask::PrivateWifi { key: key("chosen later"), wait: false }, 0), Answer::Done);
        assert_eq!(c.answer(Ask::Maintenance { key: None }, 0), Answer::Done);
        let mut c = start();
        assert_eq!(c.network.system.on[0].security, Security::Password(key("chosen later")));
        assert!(c.network.system.keys.is_empty() && !c.status(0).maintenance);
        // A hub that has lost its settings can still be reached.
        for name in ["device.json", ".device.json.before"] {
            std::fs::write(bench.dir.path().join(name), "junk").unwrap();
        }
        let mut c = start();
        assert_eq!(c.network.system.on[0].security, Security::Password(key("from the card")));
        assert!(c.status(0).notes[0].contains("from the first day"));

        for bad in ["", "ssh-ed25519", "command=\"rm\" ssh-ed25519 AAAA", "ssh-ed25519 not*base64", &line[..30]] {
            assert_eq!(c.answer(Ask::Maintenance { key: Some(bad.into()) }, 0), Answer::No { why: No::Key }, "{bad}");
        }
        let long = format!("{line} owner@pc\nssh-rsa other");
        assert_eq!(c.answer(Ask::Maintenance { key: Some(long) }, 0), Answer::Done);
        assert_eq!(c.network.system.keys, [line], "only the key itself is kept");
    }

    #[test]
    fn a_low_battery_saves_power_and_an_empty_one_shuts_down() {
        let bench = Bench::new();
        let mut c = bench.ready(1);
        let mut at = 0;
        let mut look = |c: &mut Controller<Pretend>, percent, charging| {
            c.network.system.health.lock().unwrap().battery = Some(Battery { percent, charging });
            at += LOOK_EVERY;
            c.tick(at);
            (c.saving, c.network.system.saving, c.network.system.went)
        };
        assert_eq!(look(&mut c, 80, false), (false, false, None));
        assert_eq!(look(&mut c, 30, false), (true, true, None));
        assert_eq!(look(&mut c, 45, false), (true, true, None));
        assert_eq!(look(&mut c, 45, true), (false, false, None));
        assert_eq!(look(&mut c, 3, false).2, None, "one bad reading is not enough");
        assert_eq!(look(&mut c, 60, false).2, None);
        look(&mut c, 3, false);
        look(&mut c, 3, false);
        assert_eq!(look(&mut c, 3, false).2, Some(Power::Off));

        let mut c = bench.start(pretend(1));
        assert_eq!(c.answer(Ask::SavePower { saver: Saver::On }, 0), Answer::Done);
        assert!(c.status(0).saving);
        assert!(bench.start(pretend(1)).status(0).saving, "kept after a restart");
        c.answer(Ask::SavePower { saver: Saver::Off }, 0);
        c.network.system.health.lock().unwrap().supply = Some(Supply::Low);
        c.tick(LOOK_EVERY);
        assert!(!c.status(0).saving, "off means off");
    }
}
