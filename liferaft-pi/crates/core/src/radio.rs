//! LoRa radios: which software fits on which board, and the path to changing it.
//!
//! A radio runs either Meshtastic or MeshCore, so changing means replacing the
//! software on it. Done wrong, that can lose its keys and settings or leave it
//! dead. The rules here can't be skipped by the rest of the program: whatever
//! writes to a radio asks for a [`Permit`], and the only way to get one is to
//! pass every check below, in order, with the owner typing the words. Life
//! Raft never starts a change by itself.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Firmware {
    Meshtastic,
    MeshCore,
}

impl Firmware {
    pub const ALL: [Firmware; 2] = [Firmware::Meshtastic, Firmware::MeshCore];

    pub fn name(self) -> &'static str {
        match self {
            Firmware::Meshtastic => "Meshtastic",
            Firmware::MeshCore => "MeshCore",
        }
    }
}

/// What a radio is for. Meshtastic has one program for everything, and
/// MeshCore has one for each of these.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Role {
    Node,
    CompanionUsb,
    CompanionBluetooth,
    Repeater,
    RoomServer,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Chip {
    Esp32,
    Esp32s3,
    Esp32c3,
    Esp32c6,
    Nrf52840,
    Rp2040,
    Rp2350,
}

/// How a chip takes new software over USB.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Way {
    /// A loader inside the chip reads and writes all of its memory. A complete
    /// copy is possible, and also going back to it.
    Loader,
    /// It shows up as a small drive that takes files. Not everything can be
    /// read back, so the settings are saved over the serial line before.
    Drive,
}

impl Chip {
    pub const ALL: [Chip; 7] =
        [Chip::Esp32, Chip::Esp32s3, Chip::Esp32c3, Chip::Esp32c6, Chip::Nrf52840, Chip::Rp2040, Chip::Rp2350];

    pub fn name(self) -> &'static str {
        match self {
            Chip::Esp32 => "ESP32",
            Chip::Esp32s3 => "ESP32-S3",
            Chip::Esp32c3 => "ESP32-C3",
            Chip::Esp32c6 => "ESP32-C6",
            Chip::Nrf52840 => "nRF52840",
            Chip::Rp2040 => "RP2040",
            Chip::Rp2350 => "RP2350",
        }
    }

    pub fn way(self) -> Way {
        match self {
            Chip::Esp32 | Chip::Esp32s3 | Chip::Esp32c3 | Chip::Esp32c6 => Way::Loader,
            Chip::Nrf52840 | Chip::Rp2040 | Chip::Rp2350 => Way::Drive,
        }
    }

    /// The number in a UF2 file that says which chip it is for.
    pub fn family(self) -> Option<u32> {
        match self {
            Chip::Nrf52840 => Some(0xADA5_2840),
            Chip::Rp2040 => Some(0xE48B_FF56),
            Chip::Rp2350 => Some(0xE48B_FF59),
            _ => None,
        }
    }
}

/// One file and the place in the radio's memory where it belongs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Part {
    pub at: u32,
    pub file: String,
    pub bytes: u64,
    pub sha256: String,
}

/// Software for one board.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Image {
    pub key: String,
    pub board: String,
    pub firmware: Firmware,
    pub version: String,
    pub role: Role,
    /// What the project itself calls this board.
    pub env: String,
    /// Such as " with touch screen", when there are several for one board.
    #[serde(default)]
    pub look: String,
    /// Still cared for by the project.
    #[serde(default)]
    pub supported: bool,
    pub chip: Chip,
    /// The memory it needs, where that is known.
    #[serde(default)]
    pub flash: Option<u64>,
    /// The maker's radio software that has to be on an nRF52840 already.
    #[serde(default)]
    pub soft_device: Option<String>,
    pub parts: Vec<Part>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Board {
    pub name: String,
    #[serde(default)]
    pub note: Option<String>,
    /// Megabytes of extra memory in the chip, where this tells two boards apart.
    #[serde(default)]
    pub psram: Option<u32>,
    pub chip: Chip,
}

/// Clears out what other software has left behind.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Erase {
    pub chip: Chip,
    pub soft_device: String,
    pub parts: Vec<Part>,
}

/// All software for radios that this hub has. `tools/make_firmware.py` makes it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Library {
    what: String,
    pub boards: BTreeMap<String, Board>,
    pub images: Vec<Image>,
    pub erase: Vec<Erase>,
    #[serde(skip)]
    folder: PathBuf,
}

const WHAT: &str = "Life Raft firmware 1";

/// Something the library says that can't be right.
fn plain_file(name: &str) -> bool {
    let Some(name) = name.strip_prefix("files/") else { return false };
    let ok = |b: u8| b.is_ascii_alphanumeric() || b == b'.';
    !name.is_empty() && !name.starts_with('.') && name.bytes().all(ok)
}

impl Library {
    pub fn open(folder: &Path) -> Result<Library, String> {
        let text =
            std::fs::read(folder.join("index.json")).map_err(|e| format!("the radio software is missing: {e}"))?;
        let mut library: Library = serde_json::from_slice(&text).map_err(|e| e.to_string())?;
        library.folder = folder.into();
        library.check()?;
        Ok(library)
    }

    fn check(&self) -> Result<(), String> {
        if self.what != WHAT {
            return Err("this isn't a list of radio software".into());
        }
        let mut keys = BTreeSet::new();
        for image in &self.images {
            let board =
                self.boards.get(&image.board).ok_or(format!("{} is for a board that isn't listed", image.key))?;
            if board.chip != image.chip || image.parts.is_empty() {
                return Err(format!("{} doesn't fit its board", image.key));
            }
            if !keys.insert(&image.key) {
                return Err(format!("{} is there twice", image.key));
            }
        }
        let erase = self.erase.iter().flat_map(|e| &e.parts);
        match self.images.iter().flat_map(|i| &i.parts).chain(erase).find(|p| !plain_file(&p.file)) {
            Some(part) => Err(format!("{:?} is no name for a file", part.file)),
            None => Ok(()),
        }
    }

    pub fn image(&self, key: &str) -> Option<&Image> {
        self.images.iter().find(|i| i.key == key)
    }

    /// Reads one file and makes sure that it is still the one that was put in.
    pub fn read(&self, part: &Part) -> Result<Vec<u8>, Stop> {
        let bytes = std::fs::read(self.folder.join(&part.file)).map_err(|_| Stop::DamagedFile)?;
        if intact(part.bytes, &part.sha256, &bytes) { Ok(bytes) } else { Err(Stop::DamagedFile) }
    }

    /// Only the first bytes of a file, without a check. For recognising it.
    pub fn start_of(&self, part: &Part, bytes: usize) -> Option<Vec<u8>> {
        use std::io::Read;
        let mut start = Vec::new();
        std::fs::File::open(self.folder.join(&part.file)).ok()?.take(bytes as u64).read_to_end(&mut start).ok()?;
        Some(start)
    }

    /// The boards that a radio could be, the likely ones first.
    pub fn boards(&self, found: &Found) -> Vec<Choice> {
        self.choices(found.running.as_ref(), |key, board| self.fits(key, board, found))
    }

    /// The boards for a radio whose chip isn't known yet. What takes its
    /// software one way is never a board of the other kind.
    pub fn any_boards(&self, way: Option<Way>, running: Option<&Running>) -> Vec<Choice> {
        self.choices(running, |_, board| way.is_none_or(|w| board.chip.way() == w))
    }

    fn choices(&self, running: Option<&Running>, fits: impl Fn(&str, &Board) -> bool) -> Vec<Choice> {
        let sure = running.and_then(|r| self.named(r));
        let likely = if sure.is_some() { None } else { running.and_then(|r| self.alike(r)) };
        let hint = |key: &str| match key {
            _ if sure.as_deref() == Some(key) => Hint::Sure,
            _ if likely.as_deref() == Some(key) => Hint::Likely,
            _ => Hint::None,
        };
        let choice = |(key, board): (&String, &Board)| Choice {
            key: key.clone(),
            name: board.name.clone(),
            note: board.note.clone(),
            chip: board.chip,
            hint: hint(key),
        };
        let mut choices: Vec<_> = self.boards.iter().filter(|(key, board)| fits(key, board)).map(choice).collect();
        choices.sort_by_cached_key(|c| (c.hint, c.name.to_lowercase()));
        choices
    }

    /// The board that the software on the radio was made for.
    pub fn named(&self, running: &Running) -> Option<String> {
        let env = running.env.as_deref()?;
        let same = |i: &&Image| i.firmware == running.firmware && i.env.eq_ignore_ascii_case(env);
        self.images.iter().find(same).map(|i| i.board.clone())
    }

    /// MeshCore only says what people call the board. That is close to a name
    /// from the list, and only good enough for a hint.
    fn alike(&self, running: &Running) -> Option<String> {
        let plain = |t: &str| t.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_lowercase();
        let said = plain(running.board.as_deref()?);
        let same = self.images.iter().filter(|i| i.firmware == running.firmware);
        let near =
            same.filter_map(|i| Some((plain(&i.env), i)).filter(|(env, _)| env.len() >= 5 && said.contains(env)));
        near.max_by_key(|(env, _)| env.len()).map(|(_, i)| i.board.clone())
    }

    fn fits(&self, key: &str, board: &Board, found: &Found) -> bool {
        board.chip == found.chip
            && board.psram.is_none_or(|need| found.psram.is_none_or(|has| has == need))
            && self.images.iter().any(|i| i.board == key && i.fits(found))
    }

    /// What can be put on this board, Meshtastic first.
    pub fn images_for<'a>(&'a self, board: &'a str, found: &'a Found) -> impl Iterator<Item = &'a Image> {
        self.images.iter().filter(move |i| i.board == board && i.fits(found))
    }

    /// The file that clears out this chip. The wrong one would damage the
    /// maker's radio software on it, so there is no "close enough".
    pub fn erase(&self, chip: Chip, soft_device: &str) -> Option<&Erase> {
        self.erase.iter().find(|e| e.chip == chip && e.soft_device == soft_device)
    }
}

impl Image {
    fn fits(&self, found: &Found) -> bool {
        self.chip == found.chip
            && self.flash.is_none_or(|need| found.flash.is_none_or(|has| need <= has))
            && match (&self.soft_device, &found.soft_device) {
                (Some(need), Some(has)) => need == has,
                _ => true,
            }
    }

    pub fn bytes(&self) -> u64 {
        self.parts.iter().map(|p| p.bytes).sum()
    }
}

/// A board to pick.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choice {
    pub key: String,
    pub name: String,
    pub note: Option<String>,
    pub chip: Chip,
    pub hint: Hint,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Hint {
    /// The software on the radio was made for this one.
    Sure,
    /// It calls itself something like this.
    Likely,
    None,
}

/// What runs on a radio, in its own words.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Running {
    pub firmware: Firmware,
    pub version: String,
    /// The name that Meshtastic was built for.
    #[serde(default)]
    pub env: Option<String>,
    #[serde(default)]
    pub role: Option<Role>,
    /// What the software calls the board, for people to read.
    #[serde(default)]
    pub board: Option<String>,
}

/// What is known about a radio that is plugged in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Found {
    /// A number that only this radio has, from its chip or from USB.
    pub id: String,
    pub chip: Chip,
    #[serde(default)]
    pub flash: Option<u64>,
    /// Megabytes of extra memory in the chip.
    #[serde(default)]
    pub psram: Option<u32>,
    #[serde(default)]
    pub soft_device: Option<String>,
    #[serde(default)]
    pub running: Option<Running>,
}

/// The loader and the program of an nRF52840 write the same number in
/// different orders. This picks one of them, so that both give the same.
pub fn one_number(serial: &str) -> String {
    let text: String = serial.trim().chars().filter(|c| !c.is_control()).take(64).collect();
    if text.len() != 16 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return text;
    }
    let text = text.to_ascii_uppercase();
    let mut all = vec![text.clone()];
    let halves = |t: &str| format!("{}{}", &t[8..], &t[..8]);
    let backwards = |t: &str| t.chars().rev().collect::<String>();
    let pairs = |t: &str| t.as_bytes().chunks(2).flat_map(|p| [p[1] as char, p[0] as char]).collect::<String>();
    for change in [&halves as &dyn Fn(&str) -> String, &backwards, &pairs] {
        let more: Vec<_> = all.iter().map(|t| change(t)).collect();
        all.extend(more);
    }
    all.into_iter().min().unwrap_or(text)
}

/// Why a change can't go ahead.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Stop {
    /// The board the owner picked doesn't fit the chip.
    WrongBoard,
    /// The software is for another board or chip.
    WrongFirmware,
    /// The memory of this radio is too small for it.
    TooSmall,
    /// The maker's radio software on the chip is of another version. Changing
    /// that needs a tool that Life Raft doesn't have.
    SoftDevice,
    /// The file changed since it was added, or is incomplete.
    DamagedFile,
    /// The copy is incomplete, or two readings differ.
    BadCopy,
    /// The settings can't be read, and the owner hasn't said that they may go.
    SettingsMissing,
    /// Nothing here could bring back what is on it now.
    NoWayBack,
    /// The copy is from another radio.
    OtherRadio,
    /// A different radio is plugged in now.
    RadioChanged,
    /// Its chip and memory have to be looked at first.
    LookFirst,
    /// The words were not typed exactly.
    NotConfirmed,
}

impl Stop {
    pub const ALL: [Stop; 12] = [
        Stop::WrongBoard,
        Stop::WrongFirmware,
        Stop::TooSmall,
        Stop::SoftDevice,
        Stop::DamagedFile,
        Stop::BadCopy,
        Stop::SettingsMissing,
        Stop::NoWayBack,
        Stop::OtherRadio,
        Stop::RadioChanged,
        Stop::LookFirst,
        Stop::NotConfirmed,
    ];
}

fn intact(bytes: u64, sha256: &str, data: &[u8]) -> bool {
    use sha2::{Digest, Sha256};
    data.len() as u64 == bytes && crate::hex(&Sha256::digest(data)) == sha256
}

/// A file with something that was read from a radio.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Saved {
    pub file: String,
    pub bytes: u64,
    pub sha256: String,
    /// The same value throughout: there was nothing on it, or the chip refuses
    /// to be read.
    #[serde(default)]
    pub blank: bool,
}

/// Everything that was saved from a radio at one time.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Kept {
    pub key: String,
    /// Seconds since 1970, as far as the hub knew.
    pub made: i64,
    /// What the radio calls itself.
    pub name: Option<String>,
    pub found: Found,
    /// The whole memory, only for chips with a loader.
    #[serde(default)]
    pub memory: Option<Saved>,
    /// The program without the settings, from the drive.
    #[serde(default)]
    pub program: Option<Saved>,
    /// Keys, channels, contacts and choices.
    #[serde(default)]
    pub settings: Option<Saved>,
}

/// Where the new content of a radio comes from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Source {
    Library(Image),
    /// Back to how it was.
    Copy(Box<Kept>),
}

impl Source {
    /// Written over the wrong version of the maker's radio software, an
    /// nRF52840 would never start again.
    fn fits_on(&self, found: &Found) -> Result<(), Stop> {
        let need = match self {
            Source::Library(image) => &image.soft_device,
            Source::Copy(kept) => &kept.found.soft_device,
        };
        let fits = found.chip != Chip::Nrf52840 || (need.is_some() && *need == found.soft_device);
        if fits { Ok(()) } else { Err(Stop::SoftDevice) }
    }
}

/// Step 1: the software fits this radio. Nothing has changed yet.
#[derive(Clone, Debug)]
pub struct Plan {
    found: Found,
    source: Source,
    /// The other project's files are on it.
    clears: bool,
}

impl Plan {
    /// The owner has picked a board and software for it.
    pub fn new(library: &Library, found: &Found, board: &str, image: &str) -> Result<Plan, Stop> {
        if !library.boards(found).iter().any(|c| c.key == board) {
            // A chip that fits, but with too little memory or the wrong
            // software below, deserves the real reason.
            let same = library.boards.get(board).is_some_and(|b| {
                b.chip == found.chip && b.psram.is_none_or(|need| found.psram.is_none_or(|has| has == need))
            });
            if !same {
                return Err(Stop::WrongBoard);
            }
        }
        let image =
            library.image(image).filter(|i| i.board == board && i.chip == found.chip).ok_or(Stop::WrongFirmware)?;
        match (found.chip.way(), image.flash.zip(found.flash)) {
            (Way::Loader, None) => return Err(Stop::LookFirst),
            (_, Some((need, has))) if need > has => return Err(Stop::TooSmall),
            _ => {}
        }
        let source = Source::Library(image.clone());
        // Only the radio's drive tells which software of the maker is on it.
        // Without that, it is checked before anything is written.
        if found.soft_device.is_some() {
            source.fits_on(found)?;
        }
        // Settings of the other project would only be in the way. Chips with a
        // loader are always cleared, the others need a file of their own.
        let clears = found.running.as_ref().is_none_or(|r| r.firmware != image.firmware);
        Ok(Plan { found: found.clone(), source, clears })
    }

    /// The owner wants back what was saved before.
    pub fn back(found: &Found, kept: &Kept) -> Result<Plan, Stop> {
        if kept.found.id != found.id {
            return Err(Stop::OtherRadio);
        }
        if kept.found.chip != found.chip {
            return Err(Stop::RadioChanged);
        }
        let source = Source::Copy(Box::new(kept.clone()));
        match found.chip.way() {
            Way::Loader => {
                let memory = kept.memory.as_ref().filter(|m| !m.blank).ok_or(Stop::NoWayBack)?;
                match found.flash {
                    None => return Err(Stop::LookFirst),
                    Some(size) if size != memory.bytes => return Err(Stop::BadCopy),
                    _ => {}
                }
            }
            Way::Drive if kept.program.is_none() => return Err(Stop::NoWayBack),
            Way::Drive if found.soft_device.is_some() => source.fits_on(found)?,
            Way::Drive => {}
        }
        let firmware = |f: &Found| f.running.as_ref().map(|r| r.firmware);
        let clears = firmware(&kept.found) != firmware(found);
        Ok(Plan { found: found.clone(), source, clears })
    }

    pub fn source(&self) -> &Source {
        &self.source
    }

    pub fn found(&self) -> &Found {
        &self.found
    }

    /// Clears out what is on it before the new software is written.
    pub fn clears(&self) -> bool {
        self.found.chip.way() == Way::Loader || self.clears
    }

    /// What the owner has to type.
    pub fn phrase(&self) -> String {
        match &self.source {
            Source::Copy(_) => "PUT IT BACK".into(),
            Source::Library(image) => {
                let name = image.firmware.name().to_uppercase();
                let switch = self.found.running.as_ref().is_some_and(|r| r.firmware != image.firmware);
                if switch { format!("SWITCH TO {name}") } else { format!("WRITE {name}") }
            }
        }
    }

    /// Step 2: typed by the owner. `lose` is a tick of its own, next to the
    /// words that whatever can't be copied is gone for good.
    pub fn agree(self, typed: &str, lose: bool) -> Result<Agreed, Stop> {
        if typed.split_whitespace().collect::<Vec<_>>().join(" ") != self.phrase() {
            return Err(Stop::NotConfirmed);
        }
        Ok(Agreed { plan: self, lose })
    }
}

/// The owner wants it, and what is on the radio now hasn't been saved yet.
#[derive(Clone, Debug)]
pub struct Agreed {
    plan: Plan,
    lose: bool,
}

impl Agreed {
    pub fn found(&self) -> &Found {
        &self.plan.found
    }

    pub fn source(&self) -> &Source {
        &self.plan.source
    }

    pub fn may_lose(&self) -> bool {
        self.lose
    }

    /// Step 3: there is a way back, and it is still the same radio. Now that
    /// its loader is open, more may be known about it than before.
    pub fn go(self, library: &Library, now: &Found, copy: Option<&Kept>) -> Result<Permit, Stop> {
        let Agreed { plan, lose } = self;
        let old = &plan.found;
        let same_below = old.soft_device.is_none() || old.soft_device == now.soft_device;
        if (&old.id, old.chip, old.flash) != (&now.id, now.chip, now.flash) || !same_below {
            return Err(Stop::RadioChanged);
        }
        plan.source.fits_on(now)?;
        let erase =
            now.soft_device.as_deref().filter(|_| plan.clears).and_then(|s| library.erase(now.chip, s)).cloned();
        let enough = match copy {
            _ if lose => Ok(()),
            None => Err(if plan.found.chip.way() == Way::Loader { Stop::BadCopy } else { Stop::SettingsMissing }),
            Some(kept) if kept.found.id != now.id => Err(Stop::OtherRadio),
            Some(kept) => match plan.found.chip.way() {
                // An empty memory can be written without a copy of nothing.
                Way::Loader => match &kept.memory {
                    Some(memory) if Some(memory.bytes) == now.flash => Ok(()),
                    _ => Err(Stop::BadCopy),
                },
                Way::Drive if kept.settings.is_none() => Err(Stop::SettingsMissing),
                Way::Drive => Ok(()),
            },
        };
        enough.map(|()| Permit { found: now.clone(), source: plan.source, erase })
    }
}

/// Permission to write one thing to one radio, once. It can't be copied or
/// made anywhere else.
#[derive(Debug)]
pub struct Permit {
    found: Found,
    source: Source,
    erase: Option<Erase>,
}

impl Permit {
    pub fn found(&self) -> &Found {
        &self.found
    }

    pub fn source(&self) -> &Source {
        &self.source
    }

    pub fn erase(&self) -> Option<&Erase> {
        self.erase.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn part(at: u32, name: &str, bytes: &[u8]) -> Part {
        Part {
            at,
            file: format!("files/{name}"),
            bytes: bytes.len() as u64,
            sha256: crate::hex(&Sha256::digest(bytes)),
        }
    }

    fn image(board: &str, firmware: Firmware, chip: Chip) -> Image {
        let name = firmware.name().to_lowercase();
        Image {
            key: format!("{name}-{board}"),
            board: board.into(),
            firmware,
            version: "1".into(),
            role: if firmware == Firmware::Meshtastic { Role::Node } else { Role::CompanionUsb },
            env: format!("{name}_{board}"),
            look: String::new(),
            supported: true,
            chip,
            flash: (chip.way() == Way::Loader).then_some(16 << 20),
            soft_device: (chip == Chip::Nrf52840).then(|| "7.3.0".into()),
            parts: vec![part(0, "new.bin", b"new")],
        }
    }

    fn board(name: &str, chip: Chip, psram: Option<u32>) -> (String, Board) {
        (name.into(), Board { name: name.to_uppercase(), note: None, psram, chip })
    }

    /// Two boards that look alike, one of the other kind, and a small one.
    pub fn library() -> Library {
        let boards = [
            board("v4", Chip::Esp32s3, Some(2)),
            board("v4-r8", Chip::Esp32s3, Some(8)),
            board("solar", Chip::Nrf52840, None),
            board("pico", Chip::Rp2040, None),
        ];
        let mut images = Vec::new();
        for (key, board) in &boards {
            images.extend(Firmware::ALL.map(|f| image(key, f, board.chip)));
        }
        let erase = |s: &str| Erase {
            chip: Chip::Nrf52840,
            soft_device: s.into(),
            parts: vec![part(0x26000, "erase.uf2", b"e")],
        };
        Library {
            what: WHAT.into(),
            boards: boards.into(),
            images,
            erase: vec![erase("6.1.1"), erase("7.3.0")],
            folder: PathBuf::new(),
        }
    }

    fn v4() -> Found {
        Found {
            id: "A1".into(),
            chip: Chip::Esp32s3,
            flash: Some(16 << 20),
            psram: Some(2),
            soft_device: None,
            running: Some(Running {
                firmware: Firmware::Meshtastic,
                version: "1".into(),
                env: Some("meshtastic_v4".into()),
                role: None,
                board: None,
            }),
        }
    }

    fn solar() -> Found {
        Found { chip: Chip::Nrf52840, flash: None, psram: None, soft_device: Some("7.3.0".into()), ..v4() }
    }

    fn saved(bytes: u64) -> Saved {
        Saved { file: "memory.bin".into(), bytes, sha256: String::new(), blank: false }
    }

    fn kept(found: Found) -> Kept {
        let loader = found.chip.way() == Way::Loader;
        Kept {
            key: "k".into(),
            made: 0,
            name: None,
            memory: loader.then(|| saved(found.flash.unwrap())),
            program: (!loader).then(|| saved(9)),
            settings: Some(saved(100)),
            found,
        }
    }

    fn plan(found: &Found, board: &str, firmware: &str) -> Result<Plan, Stop> {
        Plan::new(&library(), found, board, &format!("{firmware}-{board}"))
    }

    #[test]
    fn the_whole_path_ends_in_a_permit() {
        let plan = plan(&v4(), "v4", "meshcore").unwrap();
        assert_eq!((plan.phrase().as_str(), plan.clears()), ("SWITCH TO MESHCORE", true));
        let agreed = plan.agree(" SWITCH TO  MESHCORE ", false).unwrap();
        let permit = agreed.go(&library(), &v4(), Some(&kept(v4()))).unwrap();
        assert_eq!(permit.found(), &v4());
        assert!(matches!(permit.source(), Source::Library(i) if i.key == "meshcore-v4"));
    }

    #[test]
    fn the_two_heltec_v4_boards_are_never_mixed_up() {
        let names = |f: &Found| library().boards(f).into_iter().map(|c| (c.key, c.hint)).collect::<Vec<_>>();
        assert_eq!(names(&v4()), [("v4".into(), Hint::Sure)]);
        assert_eq!(plan(&v4(), "v4-r8", "meshcore").unwrap_err(), Stop::WrongBoard);
        // The wrong software is on it. The chip knows better.
        let r8 = Found { psram: Some(8), ..v4() };
        assert_eq!(names(&r8), [("v4-r8".into(), Hint::None)]);
        // Without a look at the chip, both are possible.
        assert_eq!(names(&Found { psram: None, ..v4() }).len(), 2);
        assert_eq!(Plan::new(&library(), &v4(), "v4", "meshcore-v4-r8").unwrap_err(), Stop::WrongFirmware);
    }

    #[test]
    fn boards_of_an_unknown_chip_come_with_a_hint() {
        let said = |board: &str| Running {
            firmware: Firmware::MeshCore,
            version: "v1".into(),
            env: None,
            role: Some(Role::CompanionUsb),
            board: Some(board.into()),
        };
        let drives = library().any_boards(Some(Way::Drive), Some(&said("Seeed MeshCore Solar")));
        let short: Vec<_> = drives.iter().map(|c| (c.key.as_str(), c.hint)).collect();
        assert_eq!(short, [("solar", Hint::Likely), ("pico", Hint::None)]);
        assert_eq!(library().any_boards(Some(Way::Loader), None).len(), 2);
        assert_eq!(library().any_boards(None, Some(&said("Something else"))).len(), 4);
    }

    #[test]
    fn a_number_is_the_same_in_every_order() {
        let number = "0123456789ABCDEF";
        for other in
            ["89ABCDEF01234567", "FEDCBA9876543210", "EFCDAB8967452301", "1032547698badcfe", " 0123456789abcdef\n"]
        {
            assert_eq!(one_number(other), one_number(number), "{other}");
        }
        assert_ne!(one_number("0123456789ABCDEE"), one_number(number));
        assert_eq!(one_number("AA:BB:CC\u{7}"), "AA:BB:CC", "other kinds stay as they are");
    }

    #[test]
    fn another_chip_or_too_little_memory_stops_it() {
        assert_eq!(plan(&v4(), "solar", "meshcore").unwrap_err(), Stop::WrongBoard);
        assert_eq!(Plan::new(&library(), &v4(), "v4", "meshcore-solar").unwrap_err(), Stop::WrongFirmware);
        let small = Found { flash: Some(8 << 20), ..v4() };
        assert_eq!(plan(&small, "v4", "meshcore").unwrap_err(), Stop::TooSmall);
        assert!(library().boards(&small).is_empty());
        assert_eq!(plan(&Found { flash: None, ..v4() }, "v4", "meshcore").unwrap_err(), Stop::LookFirst);
    }

    #[test]
    fn an_nrf52_needs_the_right_software_below() {
        let old = Found { soft_device: Some("6.1.1".into()), ..solar() };
        assert_eq!(plan(&old, "solar", "meshcore").unwrap_err(), Stop::SoftDevice);
        // Before its drive is open, nobody knows. Then it counts.
        let unknown = Found { soft_device: None, ..solar() };
        let go = |firmware: &str, now: &Found| {
            let plan = plan(&unknown, "solar", firmware).unwrap();
            let phrase = plan.phrase();
            plan.agree(&phrase, true).unwrap().go(&library(), now, None)
        };
        assert_eq!(go("meshcore", &solar()).unwrap().erase().unwrap().soft_device, "7.3.0");
        for wrong in [&unknown, &old] {
            assert_eq!(go("meshcore", wrong).unwrap_err(), Stop::SoftDevice);
        }
        // The same project again keeps its settings.
        assert!(go("meshtastic", &solar()).unwrap().erase().is_none());
        assert_eq!(plan(&solar(), "solar", "meshtastic").unwrap().phrase(), "WRITE MESHTASTIC");
    }

    #[test]
    fn without_a_copy_the_owner_has_to_say_so() {
        let go = |found: &Found, board: &str, lose, copy: Option<&Kept>| {
            let agreed = plan(found, board, "meshcore").unwrap().agree("SWITCH TO MESHCORE", lose).unwrap();
            agreed.go(&library(), found, copy).map(drop)
        };
        assert_eq!(go(&v4(), "v4", false, None), Err(Stop::BadCopy));
        assert_eq!(go(&v4(), "v4", true, None), Ok(()));
        let short = Kept { memory: Some(saved(5)), ..kept(v4()) };
        assert_eq!(go(&v4(), "v4", false, Some(&short)), Err(Stop::BadCopy));
        let bare = Kept { settings: None, ..kept(solar()) };
        assert_eq!(go(&solar(), "solar", false, Some(&bare)), Err(Stop::SettingsMissing));
        assert_eq!(go(&solar(), "solar", false, Some(&kept(solar()))), Ok(()));
        let other = kept(Found { id: "B2".into(), ..v4() });
        assert_eq!(go(&v4(), "v4", false, Some(&other)), Err(Stop::OtherRadio));
    }

    #[test]
    fn a_click_or_another_radio_is_not_a_yes() {
        let start = || plan(&v4(), "v4", "meshcore").unwrap();
        for typed in ["", "yes", "switch to meshcore", "SWITCH TO MESHTASTIC", "SWITCH TO MESHCORE!"] {
            assert_eq!(start().agree(typed, true).unwrap_err(), Stop::NotConfirmed, "{typed}");
        }
        let agreed = start().agree("SWITCH TO MESHCORE", true).unwrap();
        for other in [Found { id: "B2".into(), ..v4() }, Found { flash: Some(8 << 20), ..v4() }] {
            assert_eq!(agreed.clone().go(&library(), &other, None).unwrap_err(), Stop::RadioChanged);
        }
        // After the restart into the loader nothing answers any more. That
        // doesn't make it another radio.
        assert!(agreed.go(&library(), &Found { running: None, ..v4() }, None).is_ok());
    }

    #[test]
    fn going_back_only_works_on_the_same_radio() {
        let now = Found { running: Some(Running { firmware: Firmware::MeshCore, ..v4().running.unwrap() }), ..v4() };
        let back = Plan::back(&now, &kept(v4())).unwrap();
        assert_eq!(back.phrase(), "PUT IT BACK");
        assert!(back.agree("PUT IT BACK", false).unwrap().go(&library(), &now, Some(&kept(now.clone()))).is_ok());
        let other = kept(Found { id: "B2".into(), ..v4() });
        assert_eq!(Plan::back(&now, &other).unwrap_err(), Stop::OtherRadio);
        let blank = Kept { memory: Some(Saved { blank: true, ..saved(16 << 20) }), ..kept(v4()) };
        assert_eq!(Plan::back(&now, &blank).unwrap_err(), Stop::NoWayBack);
        let short = Kept { memory: Some(saved(100)), ..kept(v4()) };
        assert_eq!(Plan::back(&now, &short).unwrap_err(), Stop::BadCopy);

        let now = Found { running: now.running.clone(), ..solar() };
        assert!(Plan::back(&now, &kept(solar())).unwrap().clears(), "the other project's files are in the way");
        assert!(!Plan::back(&solar(), &kept(solar())).unwrap().clears());
        let odd = Kept { found: Found { soft_device: Some("6.1.1".into()), ..solar() }, ..kept(solar()) };
        assert_eq!(Plan::back(&now, &odd).unwrap_err(), Stop::SoftDevice);
        let nothing = Kept { program: None, ..kept(solar()) };
        assert_eq!(Plan::back(&now, &nothing).unwrap_err(), Stop::NoWayBack);
    }

    #[test]
    fn the_library_is_checked_when_it_is_opened() {
        let dir = tempfile::tempdir().unwrap();
        let open = |library: &Library| {
            std::fs::write(dir.path().join("index.json"), serde_json::to_vec(library).unwrap()).unwrap();
            Library::open(dir.path())
        };
        let good = open(&library()).unwrap();
        std::fs::create_dir(dir.path().join("files")).unwrap();
        std::fs::write(dir.path().join("files/new.bin"), b"new").unwrap();
        let part = &good.images[0].parts[0];
        assert_eq!(good.read(part).unwrap(), b"new");
        std::fs::write(dir.path().join("files/new.bin"), b"neW").unwrap();
        assert_eq!(good.read(part).unwrap_err(), Stop::DamagedFile);

        let with = |change: &dyn Fn(&mut Library)| {
            let mut library = library();
            change(&mut library);
            open(&library).is_err()
        };
        assert!(with(&|l| l.what = "something".into()));
        assert!(with(&|l| l.images[0].board = "unknown".into()));
        assert!(with(&|l| l.images[0].chip = Chip::Rp2040));
        assert!(with(&|l| l.images[1].key = l.images[0].key.clone()));
        for name in ["../hub.json", "files/../../hub.json", "files/.x", "files/", "new.bin", "/etc/passwd"] {
            assert!(with(&|l| l.images[0].parts[0].file = name.into()), "{name}");
        }
        std::fs::remove_file(dir.path().join("index.json")).unwrap();
        assert!(Library::open(dir.path()).is_err());
    }
}
