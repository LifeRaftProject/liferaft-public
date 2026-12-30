//! Makes a spare card in a USB card reader, while the hub goes on working.
//!
//! The device part looks for cards and starts `liferaft spare`, which runs as
//! a service of its own. It may take many minutes, and nothing else waits for
//! it. What it has done so far is in a small file, for the dashboard.
//! `liferaft_core::spare` has the rules.

use crate::pi::{names, read, run};
use crate::{Args, Outcome};
use liferaft_core::keep::{self, Found};
use liferaft_core::label;
use liferaft_core::net::Fault;
use liferaft_core::spare::{self, Drive, End, Holds, Made, Making, Order, Part, SECTOR, Step, Table, Trouble, View};
use rustix::fs::{AtFlags, Gid, OFlags, Uid};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::{self, File, FileTimes, Metadata, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::os::unix::fs::{FileExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::signal::unix::{SignalKind, signal};

const FOLDER: &str = "/run/liferaft-spare";
const SERVICE: &str = "liferaft-spare.service";
const PIECE: usize = 1 << 20;
/// How much may wait in memory before it has to be on the card.
const HELD: u64 = 32 << 20;
/// The text file on the card is all in one piece.
const _: () = assert!(label::AT.is_multiple_of(PIECE as u64) && label::SIZE <= PIECE);

// ------------------------------------------------- for the device part

/// The card that the hub runs from, as the start-up script has noted it.
pub fn own_disk() -> Option<String> {
    let note = read("/run/liferaft-start")?;
    note.lines().find_map(|l| l.strip_prefix("disk=")).map(str::to_string)
}

/// The first sector. A card that is about to die can take half a minute to
/// say that it can't be read, so nobody waits for that.
fn first_sector(at: &str) -> Option<Vec<u8>> {
    let path = format!("/dev/{at}");
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut first = vec![0u8; 512];
        let read = File::open(path).and_then(|f| f.read_exact_at(&mut first, 0));
        let _ = send.send(read.ok().map(|()| first));
    });
    receive.recv_timeout(Duration::from_secs(3)).ok()?
}

fn size_of(at: &str) -> u64 {
    read(Path::new("/sys/block").join(at).join("size")).and_then(|s| s.parse::<u64>().ok()).unwrap_or(0) * SECTOR
}

/// Whether a part of a drive is open now, like the music on one. It isn't
/// offered for a spare card, so nobody erases it by mistake.
fn in_use(mounts: &str, at: &str) -> bool {
    mounts.lines().filter_map(|l| l.strip_prefix("/dev/")?.strip_prefix(at)).any(|rest| {
        let part = rest.split(' ').next().unwrap_or("");
        part.is_empty() || part.trim_start_matches('p').bytes().all(|b| b.is_ascii_digit())
    })
}

fn drives(own: &str, spares: &[Made]) -> Vec<Drive> {
    let mounts = fs::read_to_string("/proc/self/mounts").unwrap_or_default();
    let candidate = |at: &String| {
        let whole = at.starts_with("sd") || (at.starts_with("mmcblk") && !at.contains("boot") && !at.contains("rpmb"));
        whole && at != own && size_of(at) >= 1_000_000_000 && !in_use(&mounts, at)
    };
    let about = |at: String| {
        let folder = Path::new("/sys/block").join(&at);
        let said = ["device/vendor", "device/model", "device/name"].iter().filter_map(|n| read(folder.join(n)));
        let words: Vec<String> =
            said.flat_map(|t| t.split_whitespace().map(str::to_string).collect::<Vec<_>>()).collect();
        let plain = words.join(" ").chars().filter(|c| c.is_ascii_graphic() || *c == ' ').take(40).collect();
        let size = size_of(&at);
        let holds = if read(folder.join("ro")).as_deref() == Some("1") {
            Holds::Locked
        } else {
            first_sector(&at).map_or(Holds::Something, |first| spare::holds(&first, size, spares))
        };
        Drive { at, name: plain, size, holds }
    };
    names("/sys/block").into_iter().filter(candidate).map(about).collect()
}

/// Bytes that the data part uses now.
fn used(data: &Path) -> u64 {
    rustix::fs::statvfs(data).map_or(0, |s| s.f_blocks.saturating_sub(s.f_bfree) * s.f_frsize)
}

/// What the program has written down, or what became of it.
fn making() -> Option<Making> {
    let path = Path::new(FOLDER).join("progress.json");
    let mut making: Making = keep::load_json(&path).ok().and_then(Found::into_option)?;
    if making.end.is_none() {
        let active = run("systemctl", &["show", "--value", "-p", "ActiveState", SERVICE], 10);
        if !active.is_ok_and(|a| matches!(a.trim(), "active" | "activating" | "deactivating")) {
            // It may have finished just now.
            making = keep::load_json(&path).ok().and_then(Found::into_option)?;
            making.end.get_or_insert(End::Failed { why: Trouble::Crashed });
        }
    }
    Some(making)
}

pub fn view(data: &Path) -> View {
    let Some(own) = own_disk() else { return View::default() };
    let making = making();
    if making.as_ref().is_some_and(|m| m.end.is_none()) {
        return View { making, ..View::default() };
    }
    let spares = spare::made(&data.join("device/spares.json"));
    let start = first_sector(&own).and_then(|first| Table::read(&first)).map_or(2 << 30, |t| t.parts()[2].start);
    View {
        drives: drives(&own, &spares),
        // The file system needs some room for itself.
        needs: start + used(data) / 100 * 104 + 600_000_000,
        last: spares.iter().filter_map(|s| s.made).max(),
        making,
    }
}

pub fn begin(drive: &Drive) -> Result<(), Fault> {
    let failed = |e: io::Error| Fault(e.to_string());
    let folder = Path::new(FOLDER);
    fs::create_dir_all(folder).map_err(failed)?;
    let _ = run("systemctl", &["reset-failed", SERVICE], 10);
    let order = Order { at: drive.at.clone(), size: drive.size };
    keep::save_json(&folder.join("order.json"), &order, true).map_err(failed)?;
    keep::save_json(&folder.join("progress.json"), &Making::begin(&drive.name, drive.size), false).map_err(failed)?;
    run("systemctl", &["start", "--no-block", SERVICE], 20).map(drop)
}

/// It ends by itself then, and takes the card out of the tree of folders.
pub fn stop() -> Result<(), Fault> {
    run("systemctl", &["stop", "--no-block", SERVICE], 20)?;
    let until = Instant::now() + Duration::from_secs(5);
    while making().is_some_and(|m| m.end.is_none()) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(200));
    }
    Ok(())
}

// ------------------------------------------------------ the program

/// The owner doesn't want it any more, or the hub is switched off.
static ENOUGH: AtomicBool = AtomicBool::new(false);

/// Why it didn't work out.
#[derive(Debug)]
struct Stop(Trouble, String);

type Done<T> = Result<T, Stop>;

fn system(fault: Fault) -> Stop {
    Stop(Trouble::Broken, fault.0)
}

/// Something went wrong with the new card.
fn target(e: io::Error) -> Stop {
    let why = match e.raw_os_error() {
        // No such device, no medium in it.
        Some(6 | 19 | 123) => Trouble::Gone,
        Some(28) => Trouble::TooSmall,
        // Not allowed, or not known here. The card can't help that.
        Some(1 | 13 | 22 | 38 | 95) => Trouble::Crashed,
        _ => Trouble::Broken,
    };
    Stop(why, e.to_string())
}

fn source(e: io::Error) -> Stop {
    Stop(Trouble::Source, e.to_string())
}

/// Tells the dashboard how far it is, but not too often.
struct Report {
    path: PathBuf,
    making: Making,
    began: Instant,
    shown: Instant,
}

impl Report {
    fn step(&mut self, step: Step, total: u64) {
        self.making = Making { step, total, done: 0, took: 0, ..self.making.clone() };
        self.began = Instant::now();
        self.show();
    }

    fn show(&mut self) {
        self.shown = Instant::now();
        self.making.took = self.began.elapsed().as_secs();
        if let Err(e) = keep::save_json(&self.path, &self.making, false) {
            eprintln!("nobody can see how far it is: {e}");
        }
    }

    /// Called after every piece, so this is where it can stop.
    fn more(&mut self, bytes: u64) -> Done<()> {
        self.making.done += bytes;
        if self.shown.elapsed() >= Duration::from_secs(1) {
            self.show();
        }
        if ENOUGH.load(Ordering::Relaxed) { Err(Stop(Trouble::Crashed, "it was told to stop".into())) } else { Ok(()) }
    }
}

/// The parts of a card that never change, piece by piece. On a spare that is
/// only brought up to date, most pieces are the same and stay.
fn copy_part(
    from: &File,
    to: &File,
    part: Part,
    same: bool,
    change: &mut dyn FnMut(&mut [u8]),
    report: &mut Report,
) -> Done<u32> {
    let mut sum = crc32fast::Hasher::new();
    let (mut piece, mut there) = (vec![0u8; PIECE], vec![0u8; PIECE]);
    let mut held = 0;
    for at in (0..part.length).step_by(PIECE) {
        let size = (part.length - at).min(PIECE as u64) as usize;
        let piece = &mut piece[..size];
        from.read_exact_at(piece, part.start + at).map_err(source)?;
        change(piece);
        sum.update(piece);
        let there = &mut there[..size];
        // Most of an empty part is empty on a new card too.
        let look = same || piece.iter().all(|b| *b == 0);
        if !look || to.read_exact_at(there, part.start + at).is_err() || there != piece {
            to.write_all_at(piece, part.start + at).map_err(target)?;
            held += size as u64;
        }
        if held >= HELD {
            to.sync_data().map_err(target)?;
            held = 0;
        }
        report.more(size as u64)?;
    }
    to.sync_data().map_err(target)?;
    Ok(sum.finalize())
}

fn sum_part(card: &File, part: Part, report: &mut Report) -> Done<u32> {
    let mut sum = crc32fast::Hasher::new();
    let mut piece = vec![0u8; PIECE];
    for at in (0..part.length).step_by(PIECE) {
        let size = (part.length - at).min(PIECE as u64) as usize;
        card.read_exact_at(&mut piece[..size], part.start + at).map_err(target)?;
        sum.update(&piece[..size]);
        report.more(size as u64)?;
    }
    Ok(sum.finalize())
}

/// Makes one folder the same as another one, while programs go on writing
/// into the first. A file with two names has them in both.
#[derive(Default)]
struct Mirror {
    /// The files of this pass that have more than one name.
    linked: HashMap<(u64, u64), PathBuf>,
    /// The sums of everything that was copied, to compare later.
    copied: BTreeMap<PathBuf, u32>,
    /// What the hub's own card can't read any more.
    unread: BTreeSet<PathBuf>,
    changes: usize,
}

/// These belong to one card and its latest start, or are only half there.
const LEFT_OUT: [&str; 6] =
    ["lost+found", "system/next", "system/starts", "system/failed", "state/incoming.update", "library/own/coming"];

impl Mirror {
    /// Bytes that have to be copied, roughly.
    fn missing(from: &Path, to: &Path, seen: &mut BTreeSet<(u64, u64)>) -> u64 {
        // Visit paths in the same order as folder(): the first name of a
        // multiply linked file determines whether its bytes must be copied.
        let mut paths: Vec<PathBuf> = fs::read_dir(from).into_iter().flatten().flatten().map(|e| e.path()).collect();
        paths.sort();
        let each = paths.into_iter().filter_map(|path| {
            let meta = fs::symlink_metadata(&path).ok()?;
            let there = to.join(path.file_name()?);
            Some(if meta.is_dir() {
                Mirror::missing(&path, &there, seen)
            } else if meta.is_file() && seen.insert((meta.dev(), meta.ino())) && !is_same(&meta, &there) {
                meta.len()
            } else {
                0
            })
        });
        each.sum()
    }

    /// Goes over everything until nothing has changed in the meantime.
    fn run(&mut self, from: &Path, to: &Path, report: &mut Report) -> Done<()> {
        for _ in 0..5 {
            self.changes = 0;
            self.linked.clear();
            self.folder(from, to, from, report)?;
            if self.changes == 0 {
                break;
            }
        }
        Ok(())
    }

    fn folder(&mut self, from: &Path, to: &Path, root: &Path, report: &mut Report) -> Done<()> {
        let mut wanted = BTreeSet::new();
        let entries = match fs::read_dir(from) {
            Ok(entries) => entries,
            // It was a folder a moment ago.
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(source(e)),
        };
        let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        paths.sort();
        for path in paths {
            if LEFT_OUT.iter().any(|name| path.strip_prefix(root).is_ok_and(|p| p == Path::new(name))) {
                continue;
            }
            let Some(name) = path.file_name() else { continue };
            let there = to.join(name);
            let Ok(meta) = fs::symlink_metadata(&path) else { continue };
            let done = if meta.is_dir() {
                self.make_folder(&there, &meta)?;
                self.folder(&path, &there, root, report)?;
                true
            } else if meta.is_symlink() {
                self.pointer(&path, &there, &meta)?
            } else if meta.is_file() {
                self.file(&path, &there, &meta, report)?
            } else {
                false
            };
            if done {
                wanted.insert(name.to_owned());
            }
        }
        for extra in fs::read_dir(to).map_err(target)?.flatten() {
            if !wanted.contains(&extra.file_name()) && extra.file_name() != "lost+found" {
                remove(&extra.path()).map_err(target)?;
                self.copied.retain(|path, _| !path.starts_with(extra.path()));
                self.changes += 1;
            }
        }
        Ok(())
    }

    fn make_folder(&mut self, there: &Path, meta: &Metadata) -> Done<()> {
        if !fs::symlink_metadata(there).is_ok_and(|m| m.is_dir()) {
            remove(there).map_err(target)?;
            fs::create_dir(there).map_err(target)?;
            self.changes += 1;
        }
        belongs(there, meta).map_err(target)
    }

    fn pointer(&mut self, path: &Path, there: &Path, meta: &Metadata) -> Done<bool> {
        let Ok(to) = fs::read_link(path) else { return Ok(false) };
        if fs::read_link(there).ok().as_ref() != Some(&to) {
            remove(there).map_err(target)?;
            std::os::unix::fs::symlink(&to, there).map_err(target)?;
            self.changes += 1;
        }
        belongs(there, meta).map_err(target)?;
        Ok(true)
    }

    fn file(&mut self, path: &Path, there: &Path, meta: &Metadata, report: &mut Report) -> Done<bool> {
        if self.unread.contains(path) {
            return Ok(false);
        }
        if meta.nlink() > 1
            && let Some(first) = self.linked.get(&(meta.dev(), meta.ino()))
        {
            let ino = |p: &Path| fs::symlink_metadata(p).ok().map(|m| m.ino());
            if ino(first) != ino(there) {
                remove(there).map_err(target)?;
                fs::hard_link(first, there).map_err(target)?;
                self.changes += 1;
            }
            return Ok(true);
        }
        if !is_same(meta, there) {
            match copy(path, there, meta, report) {
                Ok(sum) => self.copied.insert(there.into(), sum),
                Err(Copying::Gone) => return Ok(false),
                Err(Copying::Unread(e)) => {
                    eprintln!("{}: {e}", path.display());
                    self.unread.insert(path.into());
                    return Ok(false);
                }
                Err(Copying::Stop(stop)) => return Err(stop),
            };
            self.changes += 1;
        }
        if meta.nlink() > 1 {
            self.linked.insert((meta.dev(), meta.ino()), there.into());
        }
        Ok(true)
    }

    /// Reads everything again that was written.
    fn check(&self, report: &mut Report) -> Done<()> {
        let mut piece = vec![0u8; PIECE];
        for (path, wanted) in &self.copied {
            let mut sum = crc32fast::Hasher::new();
            let mut file = File::open(path).map_err(target)?;
            loop {
                let n = file.read(&mut piece).map_err(target)?;
                if n == 0 {
                    break;
                }
                sum.update(&piece[..n]);
                report.more(n as u64)?;
            }
            if sum.finalize() != *wanted {
                return Err(Stop(Trouble::Broken, format!("{} isn't what was written", path.display())));
            }
        }
        Ok(())
    }
}

/// Whether a file was copied before and hasn't changed since.
fn is_same(meta: &Metadata, there: &Path) -> bool {
    fs::symlink_metadata(there).is_ok_and(|t| {
        t.is_file()
            && (t.len(), t.mtime(), t.mtime_nsec()) == (meta.len(), meta.mtime(), meta.mtime_nsec())
            && (t.uid(), t.gid(), t.mode()) == (meta.uid(), meta.gid(), meta.mode())
    })
}

fn remove(path: &Path) -> io::Result<()> {
    let done = match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(e) => Err(e),
    };
    done.or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(e) })
}

/// The same owner and the same rights.
fn belongs(there: &Path, meta: &Metadata) -> io::Result<()> {
    let now = fs::symlink_metadata(there)?;
    if (now.uid(), now.gid()) != (meta.uid(), meta.gid()) {
        let (user, group) = (Uid::from_raw(meta.uid()), Gid::from_raw(meta.gid()));
        rustix::fs::chownat(rustix::fs::CWD, there, Some(user), Some(group), AtFlags::SYMLINK_NOFOLLOW)?;
    }
    if !now.is_symlink() && now.mode() != meta.mode() {
        fs::set_permissions(there, fs::Permissions::from_mode(meta.mode() & 0o7777))?;
    }
    Ok(())
}

enum Copying {
    /// The program that it belongs to has just replaced or removed it.
    Gone,
    Unread(io::Error),
    Stop(Stop),
}

fn copy(path: &Path, there: &Path, meta: &Metadata, report: &mut Report) -> Result<u32, Copying> {
    let stop = |e| Copying::Stop(target(e));
    let mut from = match File::open(path) {
        Ok(from) => from,
        Err(e) if e.kind() == ErrorKind::NotFound => return Err(Copying::Gone),
        Err(e) => return Err(Copying::Unread(e)),
    };
    let half = there.with_file_name(".spare-copy");
    remove(&half).map_err(stop)?;
    let mut to = OpenOptions::new().write(true).create_new(true).mode(0o600).open(&half).map_err(stop)?;
    let mut sum = crc32fast::Hasher::new();
    let mut piece = vec![0u8; PIECE];
    let mut held = 0;
    loop {
        let n = match from.read(&mut piece) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                remove(&half).map_err(stop)?;
                return Err(Copying::Unread(e));
            }
        };
        sum.update(&piece[..n]);
        to.write_all(&piece[..n]).map_err(stop)?;
        held += n as u64;
        if held >= HELD {
            to.sync_data().map_err(stop)?;
            held = 0;
        }
        report.more(n as u64).map_err(Copying::Stop)?;
    }
    to.set_times(FileTimes::new().set_modified(meta.modified().map_err(stop)?)).map_err(stop)?;
    drop(to);
    belongs(&half, meta).map_err(stop)?;
    remove(there).map_err(stop)?;
    fs::rename(&half, there).map_err(stop)?;
    Ok(sum.finalize())
}

/// Everything that one spare card takes.
struct Job {
    /// The hub's own card, and where its data part is.
    own: PathBuf,
    data: PathBuf,
    /// The new card.
    to: PathBuf,
    size: u64,
    /// Where the new data part can be reached while it is filled.
    at: PathBuf,
    spares: PathBuf,
}

/// The data part of the new card as a device of its own, although the card
/// has no table yet.
struct Loop(String);

impl Loop {
    fn new(card: &Path, part: Part) -> Done<Loop> {
        let (start, length, card) = (part.start.to_string(), part.length.to_string(), card.display().to_string());
        // One that is left over from a time that was cut off.
        let old = run("losetup", &["--associated", &card, "--noheadings", "--output", "NAME"], 60).unwrap_or_default();
        for name in old.split_ascii_whitespace() {
            let _ = run("losetup", &["--detach", name], 60);
        }
        // Without the memory in between, checking reads the card itself.
        let args = ["--find", "--show", "--direct-io=on", "--offset", &start, "--sizelimit", &length, &card];
        run("losetup", &args, 60).map(|name| Loop(name.trim().into())).map_err(system)
    }
}

impl Drop for Loop {
    fn drop(&mut self) {
        let _ = run("losetup", &["--detach", &self.0], 60);
    }
}

/// The new data part, put into the tree of folders for a while.
struct Mounted<'a>(&'a Path);

impl Mounted<'_> {
    fn new<'a>(device: &Loop, at: &'a Path, more: &str) -> Done<Mounted<'a>> {
        fs::create_dir_all(at).map_err(target)?;
        let options = format!("noatime,nosuid,nodev,noexec{more}");
        run("mount", &["-t", "ext4", "-o", &options, &device.0, &at.display().to_string()], 120).map_err(system)?;
        Ok(Mounted(at))
    }

    fn end(self) -> Done<()> {
        let at = self.0.display().to_string();
        std::mem::forget(self);
        run("umount", &[&at], 600).map(drop).map_err(system)
    }
}

impl Drop for Mounted<'_> {
    fn drop(&mut self) {
        let _ = run("umount", &["--lazy", &self.0.display().to_string()], 60);
    }
}

impl Job {
    fn flush(&self) -> Done<()> {
        run("blockdev", &["--flushbufs", &self.to.display().to_string()], 600).map(drop).map_err(system)
    }

    /// Does all of it, and names the files that couldn't be read.
    fn run(&self, report: &mut Report) -> Done<Vec<String>> {
        let unusual = || Stop(Trouble::Unusual, "the hub's own card has no table of three parts".into());
        let own = File::open(&self.own).map_err(source)?;
        let mut first = [0u8; 512];
        own.read_exact_at(&mut first, 0).map_err(source)?;
        let table = Table::read(&first).ok_or_else(unusual)?;
        let [boot, mut system_part, _] = table.parts();

        // Nobody else can use the card while this is open, and it doesn't open
        // if somebody already does.
        let busy =
            |e: io::Error| if e.raw_os_error() == Some(16) { Stop(Trouble::InUse, e.to_string()) } else { target(e) };
        let mut how = OpenOptions::new();
        let card = how.read(true).write(true).custom_flags(OFlags::EXCL.bits() as i32).open(&self.to).map_err(busy)?;
        card.read_exact_at(&mut first, 0).map_err(target)?;
        let known = Table::read(&first).filter(|t| {
            let ours = spare::made(&self.spares).iter().any(|m| m.card == t.card() && m.size == self.size);
            let name = u32::from_str_radix(&t.card(), 16).ok();
            ours && name.and_then(|n| table.for_card(self.size, n)).as_ref() == Some(t)
        });
        let small = || Stop(Trouble::TooSmall, "there is no room for the data part".into());
        let new = match &known {
            Some(t) => t.clone(),
            None => loop {
                let name = u32::from_le_bytes(liferaft_core::random());
                if name != 0 && format!("{name:08x}") != table.card() {
                    break table.for_card(self.size, name).ok_or_else(small)?;
                }
            },
        };
        let mut again = known.is_some();
        let erase = || card.write_all_at(&[0u8; 4096], 0).and_then(|()| card.sync_all()).map_err(target);
        let note =
            |made| spare::remember(&self.spares, Made { card: new.card(), size: self.size, made }).map_err(source);
        if again {
            // If this is cut off, everybody can see that it isn't complete.
            note(None)?;
        } else {
            erase()?;
        }

        own.read_exact_at(&mut first, system_part.start).map_err(source)?;
        let length = spare::packed_length(&first).filter(|l| *l <= system_part.length).ok_or_else(unusual)?;
        system_part.length = length.div_ceil(4096) * 4096;
        report.step(Step::System, boot.length + system_part.length);
        let mut renamed = 0;
        let mut rename = |piece: &mut [u8]| {
            // Nothing has happened with the new card yet.
            label::renew(piece);
            renamed += spare::rename(piece, &table.card(), &new.card());
        };
        let boot_sum = copy_part(&own, &card, boot, again, &mut rename, report)?;
        if renamed != 1 {
            return Err(unusual());
        }
        let system_sum = copy_part(&own, &card, system_part, again, &mut |_| {}, report)?;

        report.step(Step::Preparing, 0);
        let data = Loop::new(&self.to, new.parts()[2])?;
        // It says so too when it has repaired something, so it is asked twice.
        let check = || run("e2fsck", &["-p", &data.0], 1200);
        if again && check().or_else(|_| check()).is_err() {
            // Not worth repairing. Everything is on the hub's own card.
            again = false;
            erase()?;
        }
        if !again {
            // The same as in image/build.py.
            let args =
                ["-q", "-F", "-t", "ext4", "-L", "liferaft-data", "-m", "1", "-i", "65536", "-O", "^orphan_file"];
            let more = ["-E", "lazy_itable_init=0,lazy_journal_init=0,root_owner=0:0", data.0.as_str()];
            run("mke2fs", &[&args[..], &more[..]].concat(), 1200).map_err(system)?;
        }
        let mounted = Mounted::new(&data, &self.at, "")?;
        belongs(&self.at, &fs::symlink_metadata(&self.data).map_err(source)?).map_err(target)?;
        report.step(Step::Library, Mirror::missing(&self.data, &self.at, &mut BTreeSet::new()));
        let mut mirror = Mirror::default();
        mirror.run(&self.data, &self.at, report)?;
        mounted.end()?;
        self.flush()?;

        let copied = report.making.done;
        report.step(Step::Checking, boot.length + system_part.length + copied);
        let broken = |what: &str| Stop(Trouble::Broken, format!("{what} isn't what was written"));
        if sum_part(&card, boot, report)? != boot_sum {
            return Err(broken("the boot part"));
        }
        if sum_part(&card, system_part, report)? != system_sum {
            return Err(broken("the system part"));
        }
        let mounted = Mounted::new(&data, &self.at, ",ro")?;
        mirror.check(report)?;
        mounted.end()?;
        run("e2fsck", &["-f", "-n", &data.0], 1200).map_err(system)?;

        report.step(Step::Finishing, 0);
        drop(data);
        card.write_all_at(new.bytes(), 0).and_then(|()| card.sync_all()).map_err(target)?;
        self.flush()?;
        card.read_exact_at(&mut first, 0).map_err(target)?;
        if first != *new.bytes() {
            return Err(broken("the table"));
        }
        note(Some(jiff::Timestamp::now().as_second()))?;
        Ok(mirror.unread.iter().filter_map(|p| Some(p.strip_prefix(&self.data).ok()?.display().to_string())).collect())
    }
}

/// `liferaft spare`: does what the device part has written down.
pub fn make(args: &Args) -> Outcome {
    let folder = args.folder("--run").unwrap_or_else(|| FOLDER.into());
    let data = args.folder("--data").unwrap_or_else(|| "/var/lib/liferaft".into());
    let progress = folder.join("progress.json");
    let read = |e: io::Error| format!("no order: {e}");
    let order: Order = keep::load_json(&folder.join("order.json")).map_err(read)?.into_option().ok_or("no order")?;
    let making = keep::load_json(&progress).ok().and_then(Found::into_option);
    let making = making.unwrap_or_else(|| Making::begin(&order.at, order.size));
    let mut report = Report { path: progress, making, began: Instant::now(), shown: Instant::now() };
    let own = args.value("--own").or_else(own_disk).ok_or("which card is the hub's own?")?;
    let gone = |why: &str| Stop(Trouble::Gone, why.into());
    let job = Job {
        own: Path::new("/dev").join(&own),
        spares: data.join("device/spares.json"),
        data,
        to: Path::new("/dev").join(&order.at),
        size: order.size,
        at: folder.join("card"),
    };
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    std::thread::spawn(move || {
        runtime.block_on(async {
            if let Ok(mut told) = signal(SignalKind::terminate()) {
                told.recv().await;
                ENOUGH.store(true, Ordering::Relaxed);
            }
        });
    });
    let done = if !order.is_sound() || order.at == own || size_of(&order.at) != order.size {
        Err(gone("that card isn't there"))
    } else if !fs::metadata(&job.to).is_ok_and(|m| m.file_type().is_block_device()) {
        Err(gone("that isn't a card"))
    } else {
        job.run(&mut report)
    };
    report.making.end = Some(match done {
        Ok(unread) => End::Good { unread },
        Err(_) if ENOUGH.load(Ordering::Relaxed) => End::Stopped,
        Err(Stop(why, more)) => {
            eprintln!("the spare card isn't done: {more}");
            // A card that was pulled out says all kinds of things.
            let why = if size_of(&order.at) == order.size { why } else { Trouble::Gone };
            End::Failed { why }
        }
    });
    report.show();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drive_that_is_in_use_is_left_alone() {
        let mounts = "/dev/mmcblk0p3 /var/lib/liferaft ext4 rw 0 0\n/dev/sda1 /run/media exfat ro 0 0\n";
        assert!(in_use(mounts, "sda") && in_use(mounts, "mmcblk0"));
        assert!(!in_use(mounts, "sdb") && !in_use(mounts, "sd") && !in_use(mounts, "mmcblk"));
        assert!(in_use("/dev/sdb /run/media vfat ro 0 0", "sdb"));
    }

    fn report(folder: &Path) -> Report {
        let making = Making::begin("a card", 1);
        Report { path: folder.join("progress.json"), making, began: Instant::now(), shown: Instant::now() }
    }

    fn tree(root: &Path) -> BTreeMap<String, String> {
        fn look(folder: &Path, root: &Path, all: &mut BTreeMap<String, String>) {
            for entry in fs::read_dir(folder).unwrap().flatten() {
                let (path, meta) = (entry.path(), fs::symlink_metadata(entry.path()).unwrap());
                let name = path.strip_prefix(root).unwrap().display().to_string();
                let what = if meta.is_dir() {
                    look(&path, root, all);
                    format!("folder {:o}", meta.mode() & 0o7777)
                } else if meta.is_symlink() {
                    format!("to {}", fs::read_link(&path).unwrap().display())
                } else {
                    let text = fs::read_to_string(&path).unwrap();
                    format!("{:o} {} {}.{} {text}", meta.mode() & 0o7777, meta.nlink(), meta.mtime(), meta.mtime_nsec())
                };
                all.insert(name, what);
            }
        }
        let mut all = BTreeMap::new();
        look(root, root, &mut all);
        all
    }

    /// A small hub: a library, a shelf with second names, and notes.
    fn hub(root: &Path) {
        for folder in ["device", "system", "state", "share/shelves/1/files", "library/documents", "lost+found"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        fs::set_permissions(root.join("device"), fs::Permissions::from_mode(0o700)).unwrap();
        for (name, text) in [
            ("device/device.json", "settings"),
            ("library/documents/guide.pdf", "a guide"),
            ("library/documents/map.pdf", "a map"),
            ("system/current", "2.1"),
            ("system/starts", "3"),
            ("system/next", "2.2 1"),
            ("state/incoming.update", "half"),
            ("lost+found/x", "x"),
        ] {
            fs::write(root.join(name), text).unwrap();
        }
        // Give the two fictional source files the mode asserted after copying, independent of umask.
        for file in ["guide.pdf", "map.pdf"] {
            fs::set_permissions(root.join("library/documents").join(file), fs::Permissions::from_mode(0o644)).unwrap();
        }
        fs::hard_link(root.join("library/documents/guide.pdf"), root.join("share/shelves/1/files/guide.pdf")).unwrap();
        std::os::unix::fs::symlink("shelves/1", root.join("share/current")).unwrap();
    }

    #[test]
    fn a_folder_and_its_copy_stay_the_same() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("from"), dir.path().join("to"));
        fs::create_dir(&to).unwrap();
        hub(&from);
        let copy = || {
            let mut mirror = Mirror::default();
            let mut report = report(dir.path());
            let guess = Mirror::missing(&from, &to, &mut BTreeSet::new());
            mirror.run(&from, &to, &mut report).unwrap();
            mirror.check(&mut report).unwrap();
            (mirror.copied.len(), guess)
        };
        let wanted = || {
            let mut all = tree(&from);
            all.retain(|name, _| !LEFT_OUT.iter().any(|l| Path::new(name).starts_with(l)));
            all
        };
        assert_eq!(copy().0, 4);
        assert_eq!(tree(&to), wanted());
        assert!(tree(&to)["share/shelves/1/files/guide.pdf"].starts_with("644 2 "));
        // Nothing to do the second time.
        assert_eq!(copy().0, 0);

        // Another selection, a changed file, a new one and a missing one.
        fs::create_dir_all(from.join("share/shelves/2/files")).unwrap();
        fs::hard_link(from.join("library/documents/map.pdf"), from.join("share/shelves/2/files/map.pdf")).unwrap();
        fs::remove_file(from.join("share/current")).unwrap();
        std::os::unix::fs::symlink("shelves/2", from.join("share/current")).unwrap();
        fs::remove_dir_all(from.join("share/shelves/1")).unwrap();
        fs::write(from.join("device/device.json"), "other settings").unwrap();
        fs::write(from.join("library/documents/new.pdf"), "new").unwrap();
        fs::write(to.join("library/documents/stranger.pdf"), "?").unwrap();
        let (copied, bytes) = copy();
        assert_eq!((copied, bytes), (2, 14 + 3 + 1 + 5 + 4 + 1), "what is left out counts, but it is small");
        assert_eq!(tree(&to), wanted());
    }

    #[test]
    fn a_new_shelf_link_does_not_count_an_already_copied_document_twice() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("from"), dir.path().join("to"));
        fs::create_dir(&to).unwrap();
        hub(&from);
        let mut mirror = Mirror::default();
        let mut report = report(dir.path());
        mirror.run(&from, &to, &mut report).unwrap();
        mirror.check(&mut report).unwrap();
        let before = Mirror::missing(&from, &to, &mut BTreeSet::new());

        // The library file is already copied. Only another directory entry
        // is needed when the selection gains a second name for that file.
        fs::create_dir_all(from.join("share/shelves/2/files")).unwrap();
        fs::hard_link(from.join("library/documents/map.pdf"), from.join("share/shelves/2/files/map.pdf")).unwrap();
        assert_eq!(Mirror::missing(&from, &to, &mut BTreeSet::new()), before);
        let mut mirror = Mirror::default();
        mirror.run(&from, &to, &mut report).unwrap();
        mirror.check(&mut report).unwrap();
        assert!(mirror.copied.is_empty(), "adding only a hard link copies no file bytes");
        assert!(tree(&to)["share/shelves/2/files/map.pdf"].starts_with("644 2 "));
    }

    #[test]
    fn a_file_that_cannot_be_read_does_not_stop_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("from"), dir.path().join("to"));
        fs::create_dir(&to).unwrap();
        hub(&from);
        let bad = from.join("library/documents/map.pdf");
        fs::set_permissions(&bad, fs::Permissions::from_mode(0o000)).unwrap();
        if File::open(&bad).is_ok() {
            // Root can read everything.
            return;
        }
        let mut mirror = Mirror::default();
        mirror.run(&from, &to, &mut report(dir.path())).unwrap();
        assert_eq!(mirror.unread.iter().collect::<Vec<_>>(), [&bad]);
        assert!(to.join("library/documents/guide.pdf").exists() && !to.join("library/documents/map.pdf").exists());
    }

    #[test]
    fn a_card_that_forgets_is_noticed() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("from"), dir.path().join("to"));
        fs::create_dir(&to).unwrap();
        hub(&from);
        let mut mirror = Mirror::default();
        let mut report = report(dir.path());
        mirror.run(&from, &to, &mut report).unwrap();
        fs::write(to.join("library/documents/map.pdf"), "a mop").unwrap();
        assert!(matches!(mirror.check(&mut report), Err(Stop(Trouble::Broken, _))));
    }

    #[test]
    fn only_pieces_that_differ_are_written_again() {
        let dir = tempfile::tempdir().unwrap();
        let file = |name: &str, bytes: &[u8]| {
            let path = dir.path().join(name);
            fs::write(&path, bytes).unwrap();
            OpenOptions::new().read(true).write(true).open(path).unwrap()
        };
        let old: Vec<u8> = (0..3 * PIECE + 100).map(|i| (i / 7) as u8).collect();
        let from = file("from", &old);
        let mut there = vec![0; old.len()];
        there[PIECE..2 * PIECE].copy_from_slice(&old[PIECE..2 * PIECE]);
        let to = file("to", &there);
        let part = Part { start: 50, length: (old.len() - 50) as u64 };
        let mut report = report(dir.path());
        let sum = copy_part(&from, &to, part, true, &mut |_| {}, &mut report).unwrap();
        assert_eq!(report.making.done, part.length);
        assert_eq!(sum_part(&to, part, &mut report).unwrap(), sum);
        assert_eq!(fs::read(dir.path().join("to")).unwrap()[50..], old[50..]);
    }
}
