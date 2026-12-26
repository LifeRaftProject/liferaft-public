//! What is done to a radio, one step after the other.
//!
//! Nothing on it changes before everything on it is saved and the new software
//! is ready in memory, checked. From then on a job goes to its end: a radio
//! that is half written doesn't start, but its loader is a part of the chip
//! that can't be written over, so it can always be tried again.

use super::hardware::{Drive as Disk, Enter, Loader, Look, Plugged};
use super::talk::{Settings, Talk};
use super::{Radios, by_own_number};
use liferaft_core::radio::{
    Agreed, Chip, Erase, Found, Kept, Permit, Role, Running, Saved, Source, Stop, Way, one_number,
};
use liferaft_core::radios::{End, First, Press, Step, Then, Trouble, Unfinished};
use liferaft_core::uf2::{self, Drive, Info, SECTOR, Sectors};
use sha2::{Digest, Sha256};
use std::io::{ErrorKind, Read};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How much of a memory is read or written in one go.
const PIECE: u32 = 1 << 20;
/// No program for these radios comes close.
const LARGEST_FILE: usize = 8 << 20;

pub enum Order {
    Inspect,
    Save,
    SaveSettings,
    Change { agreed: Box<Agreed>, then: Then },
    SetUp { first: First },
}

/// Why a job ends early.
#[derive(Debug, PartialEq)]
pub enum Halt {
    Cancelled,
    Trouble(Trouble),
}

impl From<Trouble> for Halt {
    fn from(why: Trouble) -> Halt {
        Halt::Trouble(why)
    }
}

impl From<Stop> for Halt {
    fn from(why: Stop) -> Halt {
        Halt::Trouble(Trouble::Stop(why))
    }
}

type Done<T> = Result<T, Halt>;

/// What the owner reads at the end.
#[derive(Default)]
struct Good {
    running: Option<Running>,
    settings: Option<bool>,
}

type LoRaDrive = Drive<Box<dyn Disk>>;

impl Sectors for Box<dyn Disk> {
    fn read(&mut self, first: u32, many: u32) -> std::io::Result<Vec<u8>> {
        (**self).read(first, many)
    }
}

pub struct Worker {
    radios: Arc<Radios>,
    at: String,
    second: Duration,
    /// The number of the copy that was made on the way.
    copy: Option<String>,
    changed: bool,
    /// The radio has answered, and nothing has restarted it since.
    met: bool,
    /// When the radio was last seen in its socket.
    seen: Instant,
}

impl Worker {
    pub fn new(radios: Arc<Radios>, at: &str) -> Worker {
        let second = radios.hardware.second();
        Worker { radios, at: at.into(), second, copy: None, changed: false, met: false, seen: Instant::now() }
    }

    /// Does it, and says whether the hub knows what runs on the radio now.
    pub fn run(mut self, order: Order) -> (End, bool) {
        let result = match order {
            Order::Inspect => self.inspect(),
            Order::Save => self.save(),
            Order::SaveSettings => self.save_settings(),
            Order::Change { agreed, then } => match agreed.found().chip.way() {
                Way::Loader => self.change_by_loader(*agreed, then),
                Way::Drive => self.change_by_drive(*agreed, then),
            },
            Order::SetUp { first } => self.set_up(&first),
        };
        let copy = self.copy.take();
        let end = match result {
            Ok(good) => End::Good { running: good.running, settings: good.settings, copy },
            Err(Halt::Cancelled) => End::Cancelled,
            Err(Halt::Trouble(why)) => End::Failed { why, changed: self.changed, copy },
        };
        (end, self.met)
    }

    // ------------------------------------------------- steps and waiting

    /// Goes on to the next step, unless the owner has stopped the work. Once
    /// something has changed, nothing stops it.
    fn step(&self, step: Step) -> Done<()> {
        self.radios.job(|job| (job.step, job.percent, job.harmless) = (step, None, !self.changed));
        if self.stopped() { Err(Halt::Cancelled) } else { Ok(()) }
    }

    fn stopped(&self) -> bool {
        !self.changed && self.radios.stopping()
    }

    fn progress(&self, done: f32) {
        self.radios.job(|job| job.percent = Some((done.clamp(0.0, 1.0) * 100.0) as u8));
    }

    fn there(&mut self) -> Option<Plugged> {
        let found = self.radios.hardware.plugged().into_iter().find(|p| p.at == self.at);
        if found.is_some() {
            self.seen = Instant::now();
        }
        found
    }

    /// Waits until the radio is in its socket the way it should be.
    fn wait(&mut self, seconds: u32, fits: impl Fn(&Plugged) -> bool) -> Done<Option<Plugged>> {
        let until = Instant::now() + self.second * seconds;
        loop {
            if self.stopped() {
                return Err(Halt::Cancelled);
            }
            if let Some(found) = self.there().filter(|p| fits(p)) {
                return Ok(Some(found));
            }
            if Instant::now() > until {
                return Ok(None);
            }
            std::thread::sleep(self.second / 4);
        }
    }

    // ----------------------------------------------- talking to its software

    /// Asks the radio who it is. `None` if it doesn't answer in time, or not
    /// in any language.
    fn greet(&mut self, seconds: u32) -> Done<Option<Talk>> {
        self.met = false;
        let until = Instant::now() + self.second * seconds;
        while Instant::now() < until {
            let left = (until - Instant::now()).as_secs_f32() / self.second.as_secs_f32();
            let Some(plugged) = self.wait(left as u32, |p| p.line.is_some())? else { return Ok(None) };
            let go_on = || !self.stopped();
            let talk = self.radios.hardware.line(&plugged).and_then(|port| {
                let left = (until.saturating_duration_since(Instant::now())).as_secs_f32() / self.second.as_secs_f32();
                Talk::start(port, self.second, left as u32, &go_on)
            });
            match talk {
                Ok(Some(mut talk)) => {
                    self.radios.keep(&mut talk);
                    self.radios.met(&plugged, &talk);
                    self.met = true;
                    return Ok(Some(talk));
                }
                // It restarted in the middle. Once more.
                Ok(None) | Err(_) => std::thread::sleep(self.second / 2),
            }
        }
        if self.stopped() { Err(Halt::Cancelled) } else { Ok(None) }
    }

    /// Everything that the software on it gives away.
    fn settings(&mut self) -> Done<(Option<Talk>, Before)> {
        self.step(Step::Settings)?;
        let talk = self.greet(12)?;
        let before =
            talk.as_ref().map(|t| Before { name: t.name(), running: Some(t.running()), settings: t.settings() });
        Ok((talk, before.unwrap_or_default()))
    }

    // ----------------------------------------------------- the ESP32 loader

    /// Gets into the loader.
    fn loader(&mut self) -> Done<Box<dyn Loader>> {
        let mut loader = self.enter()?;
        // From here on, nobody should press a button any more.
        if let Err(e) = self.step(Step::Loader) {
            loader.leave();
            return Err(e);
        }
        Ok(loader)
    }

    /// By restarting the chip over the line, by asking its software, and in
    /// the end with the owner's help.
    fn enter(&mut self) -> Done<Box<dyn Loader>> {
        self.step(Step::Loader)?;
        self.met = false;
        let hardware = Arc::clone(&self.radios);
        let hardware = &hardware.hardware;
        let plugged = self.wait(10, |p| p.line.is_some())?.ok_or(Trouble::Unplugged)?;
        let own_usb = !plugged.bridge() && !plugged.built_in();
        if own_usb && hardware.touch(&plugged).is_ok() {
            std::thread::sleep(self.second);
            if let Some(now) = self.wait(10, |p| p.line.is_some())?
                && let Some(loader) = usable(hardware.loader(&now, Enter::Already))?
            {
                return Ok(loader);
            }
        }
        if let Some(now) = self.wait(10, |p| p.line.is_some())?
            && let Some(loader) = usable(hardware.loader(&now, Enter::Restart))?
        {
            return Ok(loader);
        }
        self.step(Step::Press(Press::HoldBoot))?;
        let until = Instant::now() + self.second * 180;
        while Instant::now() < until {
            let Some(now) = self.wait(60, |p| p.line.is_some())? else { break };
            if let Some(loader) = usable(hardware.loader(&now, Enter::Already))? {
                return Ok(loader);
            }
            std::thread::sleep(self.second * 2);
        }
        Err(if self.there().is_some() { Trouble::NoLoader } else { Trouble::Unplugged }.into())
    }

    fn found(look: Look, running: Option<Running>) -> Found {
        Found { id: look.id, chip: look.chip, flash: Some(look.flash), psram: look.psram, soft_device: None, running }
    }

    /// Copies the whole memory to the hub.
    fn copy_memory(&mut self, loader: &mut dyn Loader, found: &Found, before: &Before) -> Done<Kept> {
        self.step(Step::Reading)?;
        let size = found.flash.unwrap_or(0) as u32;
        let folder = self.radios.new_copy(u64::from(size)).map_err(storage)?;
        let mut file = folder.file("memory.bin").map_err(storage)?;
        let mut hash = Sha256::new();
        let mut same: Option<u8> = None;
        let mut blank = true;
        for at in (0..size).step_by(PIECE as usize) {
            if self.stopped() {
                return Err(Halt::Cancelled);
            }
            self.progress(at as f32 / size as f32);
            let piece = loader.read(at, PIECE.min(size - at))?;
            let first = *same.get_or_insert(piece[0]);
            blank &= piece.iter().all(|b| *b == first);
            hash.update(&piece);
            file.add(&piece).map_err(storage)?;
        }
        file.finish().map_err(storage)?;
        let memory = Saved {
            file: "memory.bin".into(),
            bytes: size.into(),
            sha256: liferaft_core::hex(&hash.finalize()),
            blank,
        };
        self.keep(folder, found, before, Some(memory), None)
    }

    /// Writes down what a copy is. Only then does it count.
    fn keep(
        &mut self,
        folder: super::NewCopy,
        found: &Found,
        before: &Before,
        memory: Option<Saved>,
        program: Option<Saved>,
    ) -> Done<Kept> {
        let settings = match &before.settings {
            Some(settings) => {
                let bytes = serde_json::to_vec_pretty(settings).map_err(|e| storage(e.into()))?;
                Some(folder.whole("settings.json", &bytes).map_err(storage)?)
            }
            None => None,
        };
        let kept = folder.done(before.name.clone(), found, memory, program, settings).map_err(storage)?;
        self.copy = Some(kept.key.clone());
        Ok(kept)
    }

    fn inspect(&mut self) -> Done<Good> {
        let (talk, before) = self.settings()?;
        drop(talk);
        let mut loader = self.loader()?;
        let look = loader.look();
        loader.leave();
        self.radios.looked(&self.at, Self::found(look?, before.running.clone()));
        Ok(Good { running: before.running, settings: None })
    }

    fn save_settings(&mut self) -> Done<Good> {
        let (talk, before) = self.settings()?;
        let Some(settings) = before.settings.as_ref().filter(|s| s.complete()) else {
            return Err(Stop::SettingsMissing.into());
        };
        let running = before.running.clone();
        let plugged = self.wait(5, |_| true)?.ok_or(Trouble::Unplugged)?;
        let chip = self.radios.chip(&self.at, running.as_ref()).unwrap_or(Chip::Esp32s3);
        let known = self.radios.about(&self.at).ok().and_then(|(_, _, f)| f);
        let own = talk.as_ref().and_then(Talk::id);
        let found = match (known, own) {
            (Some(found), _) => Found { running: running.clone(), ..found },
            (None, _) if chip.way() == Way::Drive => drive_found(&plugged, chip, None, running.clone()),
            (None, Some(own)) => {
                Found { id: by_own_number(&own), ..drive_found(&plugged, chip, None, running.clone()) }
            }
            (None, None) => return Err(Stop::SettingsMissing.into()),
        };
        drop(talk);
        let bytes = serde_json::to_vec(settings).map_or(0, |b| b.len() as u64);
        let folder = self.radios.new_copy(bytes).map_err(storage)?;
        self.keep(folder, &found, &before, None, None)?;
        Ok(Good { running, settings: None })
    }

    fn save(&mut self) -> Done<Good> {
        let (talk, before) = self.settings()?;
        let way = self.radios.way(&self.at, before.running.as_ref());
        let running = before.running.clone();
        if way == Some(Way::Drive) {
            let Some(settings) = before.settings.as_ref().filter(|s| s.complete()) else {
                return Err(Stop::SettingsMissing.into());
            };
            // Its program can only be read with the drive open, and that needs
            // hands. The settings are what can't be replaced.
            let plugged = self.wait(5, |_| true)?.ok_or(Trouble::Unplugged)?;
            let chip = self.radios.chip(&self.at, before.running.as_ref()).unwrap_or(Chip::Nrf52840);
            let found = drive_found(&plugged, chip, None, running.clone());
            drop(talk);
            let bytes = serde_json::to_vec(settings).map_or(0, |b| b.len() as u64);
            let folder = self.radios.new_copy(bytes).map_err(storage)?;
            self.keep(folder, &found, &before, None, None)?;
            return Ok(Good { running, settings: None });
        }
        drop(talk);
        let mut loader = self.loader()?;
        let result = loader.look().map_err(Halt::from).and_then(|look| {
            let found = Self::found(look, running.clone());
            self.radios.looked(&self.at, found.clone());
            self.copy_memory(&mut *loader, &found, &before)
        });
        loader.leave();
        result.map(|_| Good { running, settings: None })
    }

    fn change_by_loader(&mut self, agreed: Agreed, then: Then) -> Done<Good> {
        let (talk, before) = self.settings()?;
        drop(talk);
        let mut loader = self.loader()?;
        let prepared = self.prepare_by_loader(&mut *loader, agreed, &before);
        let (permit, pieces) = match prepared {
            Ok(ready) => ready,
            Err(e) => {
                loader.leave();
                return Err(e);
            }
        };
        self.begin(&permit, &before)?;
        // The loader can't be lost, so a fault in the middle is no reason to
        // give up at once.
        let mut result = self.write_memory(&mut *loader, &pieces);
        for _ in 0..3 {
            if !matches!(result, Err(Halt::Trouble(Trouble::Writing | Trouble::Reading))) {
                break;
            }
            drop(loader);
            loader = self.loader()?;
            result = match loader.look() {
                Ok(look) if look.id != permit.found().id => return Err(Stop::RadioChanged.into()),
                Ok(_) => self.write_memory(&mut *loader, &pieces),
                Err(e) => Err(e.into()),
            };
        }
        result?;
        loader.leave();
        drop(loader);
        self.after(&permit, &before, then)
    }

    /// Everything that can be done without changing the radio.
    fn prepare_by_loader(
        &mut self,
        loader: &mut dyn Loader,
        agreed: Agreed,
        before: &Before,
    ) -> Done<(Permit, Pieces)> {
        let now = Self::found(loader.look()?, before.running.clone());
        self.radios.looked(&self.at, now.clone());
        let copy = match self.copy_memory(loader, &now, before) {
            Ok(kept) => Some(kept),
            Err(Halt::Trouble(_)) if agreed.may_lose() => None,
            Err(e) => return Err(e),
        };
        self.step(Step::Checking)?;
        let library = self.radios.library().ok_or(Stop::DamagedFile)?;
        let permit = agreed.go(library, &now, copy.as_ref())?;
        let pieces = match permit.source() {
            Source::Library(image) => {
                let mut all = Vec::new();
                for part in &image.parts {
                    all.push((part.at, library.read(part)?));
                }
                Pieces::Memory(all)
            }
            Source::Copy(kept) => {
                let memory = kept.memory.as_ref().ok_or(Stop::NoWayBack)?;
                Pieces::File(self.radios.checked(kept, memory)?)
            }
        };
        if self.stopped() { Err(Halt::Cancelled) } else { Ok((permit, pieces)) }
    }

    fn write_memory(&mut self, loader: &mut dyn Loader, pieces: &Pieces) -> Done<()> {
        self.step(Step::Clearing)?;
        loader.erase()?;
        self.step(Step::Writing)?;
        match pieces {
            Pieces::Memory(all) => {
                let total: usize = all.iter().map(|(_, b)| b.len()).sum();
                let mut before = 0;
                for (at, bytes) in all {
                    let share = bytes.len() as f32;
                    loader.write(*at, bytes, &mut |d| self.progress((before as f32 + share * d) / total as f32))?;
                    before += bytes.len();
                }
            }
            Pieces::File(path) => {
                let mut file = std::fs::File::open(path).map_err(storage)?;
                let size = file.metadata().map_err(storage)?.len() as f32;
                let mut piece = vec![0; PIECE as usize];
                let mut at = 0u32;
                loop {
                    let many = fill(&mut file, &mut piece).map_err(storage)?;
                    if many == 0 {
                        break;
                    }
                    // The memory has just been cleared, so empty places are
                    // right already.
                    if piece[..many].iter().any(|b| *b != 0xFF) {
                        loader
                            .write(at, &piece[..many], &mut |d| self.progress((at as f32 + d * many as f32) / size))?;
                    }
                    at += many as u32;
                    self.progress(at as f32 / size);
                }
            }
        }
        Ok(())
    }

    // ------------------------------------------------- radios with a drive

    /// Gets the radio to show its drive, and says which version of the
    /// maker's software is on it.
    fn drive(&mut self, talk: Option<Talk>, chip: Chip) -> Done<(LoRaDrive, Info, Plugged)> {
        self.step(Step::Loader)?;
        self.met = false;
        let mut asked = false;
        if let Some(mut talk) = talk {
            asked = talk.open_drive().unwrap_or(false);
        }
        if !asked
            && matches!(chip, Chip::Rp2040 | Chip::Rp2350)
            && let Some(plugged) = self.there().filter(|p| p.drive.is_none() && p.line.is_some())
        {
            asked = self.radios.hardware.touch(&plugged).is_ok();
        }
        if asked && let Some(found) = self.open_drive(15)? {
            return Ok(found);
        }
        if let Some(found) = self.open_drive(1)? {
            return Ok(found);
        }
        let press = if chip == Chip::Nrf52840 { Press::ResetTwice } else { Press::HoldBootsel };
        self.step(Step::Press(press))?;
        self.open_drive(300)?.ok_or_else(|| Trouble::NoLoader.into())
    }

    fn open_drive(&mut self, seconds: u32) -> Done<Option<(LoRaDrive, Info, Plugged)>> {
        let until = Instant::now() + self.second * seconds;
        loop {
            if let Some(plugged) = self.wait(1, |p| p.drive.is_some())? {
                match self.read_drive(&plugged) {
                    Ok(Some((drive, info))) => return Ok(Some((drive, info, plugged))),
                    Ok(None) => eprintln!("a drive that no radio makes"),
                    // It needs a moment after it shows up.
                    Err(e) => eprintln!("the drive of a radio: {e}"),
                }
                std::thread::sleep(self.second / 2);
            }
            if Instant::now() > until {
                return Ok(None);
            }
        }
    }

    fn read_drive(&self, plugged: &Plugged) -> std::io::Result<Option<(LoRaDrive, Info)>> {
        let Some(mut drive) = Drive::open(self.radios.hardware.drive(plugged)?)? else { return Ok(None) };
        let Some(info) = drive.file("INFO_UF2.TXT", 4096)? else { return Ok(None) };
        Ok(Some((drive, Info::read(&info))))
    }

    /// Whether this is still the radio that the owner has picked. Its number
    /// may look different in the loader, so a restart in the same socket
    /// counts as well.
    fn same_radio(&self, old: &Found, now: &Plugged, gap: Duration) -> bool {
        let number = |s: &str| s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit());
        match &now.serial {
            Some(serial) if old.chip == Chip::Nrf52840 && number(serial) && number(&old.id) => {
                one_number(serial) == old.id || gap < self.second * 10
            }
            _ => true,
        }
    }

    fn change_by_drive(&mut self, agreed: Agreed, then: Then) -> Done<Good> {
        let old = agreed.found().clone();
        let (talk, before) = self.settings()?;
        let last = self.seen;
        let (mut drive, info, plugged) = self.drive(talk, old.chip)?;
        let gap = self.seen.saturating_duration_since(last).min(self.radios.gap(&self.at));
        if !self.same_radio(&old, &plugged, gap) {
            return Err(Stop::RadioChanged.into());
        }
        let chip = info.chip.ok_or(Stop::RadioChanged)?;
        let now = Found {
            id: old.id.clone(),
            chip,
            flash: old.flash,
            psram: old.psram,
            soft_device: info.soft_device.clone(),
            running: before.running.clone().or(old.running.clone()),
        };
        self.radios.looked(&self.at, now.clone());

        let copy = match self.copy_program(&mut drive, &now, &before) {
            Ok(kept) => Some(kept),
            Err(Halt::Trouble(_)) if agreed.may_lose() => None,
            Err(e) => return Err(e),
        };
        self.step(Step::Checking)?;
        let library = self.radios.library().ok_or(Stop::DamagedFile)?;
        let permit = agreed.go(library, &now, copy.as_ref())?;
        let start = now.soft_device.as_deref().and_then(uf2::program_start);
        let file = match permit.source() {
            Source::Library(image) => library.read(image.parts.first().ok_or(Stop::DamagedFile)?)?,
            Source::Copy(kept) => {
                let program = kept.program.as_ref().ok_or(Stop::NoWayBack)?;
                let whole = std::fs::read(self.radios.checked(kept, program)?).map_err(storage)?;
                uf2::from_address(&whole, start.ok_or(Stop::SoftDevice)?)
            }
        };
        right_file(&file, chip, start)?;
        let erase = match permit.erase() {
            Some(erase) => Some(self.erase_file(erase, chip, start)?),
            None => None,
        };
        if self.stopped() {
            return Err(Halt::Cancelled);
        }

        self.begin(&permit, &before)?;
        if let Some(erase) = erase {
            self.step(Step::Clearing)?;
            self.pour(drive, &erase)?;
            self.wait_until_cleared()?;
            let (again, info, _) = self.drive(None, chip)?;
            if (info.chip, &info.soft_device) != (Some(chip), &now.soft_device) {
                return Err(Stop::RadioChanged.into());
            }
            drive = again;
        }
        self.step(Step::Writing)?;
        let mut result = self.pour(drive, &file);
        for _ in 0..2 {
            if result != Err(Halt::Trouble(Trouble::Writing)) {
                break;
            }
            let (again, ..) = self.drive(None, chip)?;
            self.step(Step::Writing)?;
            result = self.pour(again, &file);
        }
        result?;
        self.after(&permit, &before, then)
    }

    fn erase_file(&self, erase: &Erase, chip: Chip, start: Option<u32>) -> Done<Vec<u8>> {
        let library = self.radios.library().ok_or(Stop::DamagedFile)?;
        let file = library.read(erase.parts.first().ok_or(Stop::DamagedFile)?)?;
        right_file(&file, chip, start)?;
        Ok(file)
    }

    /// Saves the program from the drive. Not every chip shows it.
    fn copy_program(&mut self, drive: &mut LoRaDrive, found: &Found, before: &Before) -> Done<Kept> {
        self.step(Step::Reading)?;
        let read = |e| {
            eprintln!("the drive of a radio: {e}");
            Trouble::Reading
        };
        let program = drive.file("CURRENT.UF2", LARGEST_FILE).map_err(read)?;
        if program.is_none() && found.chip == Chip::Nrf52840 {
            return Err(Trouble::Reading.into());
        }
        let folder = self.radios.new_copy(program.as_ref().map_or(0, |p| p.len() as u64)).map_err(storage)?;
        let program = match program {
            Some(bytes) => {
                let shape = uf2::check(&bytes).map_err(|_| Trouble::Reading)?;
                if Some(shape.family) != found.chip.family() {
                    return Err(Stop::RadioChanged.into());
                }
                Some(folder.whole("program.uf2", &bytes).map_err(storage)?)
            }
            None => None,
        };
        self.keep(folder, found, before, None, program)
    }

    /// Sends a file to the drive. The radio restarts by itself after the last
    /// piece, often before it has said that it got it.
    fn pour(&mut self, drive: LoRaDrive, file: &[u8]) -> Done<()> {
        let from = drive.start() + uf2::WRITE_AT;
        let mut disk = drive.into_sectors();
        let pieces = file.chunks(8 * SECTOR).count();
        for (i, piece) in file.chunks(8 * SECTOR).enumerate() {
            let mut whole = piece.to_vec();
            whole.resize(8 * SECTOR, 0);
            if let Err(e) = disk.write(from + i as u32 * 8, &whole) {
                if i + 1 == pieces {
                    break;
                }
                eprintln!("the drive of a radio: {e}");
                return Err(if self.there().is_some() { Trouble::Writing } else { Trouble::Unplugged }.into());
            }
            self.progress((i + 1) as f32 / pieces as f32);
        }
        drop(disk);
        // With the drive still there, something is missing.
        let gone = self.wait(20, |p| p.drive.is_none())?;
        if gone.is_none() && self.there().is_some() { Err(Trouble::Writing.into()) } else { Ok(()) }
    }

    /// The clearing starts when somebody opens the line, and says when it is
    /// through.
    fn wait_until_cleared(&mut self) -> Done<()> {
        let until = Instant::now() + self.second * 90;
        let mut said = String::new();
        while Instant::now() < until {
            let Some(plugged) = self.wait(30, |p| p.line.is_some() && p.drive.is_none())? else { break };
            let Ok(mut port) = self.radios.hardware.line(&plugged) else {
                std::thread::sleep(self.second / 2);
                continue;
            };
            while let Ok(bytes) = port.hear(self.second) {
                said.push_str(&String::from_utf8_lossy(&bytes));
                if said.contains("Done") || said.contains("done") {
                    std::thread::sleep(self.second);
                    return Ok(());
                }
                if Instant::now() > until {
                    break;
                }
            }
        }
        Err(Trouble::NoAnswer.into())
    }

    // ------------------------------------------------------- before and after

    /// The point of no return. If the power fails from here on, the dashboard
    /// still knows what happened and what helps.
    fn begin(&mut self, permit: &Permit, before: &Before) -> Done<()> {
        let found = permit.found();
        let note = Unfinished {
            id: found.id.clone(),
            name: before.name.clone().unwrap_or_else(|| self.radios.name_of(&self.at)),
            copy: self.copy.clone(),
            found: found.clone(),
            since: (self.radios.now)(),
        };
        self.radios.note_unfinished(note).map_err(storage)?;
        self.radios.replaced(&self.at);
        self.changed = true;
        self.radios.job(|job| job.harmless = false);
        Ok(())
    }

    /// Meets the new software, and gives it a name or its old settings.
    fn after(&mut self, permit: &Permit, before: &Before, then: Then) -> Done<Good> {
        self.radios.note_finished(&permit.found().id);
        let (firmware, role) = match permit.source() {
            Source::Library(image) => (image.firmware, Some(image.role)),
            Source::Copy(kept) => match &kept.found.running {
                Some(running) => (running.firmware, running.role),
                // It didn't answer before either.
                None => return Ok(Good::default()),
            },
        };
        if role == Some(Role::CompanionBluetooth) {
            // It only talks to phones.
            return Ok(Good::default());
        }
        self.step(Step::Starting)?;
        let mut talk = self.greet(90)?.ok_or(Trouble::NoAnswer)?;
        let running = talk.running();
        if running.firmware != firmware {
            return Err(Trouble::NoAnswer.into());
        }
        let wish = match (permit.source(), &then) {
            (Source::Copy(kept), _) => self.radios.settings_of(kept),
            (_, Then::Keep) => before.settings.clone(),
            (_, Then::Copy { key }) => self.radios.copy(key).and_then(|kept| self.radios.settings_of(&kept)),
            (_, Then::Nothing | Then::First(_)) => None,
        };
        if wish.is_some() && wish == talk.settings() {
            // They came along with the memory, or were never gone.
            return Ok(Good { running: Some(running), settings: Some(true) });
        }
        let orders = match (&wish, &then) {
            (Some(settings), _) => talk.orders(settings),
            (None, Then::First(first)) => talk.first(first, self.radios.here()),
            (None, Then::Nothing) => return Ok(Good { running: Some(running), settings: None }),
            (None, _) => None,
        };
        let Some(orders) = orders else { return Ok(Good { running: Some(running), settings: Some(false) }) };
        self.step(Step::Naming)?;
        self.met = false;
        let sent = talk.send(&orders).is_ok();
        drop(talk);
        let took = sent && self.took(wish.as_ref(), &then)?;
        Ok(Good { running: Some(running), settings: Some(took) })
    }

    /// Asks once more after the restart whether the settings are there.
    fn took(&mut self, wish: Option<&Settings>, then: &Then) -> Done<bool> {
        std::thread::sleep(self.second * 3);
        let Some(talk) = self.greet(60)? else { return Ok(false) };
        Ok(match (wish, then) {
            (Some(wish), _) => talk.settings().is_some_and(|now| wish.taken(&now)),
            (None, Then::First(first)) => talk.has_first(first, self.radios.here()),
            _ => true,
        })
    }

    fn set_up(&mut self, first: &First) -> Done<Good> {
        let (talk, before) = self.settings()?;
        let mut talk = talk.ok_or(Trouble::NoAnswer)?;
        let orders = talk.first(first, self.radios.here()).ok_or(Trouble::Stop(Stop::WrongFirmware))?;
        // The old ones are easily kept, so nothing is lost by a wrong click.
        if before.settings.as_ref().is_some_and(Settings::complete)
            && let Some(plugged) = self.there()
        {
            let chip = self.radios.chip(&self.at, before.running.as_ref());
            let found = drive_found(&plugged, chip.unwrap_or(Chip::Esp32s3), None, before.running.clone());
            let folder = self.radios.new_copy(0).map_err(storage)?;
            self.keep(folder, &found, &before, None, None)?;
        }
        self.step(Step::Naming)?;
        (self.changed, self.met) = (true, false);
        self.radios.job(|job| job.harmless = false);
        talk.send(&orders).map_err(|_| Trouble::Unplugged)?;
        let running = talk.running();
        drop(talk);
        let took = self.took(None, &Then::First(first.clone()))?;
        Ok(Good { running: Some(running), settings: Some(took) })
    }
}

/// What the software on a radio said before anything was changed.
#[derive(Default)]
struct Before {
    name: Option<String>,
    running: Option<Running>,
    settings: Option<Settings>,
}

enum Pieces {
    Memory(Vec<(u32, Vec<u8>)>),
    File(PathBuf),
}

fn storage(e: std::io::Error) -> Halt {
    eprintln!("a copy of a radio could not be saved or read: {e}");
    Halt::Trouble(Trouble::Storage)
}

/// Not getting in is no reason to stop, but a locked chip is.
fn usable(result: Result<Box<dyn Loader>, Trouble>) -> Done<Option<Box<dyn Loader>>> {
    match result {
        Ok(loader) => Ok(Some(loader)),
        Err(e @ (Trouble::Locked | Trouble::Stop(_))) => Err(e.into()),
        Err(_) => Ok(None),
    }
}

/// What is known about a radio with a drive before the drive is open.
pub fn drive_found(plugged: &Plugged, chip: Chip, soft_device: Option<String>, running: Option<Running>) -> Found {
    let id = plugged.serial.as_deref().map_or_else(|| format!("usb {}", plugged.at), one_number);
    Found { id, chip, flash: None, psram: None, soft_device, running }
}

/// The last look at a file before it goes to a drive: for this chip, and only
/// behind the maker's radio software.
fn right_file(file: &[u8], chip: Chip, start: Option<u32>) -> Result<(), Stop> {
    let shape = uf2::check(file)?;
    if Some(shape.family) != chip.family() {
        return Err(Stop::WrongFirmware);
    }
    if chip == Chip::Nrf52840 && start != Some(shape.from) {
        return Err(Stop::SoftDevice);
    }
    Ok(())
}

fn fill(file: &mut impl Read, piece: &mut [u8]) -> std::io::Result<usize> {
    let mut many = 0;
    while many < piece.len() {
        match file.read(&mut piece[many..]) {
            Ok(0) => break,
            Ok(n) => many += n,
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    Ok(many)
}
