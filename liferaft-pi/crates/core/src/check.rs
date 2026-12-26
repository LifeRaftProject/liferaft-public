//! Whether the memory card still gives back what was written on it.
//!
//! Cards lose data without a word. A guide that was fine last year can have a
//! hole in it today, and nobody notices before the day it is needed. So the
//! hub reads its whole library once a month and compares it with checksums
//! from the day the card was made.
//!
//! The most important guides are on the card twice. The second copy is in the
//! part of the card that nothing ever writes to, and with it the hub puts
//! those right without asking. Everything else it can only name.

use crate::keep::{Card, Disk};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

/// How long a look at a file counts, in seconds.
pub const MONTH: i64 = 30 * 86_400;

/// Repairs that are remembered.
const REMEMBERED: usize = 20;

/// A file as its folder shows it, before anybody has read it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stand {
    pub path: PathBuf,
    pub size: u64,
    /// When it last changed, in seconds.
    pub modified: u64,
}

impl Stand {
    fn of(path: PathBuf) -> io::Result<Option<Stand>> {
        let meta = fs::metadata(&path)?;
        let since = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok());
        let modified = since.map_or(0, |d| d.as_secs());
        Ok(meta.is_file().then_some(Stand { path, size: meta.len(), modified }))
    }
}

/// All files of the library, each called by its folder and its own name, such
/// as "documents/water-en.pdf". Uploads that aren't finished don't count.
pub fn files(folders: &[(String, PathBuf)]) -> BTreeMap<String, Stand> {
    fn walk(folder: &Path, name: &str, out: &mut BTreeMap<String, Stand>) {
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            let file = entry.file_name().to_string_lossy().into_owned();
            // The list of the owner's own files has a checksum in itself.
            let left_out = file.starts_with('.') || (name == "own" && matches!(file.as_str(), "coming" | "list.json"));
            if left_out {
                continue;
            }
            let name = format!("{name}/{file}");
            if entry.path().is_dir() {
                walk(&entry.path(), &name, out);
            } else if let Ok(Some(stand)) = Stand::of(entry.path()) {
                out.insert(name, stand);
            }
        }
    }
    let mut out = BTreeMap::new();
    folders.iter().for_each(|(name, folder)| walk(folder, name, &mut out));
    out
}

/// What is known about a file from the last time that it was read.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Known {
    pub size: u64,
    pub modified: u64,
    /// Nothing until it has been read for the first time.
    pub crc32: Option<u32>,
    /// When it was last read, in seconds since 1970, or 0.
    #[serde(default)]
    pub looked: i64,
    #[serde(default, skip_serializing_if = "is_no")]
    pub damaged: bool,
    #[serde(default, skip_serializing_if = "is_no")]
    pub missing: bool,
}

#[expect(clippy::trivially_copy_pass_by_ref, reason = "serde wants it this way")]
fn is_no(value: &bool) -> bool {
    !value
}

/// The list of all files with their checksums. The card comes with one, and
/// then the hub keeps its own.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Ledger {
    files: BTreeMap<String, Known>,
    /// What was put right from the second copy, and when.
    mended: Vec<(String, i64)>,
}

impl Ledger {
    /// Compares the list with the files that are there now.
    pub fn refresh(&mut self, there: &BTreeMap<String, Stand>) {
        for (name, stand) in there {
            let new = || Known {
                size: stand.size,
                modified: stand.modified,
                crc32: None,
                looked: 0,
                damaged: false,
                missing: false,
            };
            let known = self.files.entry(name.clone()).or_insert_with(new);
            known.missing = false;
            if known.modified != stand.modified {
                // Somebody has put another one in its place.
                *known = new();
            } else if known.size != stand.size && !known.damaged {
                // Nobody changes a file and leaves its date as it was. A look
                // at it will tell.
                known.looked = 0;
            }
        }
        // The owner can take back only what the owner has added.
        self.files.retain(|name, _| there.contains_key(name) || !name.starts_with("own/"));
        for (name, known) in &mut self.files {
            known.missing = !there.contains_key(name);
        }
    }

    /// Everything counts as not read yet.
    pub fn start_over(&mut self) {
        self.files.values_mut().for_each(|k| k.looked = 0);
    }

    /// Names of the files to read now, those that have waited longest first.
    pub fn due(&self, now: i64) -> Vec<String> {
        // The clock can have been years ahead when a file was read.
        let fresh = |k: &Known| k.looked > 0 && k.looked <= now + 86_400 && now - k.looked < MONTH;
        let mut due: Vec<(i64, &String)> =
            self.files.iter().filter(|(_, k)| !k.missing && !fresh(k)).map(|(name, k)| (k.looked, name)).collect();
        due.sort();
        due.into_iter().map(|(_, name)| name.clone()).collect()
    }

    pub fn known(&self, name: &str) -> Option<&Known> {
        self.files.get(name)
    }

    /// Writes down what reading a file has brought: its size and checksum, or
    /// nothing if it can't be read. Says whether the file is good.
    pub fn note(&mut self, name: &str, found: Option<(u64, u32)>, now: i64) -> bool {
        let Some(known) = self.files.get_mut(name) else { return true };
        known.looked = now;
        let good = found.is_some_and(|(size, crc32)| size == known.size && crc32 == *known.crc32.get_or_insert(crc32));
        known.damaged = !good;
        good
    }

    /// Remembers what was put right.
    pub fn remember(&mut self, name: &str, now: i64) {
        self.mended.push((name.into(), now));
        let many = self.mended.len();
        self.mended.drain(..many.saturating_sub(REMEMBERED));
    }

    pub fn mended(&self) -> &[(String, i64)] {
        &self.mended
    }

    pub fn damaged(&self) -> impl Iterator<Item = &str> {
        self.files.iter().filter(|(_, k)| k.damaged && !k.missing).map(|(name, _)| name.as_str())
    }

    pub fn missing(&self) -> impl Iterator<Item = &str> {
        self.files.iter().filter(|(_, k)| k.missing).map(|(name, _)| name.as_str())
    }

    /// The owner knows about them.
    pub fn forget_missing(&mut self) {
        self.files.retain(|_, k| !k.missing);
    }

    fn there(&self) -> impl Iterator<Item = &Known> {
        self.files.values().filter(|k| !k.missing)
    }

    /// How many files there are, and how many bytes.
    pub fn size(&self) -> (usize, u64) {
        self.there().fold((0, 0), |(files, bytes), k| (files + 1, bytes + k.size))
    }

    /// How many files haven't been read yet, or not since the owner asked.
    pub fn unread(&self) -> usize {
        self.there().filter(|k| k.looked == 0).count()
    }

    /// Since when every file has been read, if there is no unread one.
    pub fn complete_since(&self) -> Option<i64> {
        self.there().map(|k| k.looked).min().filter(|_| self.unread() == 0)
    }
}

/// Reads to the end and returns the size and checksum. `go_on` gets the size
/// of every piece. It can take a rest before it answers, and with `false` the
/// reading ends without a result.
pub fn sum(mut file: impl Read, mut go_on: impl FnMut(usize) -> bool) -> io::Result<Option<(u64, u32)>> {
    let mut hash = crc32fast::Hasher::new();
    let mut piece = vec![0; 1 << 20];
    let mut size = 0;
    loop {
        match file.read(&mut piece) {
            Ok(0) => return Ok(Some((size, hash.finalize()))),
            Ok(n) => {
                hash.update(&piece[..n]);
                size += n as u64;
                if !go_on(n) {
                    return Ok(None);
                }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
}

/// Writes the second copy over a damaged file, if that one is good. The file
/// stays the same one with the same date, because guests have it under another
/// name. If the power goes off in the middle of this, nothing is worse than
/// before, and the next look finds the rest.
pub fn mend(damaged: &Path, copy: &Path, known: &Known) -> io::Result<()> {
    let bytes = fs::read(copy)?;
    if bytes.len() as u64 != known.size || Some(crc32fast::hash(&bytes)) != known.crc32 {
        return Err(io::Error::other("the second copy is another one"));
    }
    let mut file = fs::OpenOptions::new().write(true).open(damaged)?;
    file.write_all(&bytes)?;
    file.set_len(known.size)?;
    file.set_modified(UNIX_EPOCH + Duration::from_secs(known.modified))?;
    file.sync_all()
}

/// Puts back those of the most important guides that are gone from the
/// library altogether. Returns how many documents came back.
pub fn bring_back(second: &Path, library: &Path) -> io::Result<usize> {
    let mut back = 0;
    for folder in ["documents", "text"] {
        let (from, to) = (second.join(folder), library.join(folder));
        let mut changed = false;
        for entry in fs::read_dir(from).into_iter().flatten() {
            let (from, name) = { entry.map(|e| (e.path(), e.file_name()))? };
            if to.join(&name).exists() {
                continue;
            }
            fs::create_dir_all(&to)?;
            let draft = to.join(".back.new");
            let _ = fs::remove_file(&draft);
            Disk.write(&draft, &fs::read(from)?, false)?;
            Disk.rename(&draft, &to.join(&name))?;
            changed = true;
            back += usize::from(folder == "documents");
        }
        if changed {
            Disk.settle(&to)?;
        }
    }
    Ok(back)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOON: i64 = 1_798_131_600;

    struct Bench {
        dir: tempfile::TempDir,
        ledger: Ledger,
    }

    impl Bench {
        fn new() -> Bench {
            let b = Bench { dir: tempfile::tempdir().unwrap(), ledger: Ledger::default() };
            b.put("documents/water-en.pdf", "boil it", 1000);
            b.put("documents/food-en.pdf", "keep it cold", 2000);
            b.put("own/plan.pdf", "meet at the big oak", 3000);
            b
        }

        fn at(&self, name: &str) -> PathBuf {
            self.dir.path().join(name)
        }

        fn put(&self, name: &str, words: &str, modified: u64) {
            let path = self.at(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, words).unwrap();
            let file = fs::OpenOptions::new().write(true).open(path).unwrap();
            file.set_modified(UNIX_EPOCH + Duration::from_secs(modified)).unwrap();
        }

        /// Reads what is due and says which files are bad.
        fn look(&mut self, now: i64) -> (Vec<String>, Vec<String>) {
            let folders = ["documents", "own"].map(|n| (n.to_string(), self.at(n)));
            let there = files(&folders);
            self.ledger.refresh(&there);
            let due = self.ledger.due(now);
            let bad = |name: &&String| {
                let found = fs::File::open(&there[*name].path).and_then(|f| sum(f, |_| true)).ok().flatten();
                !self.ledger.note(name, found, now)
            };
            let bad = due.iter().filter(bad).cloned().collect();
            (due, bad)
        }
    }

    #[test]
    fn a_damaged_file_is_found_within_a_month() {
        let mut b = Bench::new();
        let all = ["documents/food-en.pdf", "documents/water-en.pdf", "own/plan.pdf"];
        b.ledger.refresh(&files(&[]));
        assert_eq!((b.ledger.size(), b.ledger.complete_since()), ((0, 0), None));
        assert_eq!(b.look(NOON), (all.map(String::from).to_vec(), vec![]));
        assert_eq!((b.ledger.size(), b.ledger.unread(), b.ledger.complete_since()), ((3, 38), 0, Some(NOON)));
        assert!(b.look(NOON + MONTH - 1).0.is_empty());
        // The card has changed a byte, and the date stays as it was.
        b.put("documents/water-en.pdf", "bail it", 1000);
        assert!(b.look(NOON + 60).0.is_empty());
        assert_eq!(b.look(NOON + MONTH).1, ["documents/water-en.pdf"]);
        assert_eq!(b.ledger.damaged().collect::<Vec<_>>(), ["documents/water-en.pdf"]);
        // A new one in its place.
        b.put("documents/water-en.pdf", "boil it well", 5000);
        assert_eq!(b.look(NOON + MONTH + 60), (vec!["documents/water-en.pdf".into()], vec![]));
        assert_eq!(b.ledger.damaged().count(), 0);
    }

    #[test]
    fn a_file_that_lost_its_end_is_looked_at_soon() {
        let mut b = Bench::new();
        b.look(NOON);
        b.put("documents/food-en.pdf", "keep", 2000);
        assert_eq!(b.look(NOON + 60).1, ["documents/food-en.pdf"]);
        // Only once, and then every month.
        assert!(b.look(NOON + 120).0.is_empty());
        assert_eq!(b.look(NOON + 60 + MONTH).1, ["documents/food-en.pdf"]);
    }

    #[test]
    fn a_file_that_is_gone_is_named_unless_the_owner_took_it_away() {
        let mut b = Bench::new();
        b.look(NOON);
        fs::remove_file(b.at("documents/food-en.pdf")).unwrap();
        fs::remove_file(b.at("own/plan.pdf")).unwrap();
        b.look(NOON + 60);
        assert_eq!(b.ledger.missing().collect::<Vec<_>>(), ["documents/food-en.pdf"]);
        assert_eq!((b.ledger.size().0, b.ledger.damaged().count()), (1, 0));
        // It turns up again.
        b.put("documents/food-en.pdf", "keep it cold", 2000);
        assert!(b.look(NOON + 120).0.is_empty());
        assert_eq!(b.ledger.missing().count(), 0);
        fs::remove_file(b.at("documents/food-en.pdf")).unwrap();
        b.look(NOON + 180);
        b.ledger.forget_missing();
        b.look(NOON + 240);
        assert_eq!(b.ledger.missing().count(), 0);
    }

    #[test]
    fn the_owner_can_ask_for_a_look_at_everything() {
        let mut b = Bench::new();
        b.look(NOON);
        b.ledger.start_over();
        assert_eq!((b.ledger.unread(), b.ledger.complete_since()), (3, None));
        assert_eq!(b.look(NOON + 61).0.len(), 3);
        assert_eq!((b.look(NOON + 62).0.len(), b.ledger.complete_since()), (0, Some(NOON + 61)));
        // The clock was years ahead when these were read.
        assert_eq!(b.look(NOON - 900 * 86_400).0.len(), 3);
    }

    #[test]
    fn a_look_that_was_cut_off_goes_on_with_the_rest() {
        let mut b = Bench::new();
        let there = files(&[("documents".into(), b.at("documents"))]);
        b.ledger.refresh(&there);
        assert_eq!(sum(&b"a long guide"[..], |_| false).unwrap(), None);
        b.ledger.note("documents/water-en.pdf", Some((7, crc32fast::hash(b"boil it"))), NOON);
        assert_eq!(b.look(NOON + 60).0, ["documents/food-en.pdf", "own/plan.pdf"]);
        // What can't be read is bad, also the first time.
        b.put("documents/new-en.pdf", "?", 7);
        b.ledger.refresh(&files(&[("documents".into(), b.at("documents"))]));
        assert!(!b.ledger.note("documents/new-en.pdf", None, NOON));
        assert_eq!(b.ledger.damaged().collect::<Vec<_>>(), ["documents/new-en.pdf"]);
        // Trying again and again would only wear out the card.
        assert!(!b.ledger.due(NOON + 60).contains(&"documents/new-en.pdf".into()));
    }

    #[test]
    fn unfinished_uploads_and_hidden_files_are_left_out() {
        let b = Bench::new();
        for name in ["own/list.json", "own/.list.json.before", "own/coming/0123.json", "documents/.x.new"] {
            b.put(name, "{}", 1);
        }
        b.put("firmware/meshcore/heltec.bin", "software", 9);
        let folders = ["documents", "own", "firmware", "nothing"].map(|n| (n.to_string(), b.at(n)));
        let names: Vec<String> = files(&folders).into_keys().collect();
        let wanted =
            ["documents/food-en.pdf", "documents/water-en.pdf", "firmware/meshcore/heltec.bin", "own/plan.pdf"];
        assert_eq!(names, wanted);
    }

    #[test]
    fn the_second_copy_puts_a_file_right_under_both_names() {
        let mut b = Bench::new();
        b.look(NOON);
        fs::hard_link(b.at("documents/water-en.pdf"), b.at("for-guests.pdf")).unwrap();
        b.put("documents/water-en.pdf", "bail", 1000);
        b.put("second/documents/water-en.pdf", "boil them", 77);
        let known = b.ledger.known("documents/water-en.pdf").unwrap().clone();
        let (bad, copy) = (b.at("documents/water-en.pdf"), b.at("second/documents/water-en.pdf"));
        assert!(mend(&bad, &copy, &known).is_err());
        assert_eq!(fs::read_to_string(&bad).unwrap(), "bail");
        b.put("second/documents/water-en.pdf", "boil it", 77);
        mend(&bad, &copy, &known).unwrap();
        assert_eq!(fs::read_to_string(b.at("for-guests.pdf")).unwrap(), "boil it");
        // It counts as the same file as before.
        assert!(b.look(NOON + 60).0.is_empty());
        for n in 0..30 {
            b.ledger.remember(&format!("documents/{n}.pdf"), NOON);
        }
        assert_eq!((b.ledger.mended().len(), b.ledger.mended()[0].0.as_str()), (20, "documents/10.pdf"));
    }

    #[test]
    fn guides_that_are_gone_come_back() {
        let b = Bench::new();
        for (name, words) in [("water-en.pdf", "boil it"), ("power-en.pdf", "no grill inside")] {
            b.put(&format!("second/documents/{name}"), words, 1);
        }
        b.put("second/text/power-en.txt", "no grill", 1);
        assert_eq!(bring_back(&b.at("second"), b.dir.path()).unwrap(), 1);
        assert_eq!(fs::read_to_string(b.at("documents/power-en.pdf")).unwrap(), "no grill inside");
        assert_eq!(fs::read_to_string(b.at("text/power-en.txt")).unwrap(), "no grill");
        assert_eq!(bring_back(&b.at("second"), b.dir.path()).unwrap(), 0);
        assert_eq!(bring_back(&b.at("nowhere"), b.dir.path()).unwrap(), 0);
        assert!(!b.at("documents/.back.new").exists());
    }

    #[test]
    fn the_list_that_comes_with_the_card_is_understood() {
        let list = r#"{"files":{"documents/water-en.pdf":{"size":7,"modified":1000,"crc32":1}}}"#;
        let mut b = Bench::new();
        b.ledger = serde_json::from_str(list).unwrap();
        // It has another checksum than what is on the card.
        assert_eq!(b.look(NOON).1, ["documents/water-en.pdf"]);
        let text = serde_json::to_string(&b.ledger).unwrap();
        assert_eq!(serde_json::from_str::<Ledger>(&text).unwrap(), b.ledger);
        assert!(!text.contains("missing"));
    }
}
