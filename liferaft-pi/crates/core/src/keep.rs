//! Small files that have to survive a power cut.
//!
//! The Pi can lose power at any moment, so every saved file carries its own
//! length and checksum, and the copy from before the last change stays beside
//! it. After a power cut the file is the old one or the new one, never half of
//! each. If the card itself has damaged the newest copy, the one before it is
//! used and the owner is told.

use serde::Serialize;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// What reading a saved file brought back.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Found<T> {
    /// Never saved.
    Nothing,
    Newest(T),
    /// The newest copy was damaged or missing, so this is the one before it.
    Older(T),
    /// Neither copy can be used. Ordinary loads try to move both aside.
    Damaged,
}

impl<T> Found<T> {
    pub fn into_option(self) -> Option<T> {
        match self {
            Found::Newest(t) | Found::Older(t) => Some(t),
            Found::Nothing | Found::Damaged => None,
        }
    }
}

const MARK: &str = "liferaft-1";

/// Puts the length and checksum in a first line.
fn seal(bytes: &[u8]) -> Vec<u8> {
    let mut out = format!("{MARK} {} {}\n", crate::hex(&Sha256::digest(bytes)), bytes.len()).into_bytes();
    out.extend_from_slice(bytes);
    out
}

/// The content, if all of it is there and unchanged.
fn unseal(file: &[u8]) -> Option<&[u8]> {
    // The first builds of this version saved plain JSON without a first line.
    if file.first() == Some(&b'{') {
        return Some(file);
    }
    let end = file.iter().take(200).position(|b| *b == b'\n')?;
    let (line, body) = (std::str::from_utf8(&file[..end]).ok()?, &file[end + 1..]);
    let mut words = line.split(' ');
    let (mark, sum, length) = (words.next()?, words.next()?, words.next()?);
    let whole = mark == MARK && length.parse() == Ok(body.len()) && sum == crate::hex(&Sha256::digest(body));
    whole.then_some(body)
}

/// The few things done to the card. Tests use one that loses power.
pub trait Card {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>>;
    /// Makes a new file and waits until its content is on the card.
    fn write(&self, path: &Path, bytes: &[u8], private: bool) -> io::Result<()>;
    /// Gives a file a second name.
    fn link(&self, from: &Path, to: &Path) -> io::Result<()>;
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()>;
    fn remove(&self, path: &Path) -> io::Result<()>;
    /// Waits until the names in a folder are on the card.
    fn settle(&self, dir: &Path) -> io::Result<()>;
}

/// The real card.
pub struct Disk;

impl Card for Disk {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        fs::read(path)
    }

    fn write(&self, path: &Path, bytes: &[u8], private: bool) -> io::Result<()> {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(if private { 0o600 } else { 0o644 });
        }
        let _ = private;
        let mut file = options.open(path)?;
        file.write_all(bytes)?;
        file.sync_all()
    }

    fn link(&self, from: &Path, to: &Path) -> io::Result<()> {
        fs::hard_link(from, to)
    }

    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        fs::rename(from, to)
    }

    fn remove(&self, path: &Path) -> io::Result<()> {
        fs::remove_file(path)
    }

    fn settle(&self, dir: &Path) -> io::Result<()> {
        // Windows can't do this and doesn't need to. It only runs the tests.
        if cfg!(unix) { fs::File::open(dir)?.sync_all() } else { Ok(()) }
    }
}

/// A name beside the file: `.hub.json.new`, `.hub.json.before`.
fn beside(path: &Path, what: &str) -> io::Result<PathBuf> {
    let name = path.file_name().and_then(|n| n.to_str()).ok_or_else(|| io::Error::other("no name to save under"))?;
    Ok(path.with_file_name(format!(".{name}.{what}")))
}

fn folder(path: &Path) -> io::Result<&Path> {
    path.parent().ok_or_else(|| io::Error::other("no folder to save in"))
}

fn remove_leftover(card: &impl Card, path: &Path) -> io::Result<()> {
    match card.remove(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Replaces a file. When this returns, the new content is on the card.
/// `private` keeps other users of the device from reading it.
pub fn save_on(card: &impl Card, path: &Path, bytes: &[u8], private: bool) -> io::Result<()> {
    let (draft, spare, before) = (beside(path, "new")?, beside(path, "keep")?, beside(path, "before")?);
    remove_leftover(card, &draft)?;
    let result = card.write(&draft, &seal(bytes), private).and_then(|()| {
        // Only a sound copy may take the place of the one kept before.
        if card.read(path).is_ok_and(|old| unseal(&old).is_some()) {
            remove_leftover(card, &spare)?;
            card.link(path, &spare)?;
            card.rename(&spare, &before)?;
        }
        card.rename(&draft, path)
    });
    if result.is_err() {
        let _ = card.remove(&draft);
        return result;
    }
    card.settle(folder(path)?)
}

/// Reads a file back. `read` turns the bytes into something useful, and a copy
/// that it can't make sense of counts as damaged.
pub fn load_from<T>(card: &impl Card, path: &Path, read: impl Fn(&[u8]) -> Option<T>) -> io::Result<Found<T>> {
    let found = inspect_from(card, path, read)?;
    if matches!(found, Found::Damaged) {
        let before = beside(path, "before")?;
        for file in [path, &before] {
            let _ = card.rename(file, &file.with_extension("damaged"));
        }
        let _ = card.settle(folder(path)?);
    }
    Ok(found)
}

/// Leave both copies in place so a later retry can distinguish damage from absence.
pub(crate) fn inspect_json<T: DeserializeOwned>(path: &Path) -> io::Result<Found<T>> {
    inspect_from(&Disk, path, |b| serde_json::from_slice(b).ok())
}

fn inspect_from<T>(card: &impl Card, path: &Path, read: impl Fn(&[u8]) -> Option<T>) -> io::Result<Found<T>> {
    let open = |path: &Path| match card.read(path) {
        Ok(file) => Ok(Some(unseal(&file).and_then(&read))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    };
    let before = beside(path, "before")?;
    // A card that can't even read the newest copy may still have the other.
    let newest = open(path);
    if let Ok(Some(Some(t))) = newest {
        return Ok(Found::Newest(t));
    }
    let older = open(&before);
    if let Ok(Some(Some(t))) = older {
        return Ok(Found::Older(t));
    }
    if matches!(newest, Ok(None)) && matches!(older, Ok(None)) {
        return Ok(Found::Nothing);
    }
    // An I/O failure does not establish damage. Preserve both names so
    // a later readable retry can still recover the previous state.
    newest?;
    older?;
    Ok(Found::Damaged)
}

/// Saves on the real card.
pub fn save(path: &Path, bytes: &[u8], private: bool) -> io::Result<()> {
    save_on(&Disk, path, bytes, private)
}

pub fn save_json(path: &Path, value: &impl Serialize, private: bool) -> io::Result<()> {
    save(path, &serde_json::to_vec_pretty(value)?, private)
}

pub fn load(path: &Path) -> io::Result<Found<Vec<u8>>> {
    load_from(&Disk, path, |b| Some(b.to_vec()))
}

pub fn load_json<T: DeserializeOwned>(path: &Path) -> io::Result<Found<T>> {
    load_from(&Disk, path, |b| serde_json::from_slice(b).ok())
}

/// Reads only the current sealed copy of a privacy authority. An older copy
/// may authorize something the owner has since removed; never recover it here.
pub fn load_current_json<T: DeserializeOwned>(path: &Path) -> io::Result<Option<T>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => return Err(io::Error::new(io::ErrorKind::InvalidInput, "invalid authority file")),
        Ok(_) => (),
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    }
    let bytes = fs::read(path)?;
    // Authority records have no plain-JSON legacy format.
    let body = if bytes.first() == Some(&b'{') { None } else { unseal(&bytes) };
    body.and_then(|body| serde_json::from_slice(body).ok()).map(Some)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "damaged authority file"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    type Names = BTreeMap<PathBuf, usize>;

    #[derive(Clone, Debug)]
    enum Change {
        Name(PathBuf, usize),
        Rename(PathBuf, PathBuf),
        Remove(PathBuf),
    }

    /// A card that loses power at a chosen step. File content counts once it
    /// was waited for. Changes to names count for certain only once the folder
    /// was waited for, and until then any mix of them may have been written.
    #[derive(Default)]
    struct Unlucky {
        files: RefCell<Vec<Vec<u8>>>,
        settled: RefCell<Names>,
        pending: RefCell<Vec<Change>>,
        steps: RefCell<usize>,
        cut_at: Option<usize>,
        read_failure: Option<PathBuf>,
    }

    fn apply(names: &mut Names, change: &Change) {
        match change {
            Change::Name(path, file) => drop(names.insert(path.clone(), *file)),
            Change::Rename(from, to) => {
                if let Some(file) = names.remove(from) {
                    names.insert(to.clone(), file);
                }
            }
            Change::Remove(path) => drop(names.remove(path)),
        }
    }

    impl Unlucky {
        fn step(&self) -> io::Result<()> {
            let mut steps = self.steps.borrow_mut();
            *steps += 1;
            if self.cut_at.is_some_and(|cut| *steps > cut) { Err(io::Error::other("power cut")) } else { Ok(()) }
        }

        fn names(&self) -> Names {
            let mut names = self.settled.borrow().clone();
            self.pending.borrow().iter().for_each(|c| apply(&mut names, c));
            names
        }

        /// Every state the card can be in when the power comes back.
        fn after_the_cut(&self) -> Vec<Unlucky> {
            let pending = self.pending.borrow();
            let mix = |chosen: u32| {
                let mut names = self.settled.borrow().clone();
                let kept = pending.iter().enumerate().filter(|(i, _)| chosen & (1 << i) != 0);
                kept.for_each(|(_, c)| apply(&mut names, c));
                Unlucky { files: self.files.clone(), settled: names.into(), ..Unlucky::default() }
            };
            (0..1 << pending.len()).map(mix).collect()
        }
    }

    impl Card for Unlucky {
        fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
            if self.read_failure.as_deref() == Some(path) {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            let file = self.names().get(path).copied().ok_or(io::ErrorKind::NotFound)?;
            Ok(self.files.borrow()[file].clone())
        }

        fn write(&self, path: &Path, bytes: &[u8], _: bool) -> io::Result<()> {
            assert!(!self.names().contains_key(path), "a leftover would be in the way");
            // The power can go in the middle: some of it is there, or garbage.
            for torn in [vec![], bytes[..bytes.len() / 2].to_vec(), vec![0; bytes.len()]] {
                let file = self.files.borrow().len();
                self.files.borrow_mut().push(torn);
                self.pending.borrow_mut().push(Change::Name(path.into(), file));
                self.step()?;
                self.pending.borrow_mut().pop();
            }
            let file = self.files.borrow().len();
            self.files.borrow_mut().push(bytes.to_vec());
            self.pending.borrow_mut().push(Change::Name(path.into(), file));
            self.step()
        }

        fn link(&self, from: &Path, to: &Path) -> io::Result<()> {
            let file = *self.names().get(from).ok_or(io::ErrorKind::NotFound)?;
            self.pending.borrow_mut().push(Change::Name(to.into(), file));
            self.step()
        }

        fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
            self.names().get(from).ok_or(io::ErrorKind::NotFound)?;
            self.pending.borrow_mut().push(Change::Rename(from.into(), to.into()));
            self.step()
        }

        fn remove(&self, path: &Path) -> io::Result<()> {
            self.names().get(path).ok_or(io::ErrorKind::NotFound)?;
            self.pending.borrow_mut().push(Change::Remove(path.into()));
            self.step()
        }

        fn settle(&self, _: &Path) -> io::Result<()> {
            self.step()?;
            let names = self.names();
            *self.settled.borrow_mut() = names;
            self.pending.borrow_mut().clear();
            self.step()
        }
    }

    fn text(b: &[u8]) -> Option<String> {
        String::from_utf8(b.to_vec()).ok()
    }

    /// Cuts the power at every step of three saves in a row, tries every state
    /// the card can be left in, and looks at what is there afterwards.
    #[test]
    fn a_power_cut_leaves_the_old_file_or_the_new_one() {
        let path = Path::new("/state/hub.json");
        let words = ["one", "two", "three"];
        let mut tried = 0;
        let mut finished = false;
        for cut in 1.. {
            let card = Unlucky { cut_at: Some(cut), ..Unlucky::default() };
            let saved = words.iter().take_while(|w| save_on(&card, path, w.as_bytes(), true).is_ok()).count();
            for later in card.after_the_cut() {
                let found = load_from(&later, path, text).unwrap();
                let allowed = match saved {
                    0 => [Found::Nothing, Found::Newest("one".into())],
                    3 => [Found::Newest("three".into()), Found::Newest("three".into())],
                    n => [Found::Newest(words[n - 1].into()), Found::Newest(words[n].into())],
                };
                assert!(allowed.contains(&found), "cut at step {cut} after {saved} saves: {found:?}");
                // What the power cut left lying around is in nobody's way.
                save_on(&later, path, b"after", true).unwrap();
                assert_eq!(load_from(&later, path, text).unwrap(), Found::Newest("after".into()));
                tried += 1;
            }
            if saved == words.len() {
                finished = true;
                break;
            }
        }
        assert!(finished && tried > 100, "{tried}");
    }

    #[test]
    fn a_damaged_file_gives_way_to_the_one_before() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hub.json");
        assert_eq!(load(&path).unwrap(), Found::Nothing);
        save(&path, b"first", true).unwrap();
        save(&path, b"second", true).unwrap();
        assert_eq!(load(&path).unwrap(), Found::Newest(b"second".to_vec()));

        let good = fs::read(&path).unwrap();
        let mut flipped = good.clone();
        *flipped.last_mut().unwrap() ^= 1;
        for bad in [&flipped[..], &good[..good.len() - 1], b"", &[0; 80], b"liferaft-1 "] {
            fs::write(&path, bad).unwrap();
            assert_eq!(load(&path).unwrap(), Found::Older(b"first".to_vec()), "{bad:?}");
        }
        fs::remove_file(&path).unwrap();
        assert_eq!(load(&path).unwrap(), Found::Older(b"first".to_vec()));

        // Saving again never lets the damaged copy replace the good one.
        fs::write(&path, &flipped).unwrap();
        save(&path, b"third", true).unwrap();
        fs::write(&path, "junk").unwrap();
        assert_eq!(load(&path).unwrap(), Found::Older(b"first".to_vec()));
    }

    fn fallback_read_error(missing: bool) {
        let path = Path::new("/state/state.json");
        let before = beside(path, "before").unwrap();
        let mut card = Unlucky::default();
        save_on(&card, path, b"older", true).unwrap();
        save_on(&card, path, b"newest", true).unwrap();
        card.remove(path).unwrap();
        if !missing {
            card.write(path, b"corrupt", true).unwrap();
        }
        card.settle(folder(path).unwrap()).unwrap();
        let names = card.names();
        let saved = card.read(&before).unwrap();
        card.read_failure = Some(before.clone());
        let result = load_from(&card, path, text);
        assert_eq!(card.names(), names, "an unreadable copy must stay where it was");
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        card.read_failure = None;
        assert_eq!(card.read(&before).unwrap(), saved);
        assert_eq!(load_from(&card, path, text).unwrap(), Found::Older("older".into()));
    }

    #[test]
    fn a_fallback_read_error_with_corrupt_newest_never_moves_the_saved_copies() {
        fallback_read_error(false);
    }

    #[test]
    fn a_fallback_read_error_with_missing_newest_never_moves_the_saved_copies() {
        fallback_read_error(true);
    }

    #[test]
    fn a_newest_read_error_still_allows_a_sound_fallback() {
        let path = Path::new("/state/state.json");
        let mut card = Unlucky::default();
        save_on(&card, path, b"older", true).unwrap();
        save_on(&card, path, b"newest", true).unwrap();
        let names = card.names();
        card.read_failure = Some(path.into());
        assert_eq!(load_from(&card, path, text).unwrap(), Found::Older("older".into()));
        assert_eq!(card.names(), names);
    }

    #[test]
    fn damaged_copies_are_moved_aside_and_not_erased() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hub.json");
        save(&path, b"first", true).unwrap();
        save(&path, b"second", true).unwrap();
        fs::write(&path, "junk").unwrap();
        fs::write(dir.path().join(".hub.json.before"), "more junk").unwrap();
        assert_eq!(load(&path).unwrap(), Found::Damaged);
        assert_eq!(load(&path).unwrap(), Found::Nothing, "the next start is clean");
        assert_eq!(fs::read(dir.path().join("hub.damaged")).unwrap(), b"junk");
        assert_eq!(fs::read(dir.path().join(".hub.json.damaged")).unwrap(), b"more junk");
    }

    #[test]
    fn a_file_that_makes_no_sense_counts_as_damaged() {
        #[derive(Debug, PartialEq, Serialize, serde::Deserialize)]
        struct Choice {
            minutes: u32,
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("choice.json");
        // Saved by the first builds, without a checksum.
        fs::write(&path, r#"{"minutes": 5}"#).unwrap();
        assert_eq!(load_json(&path).unwrap(), Found::Newest(Choice { minutes: 5 }));
        save_json(&path, &Choice { minutes: 15 }, true).unwrap();
        save(&path, b"[1, 2]", true).unwrap();
        assert_eq!(load_json(&path).unwrap(), Found::Older(Choice { minutes: 15 }));
    }

    #[cfg(unix)]
    #[test]
    fn private_files_stay_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        save(&path, b"one", true).unwrap();
        save(&path, b"two", true).unwrap();
        for name in ["settings.json", ".settings.json.before"] {
            let mode = fs::metadata(dir.path().join(name)).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600, "{name}");
        }
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2, "nothing is left over");
    }
}
