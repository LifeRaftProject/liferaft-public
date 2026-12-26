//! Reads the whole library once a month, slowly, while the hub does its other
//! work. What counts as damaged is decided in `liferaft_core::check`.

use liferaft_core::check::{self, Ledger, Stand};
use liferaft_core::keep;
use rustix::fs::{Advice, fadvise};
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, Read};
use std::num::NonZeroU64;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// What the check needs beyond the library itself.
#[derive(Clone, Debug, Default)]
pub struct Extras {
    /// The software for radios.
    pub firmware: Option<PathBuf>,
    /// The most important guides once more, in a part that is never written to.
    pub second: Option<PathBuf>,
    /// Checksums from the day the card was made.
    pub sums: Option<PathBuf>,
    /// Where a drive with music and films shows up, when one is plugged in.
    pub drive: Option<PathBuf>,
}

/// How far the reading is, in bytes.
#[derive(Clone, Copy, Debug)]
pub struct Progress {
    pub done: u64,
    pub all: u64,
    began: Instant,
}

impl Progress {
    pub fn percent(&self) -> u64 {
        self.done * 100 / self.all.max(1)
    }

    /// How long the rest takes at the same pace, once that is known.
    pub fn left(&self) -> Option<Duration> {
        let spent = self.began.elapsed();
        (spent > Duration::from_secs(8) && self.done > 0)
            .then(|| spent.mul_f64((self.all - self.done.min(self.all)) as f64 / self.done as f64))
    }
}

pub struct Checker {
    folders: Vec<(String, PathBuf)>,
    extras: Extras,
    list: PathBuf,
    ledger: Mutex<Ledger>,
    progress: Mutex<Option<Progress>>,
    asked: Mutex<bool>,
    bell: Condvar,
}

/// A file whose bytes come from the card, and not from what the hub still has
/// in memory. They also don't push anything useful out of the memory.
struct Fresh {
    file: File,
    at: u64,
}

impl Fresh {
    fn open(path: &Path) -> io::Result<Fresh> {
        let file = File::open(path)?;
        let _ = fadvise(&file, 0, None, Advice::DontNeed);
        let _ = fadvise(&file, 0, None, Advice::Sequential);
        Ok(Fresh { file, at: 0 })
    }
}

impl Read for Fresh {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        let many = self.file.read(to)?;
        let _ = fadvise(&self.file, self.at, NonZeroU64::new(many as u64), Advice::DontNeed);
        self.at += many as u64;
        Ok(many)
    }
}

impl Checker {
    pub fn open(folders: Vec<(String, PathBuf)>, extras: Extras, state: &Path) -> Checker {
        let mut folders = folders;
        folders.extend(extras.firmware.iter().map(|f| ("firmware".to_string(), f.clone())));
        let list = state.join("checks.json");
        let read = |path: &Path| keep::load_json::<Ledger>(path).ok().and_then(|f| f.into_option());
        let ledger = read(&list).or_else(|| read(extras.sums.as_deref()?)).unwrap_or_default();
        let (progress, asked, bell) = (Mutex::default(), Mutex::default(), Condvar::new());
        Checker { folders, extras, list, ledger: Mutex::new(ledger), progress, asked, bell }
    }

    pub fn ledger(&self) -> MutexGuard<'_, Ledger> {
        self.ledger.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn progress(&self) -> Option<Progress> {
        *self.progress.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn save(&self) {
        let ledger = self.ledger().clone();
        if let Err(e) = keep::save_json(&self.list, &ledger, true) {
            eprintln!("could not save what the look at the library found: {e}");
        }
    }

    /// The owner wants to know now.
    pub fn ask(&self) {
        self.ledger().start_over();
        *self.asked.lock().unwrap_or_else(|e| e.into_inner()) = true;
        self.bell.notify_all();
    }

    /// The owner has asked, and the reading hasn't begun yet.
    pub fn wanted(&self) -> bool {
        *self.asked.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn forget_missing(&self) {
        self.ledger().forget_missing();
        self.save();
    }

    /// Waits until the owner asks, or this time is over. Says which it was.
    pub fn rest(&self, most: Duration) -> bool {
        let asked = self.asked.lock().unwrap_or_else(|e| e.into_inner());
        let (asked, _) = self.bell.wait_timeout_while(asked, most, |asked| !*asked).unwrap_or_else(|e| e.into_inner());
        *asked
    }

    fn show(&self, progress: Option<Progress>) {
        *self.progress.lock().unwrap_or_else(|e| e.into_inner()) = progress;
    }

    /// Reads everything that is due. `rest` says how much longer than the
    /// reading itself the breaks are, and nothing more is read when it says
    /// nothing. Returns the files that are damaged now and weren't before.
    pub fn round(&self, now: impl Fn() -> i64, mut rest: impl FnMut() -> Option<f64>) -> Vec<String> {
        // Looking for the files takes a moment too. The page must not say
        // meanwhile that nothing goes on.
        self.show(Some(Progress { done: 0, all: 0, began: Instant::now() }));
        *self.asked.lock().unwrap_or_else(|e| e.into_inner()) = false;
        let there = check::files(&self.folders);
        let due = {
            let mut ledger = self.ledger();
            ledger.refresh(&there);
            ledger.due(now())
        };
        if due.is_empty() {
            self.show(None);
            return Vec::new();
        }
        let all = due.iter().filter_map(|name| there.get(name)).map(|s| s.size).sum();
        self.show(Some(Progress { done: 0, all, began: Instant::now() }));
        let (mut bad, mut saved) = (Vec::new(), Instant::now());
        for name in &due {
            let Some(done) = self.look(name, &there, &now, &mut rest) else { break };
            if !done {
                bad.push(name.clone());
            }
            if !done || saved.elapsed() > Duration::from_secs(60) {
                self.save();
                saved = Instant::now();
            }
        }
        self.show(None);
        self.save();
        bad
    }

    /// Reads one file, and puts it right if that is possible. Says whether it
    /// is good now, or nothing if the reading was stopped.
    fn look(
        &self,
        name: &str,
        there: &BTreeMap<String, Stand>,
        now: &impl Fn() -> i64,
        rest: &mut impl FnMut() -> Option<f64>,
    ) -> Option<bool> {
        let path = &there.get(name)?.path;
        let mut read = |counts: bool| {
            let mut last = Instant::now();
            let found = Fresh::open(path).and_then(|file| {
                check::sum(file, |many| {
                    if counts && let Some(p) = &mut *self.progress.lock().unwrap_or_else(|e| e.into_inner()) {
                        p.done += many as u64;
                    }
                    let Some(share) = rest() else { return false };
                    std::thread::sleep(last.elapsed().mul_f64(share).min(Duration::from_millis(500)));
                    last = Instant::now();
                    true
                })
            });
            found.map_or_else(
                |e| {
                    eprintln!("{name} can't be read: {e}");
                    Some(None)
                },
                |sum| sum.map(Some),
            )
        };
        let was_bad = self.ledger().known(name).is_some_and(|k| k.damaged);
        let found = read(true)?;
        if self.ledger().note(name, found, now()) {
            return Some(true);
        }
        // Once more, because it can also have been the contact of the card.
        let found = read(false)?;
        if self.ledger().note(name, found, now()) {
            eprintln!("{name} was read wrong once, and right the second time");
            return Some(true);
        }
        eprintln!("{name} is damaged");
        let known = self.ledger().known(name).cloned()?;
        let copy = self.extras.second.as_ref().map(|s| s.join(name)).filter(|p| p.is_file());
        if let Some(copy) = copy {
            match check::mend(path, &copy, &known) {
                Ok(()) => {
                    let found = read(false)?;
                    let mut ledger = self.ledger();
                    if ledger.note(name, found, now()) {
                        eprintln!("{name} was put right from the second copy");
                        ledger.remember(name, now());
                        return Some(true);
                    }
                }
                Err(e) => eprintln!("{name} could not be put right: {e}"),
            }
        }
        // It isn't news when it was damaged before.
        Some(was_bad)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn the_file_itself_is_read_and_not_the_memory() {
        // Whether it really comes from the card can only be seen on a card.
        // This only checks that nothing is lost on the way.
        let dir = tempfile::tempdir().unwrap();
        let bytes: Vec<u8> = (0..3_000_000u32).map(|n| (n * 7 % 251) as u8).collect();
        fs::write(dir.path().join("a"), &bytes).unwrap();
        let sum = check::sum(Fresh::open(&dir.path().join("a")).unwrap(), |_| true).unwrap();
        assert_eq!(sum, Some((3_000_000, crc32fast::hash(&bytes))));
    }
}
