//! Updates that arrive as a file and undo themselves when they fail.
//!
//! The card has a system that is never changed. An update is a layer that is
//! put on top of it when the device starts, so taking an update back means
//! starting without the layer. A new layer is only on trial at first. The
//! start-up script (`image/init`) counts its tries, and it stays only after
//! everything has run well for a while. This module and that script share a
//! folder with a few one-line files:
//!
//! - `current`: the layer that is known to work. Without it, there is none.
//! - `next`: a layer on trial, and how often it was started.
//! - `failed`: a layer that was given up on, for the owner to see.
//! - `starts`: starts in a row that never got well. After four, the device
//!   starts without any layer.
//!
//! Next to every `VERSION.layer` is a `VERSION.sum`, so the script can tell a
//! damaged layer from a good one.
//!
//! An update file is one line of JSON, one line with a signature, and the
//! layer. The key that signs updates never leaves the owner's computer.

use crate::keep::{Card, Disk};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    /// Always "Life Raft update 1".
    pub what: String,
    pub version: String,
    /// The system on the card that this layer fits on.
    pub base: String,
    pub bytes: u64,
    pub sha256: String,
    /// What is new, for the owner.
    pub news: String,
}

pub const WHAT: &str = "Life Raft update 1";
/// Longer than any first line.
const LONGEST_LINE: u64 = 64 * 1024;

/// Why an update file wasn't taken.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Refused {
    NotAnUpdate,
    /// Not signed by the owner's computer.
    Signature,
    Damaged,
    /// Made for another card image.
    OtherBase,
    /// It is already running, kept for recovery, or waiting to start.
    Same,
    /// Saved references could not be read safely, or the card may be full.
    Save,
}

/// A version is part of a file name and read by a shell script.
fn plain(name: &str) -> bool {
    let ok = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+');
    (1..=40).contains(&name.len()) && name.bytes().all(ok) && !name.starts_with(['.', '-'])
}

/// Writes an update file. Runs on the owner's computer.
pub fn make(
    layer: &[u8],
    version: &str,
    base: &str,
    news: &str,
    key: &SigningKey,
    to: &mut impl Write,
) -> io::Result<()> {
    if !plain(version) {
        return Err(io::Error::other("a version has only letters, numbers, dots and dashes"));
    }
    let manifest = Manifest {
        what: WHAT.into(),
        version: version.into(),
        base: base.into(),
        bytes: layer.len() as u64,
        sha256: crate::hex(&Sha256::digest(layer)),
        news: news.into(),
    };
    let line = serde_json::to_string(&manifest)?;
    writeln!(to, "{line}\n{}", crate::hex(&key.sign(line.as_bytes()).to_bytes()))?;
    to.write_all(layer)
}

/// Checks who made an update. The layer itself is checked while it is copied.
pub fn open(file: impl Read, key: &VerifyingKey) -> Result<(Manifest, impl Read), Refused> {
    let mut file = BufReader::new(file);
    let mut line = || {
        let mut text = Vec::new();
        file.by_ref().take(LONGEST_LINE).read_until(b'\n', &mut text).map_err(|_| Refused::NotAnUpdate)?;
        (text.pop() == Some(b'\n')).then_some(text).ok_or(Refused::NotAnUpdate)
    };
    let (first, second) = (line()?, line()?);
    let manifest: Manifest = serde_json::from_slice(&first).map_err(|_| Refused::NotAnUpdate)?;
    if manifest.what != WHAT {
        return Err(Refused::NotAnUpdate);
    }
    signed_by(&first, &second, key)?;
    if plain(&manifest.version) { Ok((manifest, file)) } else { Err(Refused::NotAnUpdate) }
}

/// Whether this key has signed a line. The signature is hexadecimal.
pub(crate) fn signed_by(line: &[u8], signature: &[u8], key: &VerifyingKey) -> Result<(), Refused> {
    let signature = std::str::from_utf8(signature).ok().and_then(crate::unhex).ok_or(Refused::NotAnUpdate)?;
    let signature = Signature::from_slice(&signature).map_err(|_| Refused::NotAnUpdate)?;
    key.verify(line, &signature).map_err(|_| Refused::Signature)
}

/// Starts of a layer on trial before it is given up on. `image/init` has the
/// same number.
pub const TRIES: u32 = 2;

/// A stage belongs to one install. An exclusive fresh sibling cannot
/// truncate a stale alias to a protected layer or pointer. No other incoming
/// name belongs to this install or is removed by it.
struct Incoming {
    path: PathBuf,
    file: fs::File,
    owned: bool,
}

impl Incoming {
    #[cfg(unix)]
    fn create(dir: &Path) -> io::Result<Incoming> {
        for _ in 0..8 {
            let path = dir.join(format!(".incoming-{}", crate::hex(&crate::random::<8>())));
            match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => return Ok(Incoming { path, file, owned: true }),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        }
        Err(io::Error::new(io::ErrorKind::AlreadyExists, "could not choose a fresh incoming update name"))
    }

    // The card updater runs on the Unix-based Hub. Do not create a stage on
    // a platform where we cannot establish its opened identity.
    #[cfg(not(unix))]
    fn create(_dir: &Path) -> io::Result<Incoming> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "update stage identity is unavailable"))
    }

    /// Keep the opened file alive while checking its name. An ordinary rename
    /// or replacement during a long copy must not publish or delete a different
    /// entry. Metadata read errors are not evidence of ownership.
    #[cfg(unix)]
    fn identifies(&self, path: &Path) -> io::Result<bool> {
        use std::os::unix::fs::MetadataExt;
        let opened = self.file.metadata()?;
        let named = fs::symlink_metadata(path)?;
        Ok(opened.is_file() && named.is_file() && opened.dev() == named.dev() && opened.ino() == named.ino())
    }

    #[cfg(not(unix))]
    fn identifies(&self, _path: &Path) -> io::Result<bool> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "update stage identity is unavailable"))
    }

    fn check_name(&self, name: &Path) -> io::Result<()> {
        if self.identifies(name)? {
            Ok(())
        } else {
            Err(io::Error::other("incoming update name no longer identifies its opened file"))
        }
    }

    fn publish(&mut self, to: &Path) -> io::Result<()> {
        self.check_name(&self.path)?;
        fs::rename(&self.path, to)?;
        self.owned = false;
        // Do not publish its digest or boot reference if the destination does
        // not identify the file that was actually verified.
        self.check_name(to)
    }
}

impl Drop for Incoming {
    fn drop(&mut self) {
        if !self.owned {
            return;
        }
        match self.identifies(&self.path) {
            Ok(true) => {
                if let Err(e) = fs::remove_file(&self.path)
                    && e.kind() != io::ErrorKind::NotFound
                {
                    eprintln!("could not remove incoming update stage: {e}");
                }
            }
            Ok(false) => eprintln!("incoming update name changed; leaving it alone"),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => eprintln!("could not verify incoming update stage; leaving it alone: {e}"),
        }
    }
}

/// The folder that the start-up script reads.
pub struct Layers {
    dir: PathBuf,
    /// What runs now, or `None` without a layer.
    pub running: Option<String>,
    /// The system on the card below the layers.
    pub base: String,
}

impl Layers {
    pub fn new(dir: &Path, base: &str, running: Option<String>) -> Layers {
        Layers { dir: dir.into(), running, base: base.into() }
    }

    fn line(&self, name: &str) -> Option<String> {
        let text = fs::read_to_string(self.dir.join(name)).ok()?;
        Some(text.trim().to_string()).filter(|t| !t.is_empty())
    }

    /// Only a truly absent name means there is no reference. In particular,
    /// a dangling link can return NotFound even though its name still exists.
    fn reference_text(&self, name: &str) -> io::Result<Option<String>> {
        let path = self.dir.join(name);
        match fs::read_to_string(&path) {
            Ok(text) => Ok(Some(text)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => match fs::symlink_metadata(&path) {
                Err(missing) if missing.kind() == io::ErrorKind::NotFound => Ok(None),
                Err(other) => Err(other),
                Ok(_) => Err(e),
            },
            Err(e) => Err(e),
        }
    }

    /// A cleanup decision needs a complete, valid reference, not the status
    /// display's best-effort guess. The writer always ends the line with LF.
    fn reference(&self, name: &str) -> io::Result<Option<String>> {
        let Some(text) = self.reference_text(name)? else { return Ok(None) };
        let invalid = || io::Error::new(io::ErrorKind::InvalidData, format!("incomplete update reference: {name}"));
        let line = text.strip_suffix('\n').ok_or_else(invalid)?;
        if name == "next" {
            let mut fields = line.split_ascii_whitespace();
            let version = fields.next().filter(|v| plain(v)).ok_or_else(invalid)?;
            fields.next().filter(|tries| tries.bytes().all(|b| b.is_ascii_digit()))
                .and_then(|tries| tries.parse::<u32>().ok()).ok_or_else(invalid)?;
            if fields.next().is_some() || line.contains('\n') {
                return Err(invalid());
            }
            Ok(Some(version.into()))
        } else if plain(line) {
            Ok(Some(line.into()))
        } else {
            Err(invalid())
        }
    }

    /// One line that is there completely or not at all.
    fn set_line(&self, name: &str, text: &str) -> io::Result<()> {
        let draft = self.dir.join(format!(".{name}.new"));
        let _ = fs::remove_file(&draft);
        Disk.write(&draft, format!("{text}\n").as_bytes(), false)?;
        fs::rename(&draft, self.dir.join(name))?;
        Disk.settle(&self.dir)
    }

    fn clear_line(&self, name: &str) -> io::Result<()> {
        match fs::remove_file(self.dir.join(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Disk.settle(&self.dir),
        }
    }

    fn layer(&self, version: &str) -> PathBuf {
        self.dir.join(format!("{version}.layer"))
    }

    /// An update that is known to work, but was left out of this start.
    pub fn asleep(&self) -> Option<String> {
        self.line("current").filter(|_| self.running.is_none())
    }

    /// The layer on trial.
    pub fn next(&self) -> Option<String> {
        self.line("next")?.split(' ').next().map(str::to_string)
    }

    /// The layer that runs is still on trial.
    pub fn on_trial(&self) -> bool {
        self.running.is_some() && self.running == self.next()
    }

    /// What an update brings, in the words of whoever made it.
    pub fn news(&self, version: &str) -> Option<String> {
        self.line(&format!("{version}.news"))
    }

    /// An update that didn't work and was taken back.
    pub fn failed(&self) -> Option<String> {
        self.line("failed")
    }

    pub fn forget_failure(&self) -> io::Result<()> {
        self.clear_line("failed")
    }

    /// A version names its layer, checksum and news together. Replacing any
    /// of those files while the version is referenced could lose the only
    /// good or queued copy, especially during a base-only recovery start.
    fn check_version(&self, version: &str) -> Result<(), Refused> {
        if self.running.as_deref() == Some(version) {
            return Err(Refused::Same);
        }
        let read = |name: &str| self.reference(name).map_err(|e| {
            eprintln!("could not read update reference {name}: {e}");
            Refused::Save
        });
        let current = read("current")?;
        let next = read("next")?;
        if current.as_deref() == Some(version) || next.as_deref() == Some(version) {
            return Err(Refused::Same);
        }
        Ok(())
    }

    /// Copies an update to the card. It counts from the next start on.
    pub fn install(&self, file: impl Read, key: &VerifyingKey) -> Result<Manifest, Refused> {
        let (manifest, layer) = open(file, key)?;
        if manifest.base != self.base {
            return Err(Refused::OtherBase);
        }
        self.check_version(&manifest.version)?;
        let mut draft = Incoming::create(&self.dir).map_err(|_| Refused::Save)?;
        Self::copy(layer, &mut draft.file, &manifest)?;
        // A large copy can take time. Recheck the references before changing
        // any pointer or replacing a named artifact. Dropping the owned stage
        // removes only this install's fresh sibling on any refusal.
        self.check_version(&manifest.version)?;
        draft.check_name(&draft.path).map_err(|e| {
            eprintln!("could not verify incoming update stage: {e}");
            Refused::Save
        })?;
        let mut save = || {
            // check_version excludes all referenced names. Prepare this
            // distinct layer while the previous trial remains scheduled.
            draft.publish(&self.layer(&manifest.version))?;
            self.set_line(&format!("{}.sum", manifest.version), &manifest.sha256)?;
            self.set_line(&format!("{}.news", manifest.version), &manifest.news)?;
            // Reset the global bad-start counter for the new trial. If the
            // final publication fails, the old trial keeps its own try count.
            self.set_line("starts", "0")?;
            // This rename publishes the new reference only after its files
            // are complete. A later settle error is ambiguous across a cut;
            // the earlier referenced artifacts have not been erased.
            self.set_line("next", &format!("{} 0", manifest.version))
        };
        save().map_err(|_| Refused::Save)?;
        Ok(manifest)
    }

    fn copy(layer: impl Read, out: &mut fs::File, manifest: &Manifest) -> Result<(), Refused> {
        let mut hash = Sha256::new();
        let mut left = manifest.bytes;
        let mut layer = layer.take(manifest.bytes + 1);
        let mut chunk = vec![0; 256 * 1024];
        loop {
            let n = layer.read(&mut chunk).map_err(|_| Refused::Damaged)?;
            if n == 0 {
                break;
            }
            left = left.checked_sub(n as u64).ok_or(Refused::Damaged)?;
            hash.update(&chunk[..n]);
            out.write_all(&chunk[..n]).map_err(|_| Refused::Save)?;
        }
        if left != 0 || crate::hex(&hash.finalize()) != manifest.sha256 {
            return Err(Refused::Damaged);
        }
        out.sync_all().map_err(|_| Refused::Save)
    }

    /// Everything has run well for a while: what runs now stays.
    pub fn all_is_well(&self) -> io::Result<()> {
        // Do not commit a trial, reset counters, or remove files based on
        // a pointer we could not read. The next healthy check can try again.
        self.reference("current")?;
        let next = self.reference("next")?;
        let starts = self.reference_text("starts")?;
        if let Some(running) = self.running.as_ref().filter(|r| next.as_ref() == Some(*r)) {
            self.set_line("current", running)?;
            self.clear_line("next")?;
        }
        if starts.as_deref().map(str::trim).is_some_and(|n| !n.is_empty() && n != "0") {
            self.set_line("starts", "0")?;
        }
        self.tidy()
    }

    /// Goes back to the system that came with the card, from the next start.
    pub fn go_back(&self) -> io::Result<()> {
        self.clear_line("next")?;
        self.clear_line("current")
    }

    /// Throws away layers that nothing refers to.
    fn tidy(&self) -> io::Result<()> {
        let used = [self.running.clone(), self.reference("next")?, self.reference("current")?];
        let used: Vec<PathBuf> = used.into_iter().flatten().map(|v| self.layer(&v)).collect();
        for entry in fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let ours = path.extension().is_some_and(|e| e == "layer" || e == "sum" || e == "news");
            if ours && !used.contains(&path.with_extension("layer")) {
                let _ = fs::remove_file(path);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> SigningKey {
        SigningKey::from_bytes(&[7; 32])
    }

    fn file(version: &str, layer: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        make(layer, version, "card-1", "Better maps.", &key(), &mut out).unwrap();
        out
    }

    fn put(dir: &Path, running: Option<&str>) -> Layers {
        Layers::new(dir, "card-1", running.map(str::to_string))
    }

    #[test]
    fn an_update_is_on_trial_until_all_is_well() {
        let dir = tempfile::tempdir().unwrap();
        let hub = put(dir.path(), None);
        let public = key().verifying_key();
        let manifest = hub.install(&file("2.0.1", b"layer one")[..], &public).unwrap();
        assert_eq!((manifest.version.as_str(), manifest.news.as_str()), ("2.0.1", "Better maps."));
        assert_eq!(fs::read_to_string(dir.path().join("next")).unwrap(), "2.0.1 0\n");
        assert_eq!(fs::read(dir.path().join("2.0.1.layer")).unwrap(), b"layer one");
        assert_eq!(fs::read_to_string(dir.path().join("2.0.1.sum")).unwrap().trim(), manifest.sha256);
        // The old version still runs. That it does well says nothing about
        // the new one.
        hub.all_is_well().unwrap();
        assert_eq!(hub.next().as_deref(), Some("2.0.1"));

        let hub = put(dir.path(), Some("2.0.1"));
        assert!(hub.on_trial());
        assert_eq!(hub.install(&file("2.0.1", b"layer one")[..], &public), Err(Refused::Same));
        hub.all_is_well().unwrap();
        assert!(!hub.on_trial() && hub.line("current").as_deref() == Some("2.0.1"));

        hub.install(&file("2.0.2", b"layer two")[..], &public).unwrap();
        let hub = put(dir.path(), Some("2.0.2"));
        hub.all_is_well().unwrap();
        for old in ["2.0.1.layer", "2.0.1.sum", "2.0.1.news"] {
            assert!(!dir.path().join(old).exists(), "the old layer makes room");
        }
        assert!(dir.path().join("2.0.2.sum").exists());
        assert_eq!((hub.news("2.0.2").as_deref(), hub.news("2.0.1")), (Some("Better maps."), None));
        assert_eq!(put(dir.path(), None).asleep().as_deref(), Some("2.0.2"));
        hub.go_back().unwrap();
        assert!(hub.line("current").is_none() && hub.next().is_none());
    }

    /// Runs the choice that `image/init` makes at every start.
    fn start(dir: &Path) -> Option<String> {
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/../../image/init");
        let out = std::process::Command::new("sh").arg(script).arg("pick").arg(dir).output().unwrap();
        assert!(out.status.success() && out.stderr.is_empty(), "{}", String::from_utf8_lossy(&out.stderr));
        Some(String::from_utf8(out.stdout).unwrap().trim().to_string()).filter(|v| !v.is_empty())
    }

    #[test]
    fn a_bad_update_is_taken_back_by_the_start_script() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        assert_eq!(start(at), None, "nothing installed");
        put(at, None).install(&file("2.0.1", b"layer one")[..], &public).unwrap();
        // It gets well at the second try.
        for _ in 0..TRIES {
            assert_eq!(start(at).as_deref(), Some("2.0.1"));
        }
        put(at, Some("2.0.1")).all_is_well().unwrap();
        for _ in 0..3 {
            assert_eq!(start(at).as_deref(), Some("2.0.1"));
        }
        put(at, Some("2.0.1")).all_is_well().unwrap();

        // The next one never gets well.
        put(at, Some("2.0.1")).install(&file("2.0.2", b"layer two")[..], &public).unwrap();
        for _ in 0..TRIES {
            assert_eq!(start(at).as_deref(), Some("2.0.2"));
        }
        assert_eq!(start(at).as_deref(), Some("2.0.1"), "back to the one before");
        let hub = put(at, Some("2.0.1"));
        assert_eq!(hub.failed().as_deref(), Some("2.0.2"));
        hub.all_is_well().unwrap();
        assert!(!at.join("2.0.2.layer").exists());

        // Even the good one stops working: the system on the card runs alone.
        for _ in 0..4 {
            assert_eq!(start(at).as_deref(), Some("2.0.1"));
        }
        assert_eq!(start(at), None);
        assert_eq!(put(at, None).asleep().as_deref(), Some("2.0.1"));
        put(at, None).all_is_well().unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"), "it gets another chance");

        // A layer that was damaged on the card is never started.
        fs::write(at.join("2.0.1.layer"), b"layer 0ne").unwrap();
        assert_eq!(start(at), None);
        assert_eq!(put(at, None).failed().as_deref(), Some("2.0.1"));
        fs::write(at.join("next"), "../../etc 0\n").unwrap();
        assert_eq!(start(at), None, "a name can't lead anywhere else");
    }


    fn keep_layer_bytes(at: &Path, version: &str) -> Vec<(PathBuf, Vec<u8>)> {
        ["layer", "sum", "news"].iter().map(|suffix| {
            let path = at.join(format!("{version}.{suffix}"));
            let bytes = fs::read(&path).unwrap();
            (path, bytes)
        }).collect()
    }

    fn assert_layer_kept(kept: &[(PathBuf, Vec<u8>)]) {
        for (path, bytes) in kept {
            assert!(fs::read(path).is_ok_and(|found| found == *bytes), "referenced update artifact must survive: {}", path.file_name().unwrap().to_string_lossy());
        }
    }

    #[test]
    fn unreadable_current_does_not_discard_the_known_good_update() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        let kept = keep_layer_bytes(at, "2.0.1");
        let current = at.join("current");
        let held = at.join("held-current");
        fs::rename(&current, &held).unwrap();
        // A self-link produces a real read error for unprivileged and root
        // hosted tests alike; a missing target produces ambiguous ENOENT.
        for to in [&current, &at.join("not-there")] {
            std::os::unix::fs::symlink(to, &current).unwrap();
            assert_eq!(start(at), None, "unreadable current boots the base image");
            let starts = fs::read(at.join("starts")).unwrap();
            let result = put(at, None).all_is_well();
            assert_layer_kept(&kept);
            assert!(result.is_err(), "unreadable current is not permission to clean up");
            assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
            assert!(fs::symlink_metadata(&current).unwrap().file_type().is_symlink());
            fs::remove_file(&current).unwrap();
        }
        fs::rename(&held, &current).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"), "the original layer is still bootable");
        put(at, Some("2.0.1")).all_is_well().unwrap();
        assert_layer_kept(&kept);
    }

    #[test]
    fn unreadable_next_does_not_discard_the_queued_update() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        put(at, Some("2.0.1")).install(&file("2.0.2", b"queued trial")[..], &public).unwrap();
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let next = at.join("next");
        let held = at.join("held-next");
        fs::rename(&next, &held).unwrap();
        std::os::unix::fs::symlink(&next, &next).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"), "unreadable trial falls back to known good");
        let current = fs::read(at.join("current")).unwrap();
        let starts = fs::read(at.join("starts")).unwrap();
        let result = put(at, Some("2.0.1")).all_is_well();
        assert_layer_kept(&trial);
        assert_layer_kept(&good);
        assert!(result.is_err(), "unreadable next is not permission to clean up");
        assert_eq!(fs::read(at.join("current")).unwrap(), current);
        assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
        assert!(fs::symlink_metadata(&next).unwrap().file_type().is_symlink());
        fs::remove_file(&next).unwrap();
        fs::rename(&held, &next).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.2"), "the queued trial is still bootable");
        put(at, Some("2.0.2")).all_is_well().unwrap();
        assert_layer_kept(&trial);
        for (path, _) in good {
            assert!(!path.exists(), "ordinary successful update frees an old artifact");
        }
    }

    #[test]
    fn incomplete_next_is_not_discarded_by_the_boot_picker() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        put(at, Some("2.0.1")).install(&file("2.0.2", b"queued trial")[..], &public).unwrap();
        let trial = keep_layer_bytes(at, "2.0.2");
        // Interrupted or malformed pointer: the shell read does not finish.
        fs::write(at.join("next"), b"2.0.2 2").unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        assert_eq!(fs::read(at.join("next")).ok().as_deref(), Some(b"2.0.2 2".as_slice()), "the incomplete reference must not be discarded");
        assert!(!at.join("failed").exists());
        assert_layer_kept(&trial);
        fs::write(at.join("next"), b"2.0.2 0\n").unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
    }


    #[test]
    fn malformed_next_is_not_discarded_or_started_by_the_boot_picker() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        put(at, Some("2.0.1")).install(&file("2.0.2", b"queued trial")[..], &public).unwrap();
        let trial = keep_layer_bytes(at, "2.0.2");
        for malformed in [
            b"2.0.2 bogus\n".as_slice(), b"2.0.2 0 extra\n".as_slice(), b"2.0.2 4294967296\n".as_slice(),
            b"2.0.2 0\nextra\n".as_slice(), b"2.0.2 0\0\n".as_slice(), b"bad/version 0\n".as_slice(),
        ] {
            fs::write(at.join("starts"), b"0\n").unwrap();
            fs::write(at.join("next"), malformed).unwrap();
            assert_eq!(start(at).as_deref(), Some("2.0.1"), "malformed trial must not start");
            assert_eq!(fs::read(at.join("next")).ok().as_deref(), Some(malformed), "malformed trial must not be discarded");
            assert!(!at.join("failed").exists());
            assert_layer_kept(&trial);
        }
        // Decimal leading zeros remain meaningful, and the maximum u32 is
        // a valid exhausted count, not shell arithmetic overflow.
        fs::write(at.join("starts"), b"0\n").unwrap();
        fs::write(at.join("next"), b"2.0.2 0000000000\n").unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.2 1\n");
        fs::write(at.join("next"), b"2.0.2 4294967295\n").unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        assert!(!at.join("next").exists(), "valid exhausted trial still rolls back");
        assert_eq!(fs::read(at.join("failed")).unwrap(), b"2.0.2\n");
    }

    #[test]
    fn malformed_reference_does_not_authorize_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        let kept = keep_layer_bytes(at, "2.0.1");
        fs::write(at.join("current"), b"\xff").unwrap();
        let result = put(at, None).all_is_well();
        assert_layer_kept(&kept);
        assert!(result.is_err());
        // Even readable text which is not a complete reference is ambiguous.
        for incomplete in [b"".as_slice(), b"bad name\n".as_slice(), b"2.0.1".as_slice()] {
            fs::write(at.join("current"), incomplete).unwrap();
            assert!(put(at, None).all_is_well().is_err());
            assert_layer_kept(&kept);
        }
    }


    fn queued_update(at: &Path) {
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        put(at, Some("2.0.1")).install(&file("2.0.2", b"queued trial")[..], &public).unwrap();
    }

    fn trial_name_kept(at: &Path) {
        assert_eq!(fs::read(at.join("next")).ok().as_deref(), Some(b"2.0.2 0\n".as_slice()), "unresolved verification must keep the original trial and count");
        assert!(!at.join("failed").exists(), "unresolved verification is not a failed update");
    }

    #[test]
    fn unreadable_trial_layer_does_not_discard_its_reference() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        let layer = at.join("2.0.2.layer");
        let held = at.join("held-layer");
        let kept = keep_layer_bytes(at, "2.0.2");
        fs::rename(&layer, &held).unwrap();
        std::os::unix::fs::symlink(&layer, &layer).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        trial_name_kept(at);
        put(at, Some("2.0.1")).all_is_well().unwrap();
        assert!(fs::symlink_metadata(&layer).unwrap().file_type().is_symlink());
        fs::remove_file(&layer).unwrap();
        fs::rename(&held, &layer).unwrap();
        assert_layer_kept(&kept);
        assert_eq!(start(at).as_deref(), Some("2.0.2"), "recovered layer can be tried");
    }

    #[test]
    fn unreadable_trial_checksum_does_not_discard_its_reference() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        let sum = at.join("2.0.2.sum");
        let held = at.join("held-sum");
        let kept = keep_layer_bytes(at, "2.0.2");
        fs::rename(&sum, &held).unwrap();
        std::os::unix::fs::symlink(&sum, &sum).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        trial_name_kept(at);
        put(at, Some("2.0.1")).all_is_well().unwrap();
        assert!(fs::symlink_metadata(&sum).unwrap().file_type().is_symlink());
        fs::remove_file(&sum).unwrap();
        fs::rename(&held, &sum).unwrap();
        assert_layer_kept(&kept);
        assert_eq!(start(at).as_deref(), Some("2.0.2"), "recovered checksum permits the trial");
    }

    #[test]
    fn missing_or_incomplete_trial_checksum_is_not_permission_to_discard() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        let sum = at.join("2.0.2.sum");
        let original = fs::read(&sum).unwrap();
        fs::remove_file(&sum).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        trial_name_kept(at);
        let mut nul = original.clone();
        nul[3] = 0;
        for damaged in [b"".as_slice(), b"not a digest\n".as_slice(), &original[..original.len() - 1], &nul] {
            fs::write(at.join("starts"), b"0\n").unwrap();
            fs::write(&sum, damaged).unwrap();
            assert_eq!(start(at).as_deref(), Some("2.0.1"));
            trial_name_kept(at);
        }
        fs::write(&sum, original).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
    }

    fn start_with_failed_trial_hash(at: &Path) -> (String, bool) {
        use std::os::unix::fs::PermissionsExt;
        // Fault injection in this process only: the hash command fails
        // without output on the synthetic trial bytes, and delegates real
        // verification for the known-good synthetic fallback.
        let bin = at.join("fixture-bin");
        fs::create_dir(&bin).unwrap();
        let flag = at.join("fixture-hash-failed");
        let input = at.join("fixture-hash-input");
        let hash = bin.join("sha256sum");
        fs::write(&hash, "#!/bin/sh\ncat > \"$FIXTURE_INPUT\" || exit 1\nif [ \"$(cat \"$FIXTURE_INPUT\")\" = \"queued trial\" ]; then : > \"$FIXTURE_FAILED\"; exit 1; fi\nPATH=\"$FIXTURE_SYSTEM_PATH\" exec sha256sum < \"$FIXTURE_INPUT\"\n").unwrap();
        fs::set_permissions(&hash, fs::Permissions::from_mode(0o755)).unwrap();
        let system_path = std::env::var_os("PATH").unwrap();
        let fixture_path = std::env::join_paths(std::iter::once(bin).chain(std::env::split_paths(&system_path))).unwrap();
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/../../image/init");
        let out = std::process::Command::new("sh").arg(script).arg("pick").arg(at)
            .env("PATH", fixture_path).env("FIXTURE_FAILED", &flag).env("FIXTURE_INPUT", input)
            .env("FIXTURE_SYSTEM_PATH", system_path).output().unwrap();
        assert!(out.status.success() && out.stderr.is_empty());
        (String::from_utf8(out.stdout).unwrap().trim().to_string(), flag.exists())
    }

    #[test]
    fn failed_hash_and_unreadable_checksum_cannot_verify_a_trial() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        let sum = at.join("2.0.2.sum");
        let held = at.join("held-sum");
        fs::rename(&sum, &held).unwrap();
        std::os::unix::fs::symlink(&sum, &sum).unwrap();
        let (picked, hashed) = start_with_failed_trial_hash(at);
        assert_eq!(picked, "2.0.1", "two empty results must never verify a layer");
        assert!(!hashed, "unusable expected checksum should not trigger a trial hash");
        trial_name_kept(at);
        fs::remove_file(&sum).unwrap();
        fs::rename(&held, &sum).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
    }

    #[test]
    fn failed_hash_with_readable_checksum_keeps_the_trial() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        let (picked, hashed) = start_with_failed_trial_hash(at);
        assert!(hashed, "actual trial hash failure must be exercised");
        assert_eq!(picked, "2.0.1");
        trial_name_kept(at);
        assert_eq!(start(at).as_deref(), Some("2.0.2"), "a normal retry verifies the original layer");
    }

    #[test]
    fn nonregular_artifacts_do_not_block_or_discard_the_trial() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/../../image/init");
        for suffix in ["sum", "layer"] {
            let file = at.join(format!("2.0.2.{suffix}"));
            let held = at.join(format!("held-{suffix}"));
            fs::rename(&file, &held).unwrap();
            assert!(std::process::Command::new("mkfifo").arg(&file).status().unwrap().success());
            // The old picker blocks forever reading a checksum pipe without
            // a writer. Bound the test process itself, including its children.
            let out = std::process::Command::new("timeout").arg("5s").arg("sh").arg(script).arg("pick").arg(at).output().unwrap();
            assert!(out.status.success(), "picker must not block on a nonregular artifact");
            assert!(out.stderr.is_empty());
            assert_eq!(String::from_utf8(out.stdout).unwrap().trim(), "2.0.1");
            trial_name_kept(at);
            fs::remove_file(&file).unwrap();
            fs::rename(&held, &file).unwrap();
        }
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
    }

    #[test]
    fn oversized_checksum_does_not_discard_the_trial() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        let sum = at.join("2.0.2.sum");
        let original = fs::read(&sum).unwrap();
        let mut oversized = original.clone();
        oversized.extend(std::iter::repeat_n(b'a', 128 * 1024));
        fs::write(&sum, &oversized).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        trial_name_kept(at);
        assert!(fs::read(&sum).is_ok_and(|bytes| bytes == oversized));
        fs::write(&sum, original).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
    }

    #[test]
    fn linked_artifacts_remain_unresolved_even_when_readable() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        for suffix in ["sum", "layer"] {
            let file = at.join(format!("2.0.2.{suffix}"));
            let held = at.join(format!("held-{suffix}"));
            fs::rename(&file, &held).unwrap();
            std::os::unix::fs::symlink(&held, &file).unwrap();
            assert_eq!(start(at).as_deref(), Some("2.0.1"), "the update writer never produces linked artifacts");
            trial_name_kept(at);
            fs::remove_file(&file).unwrap();
            fs::rename(&held, &file).unwrap();
        }
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
    }

    #[test]
    fn unreadable_current_checksum_boots_base_without_declaring_damage() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        let sum = at.join("2.0.1.sum");
        let held = at.join("held-sum");
        fs::rename(&sum, &held).unwrap();
        std::os::unix::fs::symlink(&sum, &sum).unwrap();
        assert_eq!(start(at), None, "unverified current must not boot");
        assert!(!at.join("failed").exists(), "unresolved current is not confirmed damaged");
        put(at, None).all_is_well().unwrap();
        fs::remove_file(&sum).unwrap();
        fs::rename(&held, &sum).unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
    }

    #[test]
    fn confirmed_trial_checksum_mismatch_still_rolls_back() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        queued_update(at);
        fs::write(at.join("2.0.2.layer"), b"confirmed changed bytes").unwrap();
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        assert!(!at.join("next").exists(), "verified mismatch still abandons a trial");
        assert_eq!(fs::read(at.join("failed")).unwrap(), b"2.0.2\n");
        put(at, Some("2.0.1")).all_is_well().unwrap();
        assert!(!at.join("2.0.2.layer").exists());
    }



    fn fresh_stages(at: &Path) -> Vec<PathBuf> {
        fs::read_dir(at).unwrap().filter_map(|entry| {
            let entry = entry.unwrap();
            entry.file_name().to_str().filter(|name| name.starts_with(".incoming-")).map(|_| entry.path())
        }).collect()
    }

    fn staging_started(at: &Path) -> bool {
        // The regression runs against both the old fixed name and the new
        // owned sibling; either must actually exist before the streamed fault.
        at.join(".incoming").is_file() || fresh_stages(at).len() == 1
    }

    fn stale_alias(at: &Path, target: &str, hard: bool) -> PathBuf {
        let alias = at.join(".incoming");
        if hard {
            fs::hard_link(at.join(target), &alias).unwrap();
        } else {
            std::os::unix::fs::symlink(at.join(target), &alias).unwrap();
        }
        alias
    }

    #[test]
    fn stale_incoming_alias_cannot_damage_protected_bytes_on_failed_copy() {
        for hard in [false, true] {
            for target in [
                "2.0.1.layer", "2.0.1.sum", "2.0.1.news",
                "2.0.2.layer", "2.0.2.sum", "2.0.2.news", "current", "next", "starts",
            ] {
                let dir = tempfile::tempdir().unwrap();
                let at = dir.path();
                let public = key().verifying_key();
                queued_update(at);
                let good = keep_layer_bytes(at, "2.0.1");
                let trial = keep_layer_bytes(at, "2.0.2");
                let current = fs::read(at.join("current")).unwrap();
                let next = fs::read(at.join("next")).unwrap();
                let starts = fs::read(at.join("starts")).unwrap();
                let original = fs::read(at.join(target)).unwrap();
                let alias = stale_alias(at, target, hard);
                let mut broken = file("2.0.3", b"synthetic signed layer");
                *broken.last_mut().unwrap() ^= 1;
                assert_eq!(put(at, Some("2.0.1")).install(&broken[..], &public), Err(Refused::Damaged));
                assert_layer_kept(&good);
                assert_layer_kept(&trial);
                assert_eq!(fs::read(at.join("current")).unwrap(), current);
                assert_eq!(fs::read(at.join("next")).unwrap(), next);
                assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
                assert_eq!(fs::read(&alias).unwrap(), original, "stale alias must neither be opened nor removed");
                assert_eq!(fs::symlink_metadata(&alias).unwrap().file_type().is_symlink(), !hard);
                assert!(fresh_stages(at).is_empty());
                for suffix in ["layer", "sum", "news"] {
                    assert!(!at.join(format!("2.0.3.{suffix}")).exists());
                }
            }
        }
    }

    #[test]
    fn distinct_update_uses_its_own_stage_without_touching_stale_alias() {
        for hard in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let at = dir.path();
            let public = key().verifying_key();
            queued_update(at);
            let good = keep_layer_bytes(at, "2.0.1");
            let trial = keep_layer_bytes(at, "2.0.2");
            let original = fs::read(at.join("2.0.1.layer")).unwrap();
            let alias = stale_alias(at, "2.0.1.layer", hard);
            let manifest = put(at, Some("2.0.1")).install(&file("2.0.3", b"new signed layer")[..], &public).unwrap();
            assert_eq!(manifest.version, "2.0.3");
            assert_layer_kept(&good);
            assert_layer_kept(&trial);
            assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
            assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.3 0\n");
            assert_eq!(fs::read(&alias).unwrap(), original);
            assert_eq!(fs::symlink_metadata(&alias).unwrap().file_type().is_symlink(), !hard);
            assert!(fs::symlink_metadata(at.join("2.0.3.layer")).unwrap().file_type().is_file());
            assert_eq!(fs::read(at.join("2.0.3.layer")).unwrap(), b"new signed layer");
            assert!(fresh_stages(at).is_empty());
        }
    }

    #[test]
    fn blocked_promotion_removes_only_the_stage_owned_by_this_install() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        put(at, None).install(&file("2.0.1", b"known good layer")[..], &public).unwrap();
        put(at, Some("2.0.1")).all_is_well().unwrap();
        let good = keep_layer_bytes(at, "2.0.1");
        let alias = stale_alias(at, "2.0.1.sum", false);
        let old_sum = fs::read(&alias).unwrap();
        let other_stage = at.join(".incoming-unrelated");
        fs::hard_link(at.join("2.0.1.news"), &other_stage).unwrap();
        let old_news = fs::read(&other_stage).unwrap();
        // Deliberately no queued update here: exercise only the failed
        // rename and owned-stage cleanup, not queue transaction ordering.
        let blocked = at.join("2.0.3.layer");
        fs::create_dir(&blocked).unwrap();
        let result = put(at, Some("2.0.1")).install(&file("2.0.3", b"new signed layer")[..], &public);
        assert_eq!(result, Err(Refused::Save));
        assert_layer_kept(&good);
        assert_eq!(fs::read(&alias).unwrap(), old_sum);
        assert!(fs::symlink_metadata(&alias).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(&other_stage).unwrap(), old_news);
        assert_eq!(fresh_stages(at), vec![other_stage], "only the newly owned stage may be removed");
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert!(!at.join("next").exists());
        assert!(blocked.is_dir());
        assert!(!at.join("2.0.3.sum").exists() && !at.join("2.0.3.news").exists());
    }

    fn assert_no_install_draft(at: &Path, version: &str) {
        assert!(!at.join(".incoming").exists(), "refused update must leave no incoming draft");
        assert!(fresh_stages(at).is_empty(), "owned incoming stage must be cleaned");
        for suffix in ["layer", "sum", "news"] {
            assert!(!at.join(format!("{version}.{suffix}")).exists(), "refused new version must not publish artifacts");
        }
    }

    #[test]
    fn base_only_recovery_cannot_overwrite_known_good_version() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let current = fs::read(at.join("current")).unwrap();
        let next = fs::read(at.join("next")).unwrap();
        let starts = fs::read(at.join("starts")).unwrap();
        let hub = put(at, None);
        assert_eq!(hub.asleep().as_deref(), Some("2.0.1"));
        assert_eq!(hub.install(&file("2.0.1", b"other signed bytes of the same version")[..], &public), Err(Refused::Same));
        assert_layer_kept(&good);
        assert_layer_kept(&trial);
        assert_eq!(fs::read(at.join("current")).unwrap(), current);
        assert_eq!(fs::read(at.join("next")).unwrap(), next);
        assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
        assert!(!at.join(".incoming").exists());
        assert!(fresh_stages(at).is_empty());
    }

    #[test]
    fn queued_version_cannot_be_overwritten_even_with_identical_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let hub = put(at, Some("2.0.1"));
        hub.set_line("next", "2.0.2 1").unwrap();
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        for bytes in [b"queued trial".as_slice(), b"other signed trial bytes".as_slice()] {
            assert_eq!(hub.install(&file("2.0.2", bytes)[..], &public), Err(Refused::Same));
            assert_layer_kept(&good);
            assert_layer_kept(&trial);
            assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.2 1\n");
            assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
            assert!(!at.join(".incoming").exists());
            assert!(fresh_stages(at).is_empty());
        }
    }

    #[test]
    fn ambiguous_update_reference_refuses_install_before_staging() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let starts = fs::read(at.join("starts")).unwrap();
        let hub = put(at, Some("2.0.1"));
        for name in ["current", "next"] {
            let pointer = at.join(name);
            let held = at.join(format!("held-{name}"));
            let before = fs::read(&pointer).unwrap();
            fs::rename(&pointer, &held).unwrap();
            for target in [&pointer, &at.join("unavailable")] {
                std::os::unix::fs::symlink(target, &pointer).unwrap();
                assert_eq!(hub.install(&file("2.0.3", b"new signed bytes")[..], &public), Err(Refused::Save));
                assert!(fs::symlink_metadata(&pointer).unwrap().file_type().is_symlink());
                assert_eq!(fs::read(&held).unwrap(), before);
                assert_no_install_draft(at, "2.0.3");
                assert_layer_kept(&good);
                assert_layer_kept(&trial);
                assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
                fs::remove_file(&pointer).unwrap();
            }
            fs::write(&pointer, "incomplete reference").unwrap();
            assert_eq!(hub.install(&file("2.0.3", b"new signed bytes")[..], &public), Err(Refused::Save));
            assert_eq!(fs::read(&pointer).unwrap(), b"incomplete reference");
            assert_no_install_draft(at, "2.0.3");
            fs::remove_file(&pointer).unwrap();
            fs::rename(&held, &pointer).unwrap();
        }
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.2 0\n");
    }

    // The signed header fits in the reader's first buffer. Change a reference
    // only on a later read, while the large synthetic layer is copied.
    struct DuringCopy<F> {
        bytes: std::io::Cursor<Vec<u8>>,
        change: Option<F>,
    }

    impl<F: FnOnce() -> io::Result<()>> Read for DuringCopy<F> {
        fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
            if self.bytes.position() != 0 && let Some(change) = self.change.take() {
                change()?;
            }
            self.bytes.read(to)
        }
    }

    #[test]
    fn reference_becoming_unreadable_during_copy_refuses_publication() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let starts = fs::read(at.join("starts")).unwrap();
        let next = at.join("next");
        let held = at.join("held-next");
        let source = DuringCopy {
            bytes: std::io::Cursor::new(file("2.0.3", &vec![b'x'; 128 * 1024])),
            change: Some(|| {
                assert!(staging_started(at), "reference fault must occur after staging began");
                fs::rename(&next, &held)?;
                std::os::unix::fs::symlink(&next, &next)
            }),
        };
        let hub = put(at, Some("2.0.1"));
        assert_eq!(hub.install(source, &public), Err(Refused::Save));
        assert!(fs::symlink_metadata(&next).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(&held).unwrap(), b"2.0.2 0\n");
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
        assert_layer_kept(&good);
        assert_layer_kept(&trial);
        assert_no_install_draft(at, "2.0.3");
    }

    #[test]
    fn version_becoming_referenced_during_copy_is_not_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let hub = put(at, Some("2.0.1"));
        // An older unreferenced set can still be on the card until cleanup.
        hub.install(&file("2.0.3", b"older signed version three bytes")[..], &public).unwrap();
        hub.install(&file("2.0.2", b"other trial bytes")[..], &public).unwrap();
        let previously_unreferenced = keep_layer_bytes(at, "2.0.3");
        let good = keep_layer_bytes(at, "2.0.1");
        let starts = fs::read(at.join("starts")).unwrap();
        let source = DuringCopy {
            bytes: std::io::Cursor::new(file("2.0.3", &vec![b'x'; 128 * 1024])),
            change: Some(|| {
                assert!(staging_started(at), "collision must occur after staging began");
                fs::write(at.join("next"), b"2.0.3 0\n")
            }),
        };
        assert_eq!(hub.install(source, &public), Err(Refused::Same));
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.3 0\n");
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
        assert_layer_kept(&previously_unreferenced);
        assert_layer_kept(&good);
        assert!(!at.join(".incoming").exists());
        assert!(fresh_stages(at).is_empty());
    }


    fn opened_stage_name(at: &Path) -> PathBuf {
        let stages = fresh_stages(at);
        if stages.len() == 1 {
            stages[0].clone()
        } else {
            let legacy = at.join(".incoming");
            assert!(legacy.is_file(), "copy must have opened a stage already");
            legacy
        }
    }

    #[test]
    fn changed_stage_name_refuses_publication_and_keeps_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let starts = fs::read(at.join("starts")).unwrap();
        let held = at.join("moved-open-stage");
        let changed = std::cell::RefCell::new(None);
        let layer = vec![b'x'; 128 * 1024];
        let source = DuringCopy {
            bytes: std::io::Cursor::new(file("2.0.3", &layer)),
            change: Some(|| {
                let stage = opened_stage_name(at);
                fs::rename(&stage, &held)?;
                fs::write(&stage, b"unrelated replacement file")?;
                *changed.borrow_mut() = Some(stage);
                Ok(())
            }),
        };
        let result = put(at, Some("2.0.1")).install(source, &public);
        assert_eq!(result, Err(Refused::Save));
        let replacement = changed.into_inner().expect("stage name changed during the copy");
        assert_eq!(fs::read(&replacement).unwrap(), b"unrelated replacement file", "the changed name is not ours to remove");
        assert!(fs::read(&held).is_ok_and(|bytes| bytes == layer), "copy finished on the original opened file");
        assert_layer_kept(&good);
        assert_layer_kept(&trial);
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.2 0\n");
        assert_eq!(fs::read(at.join("starts")).unwrap(), starts);
        for suffix in ["layer", "sum", "news"] {
            assert!(!at.join(format!("2.0.3.{suffix}")).exists());
        }
    }

    #[test]
    fn late_refusal_does_not_remove_a_replacement_stage_name() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let next = at.join("next");
        let held_next = at.join("held-next");
        let held_stage = at.join("moved-open-stage");
        let changed = std::cell::RefCell::new(None);
        let source = DuringCopy {
            bytes: std::io::Cursor::new(file("2.0.3", &vec![b'x'; 128 * 1024])),
            change: Some(|| {
                let stage = opened_stage_name(at);
                fs::rename(&stage, &held_stage)?;
                fs::write(&stage, b"unrelated replacement file")?;
                *changed.borrow_mut() = Some(stage);
                fs::rename(&next, &held_next)?;
                std::os::unix::fs::symlink(&next, &next)
            }),
        };
        let result = put(at, Some("2.0.1")).install(source, &public);
        assert_eq!(result, Err(Refused::Save));
        let replacement = changed.into_inner().expect("stage name changed during the copy");
        assert_eq!(fs::read(&replacement).unwrap(), b"unrelated replacement file", "refusal cleanup must not remove a different file");
        assert!(held_stage.is_file());
        assert!(fs::symlink_metadata(&next).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(&held_next).unwrap(), b"2.0.2 0\n");
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_layer_kept(&good);
        assert_layer_kept(&trial);
        for suffix in ["layer", "sum", "news"] {
            assert!(!at.join(format!("2.0.3.{suffix}")).exists());
        }
    }

    #[test]
    fn unreferenced_failed_version_can_be_retried_without_losing_current() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let good = keep_layer_bytes(at, "2.0.1");
        for _ in 0..TRIES {
            assert_eq!(start(at).as_deref(), Some("2.0.2"));
        }
        assert_eq!(start(at).as_deref(), Some("2.0.1"));
        assert!(!at.join("next").exists());
        assert_eq!(fs::read(at.join("failed")).unwrap(), b"2.0.2\n");
        let hub = put(at, Some("2.0.1"));
        let retry = hub.install(&file("2.0.2", b"new signed retry")[..], &public).unwrap();
        assert_eq!(retry.version, "2.0.2");
        assert_layer_kept(&good);
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.2 0\n");
        assert_eq!(fs::read(at.join("2.0.2.layer")).unwrap(), b"new signed retry");
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
    }


    fn failed_distinct_replacement_keeps_queue(blocker: &str) {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let hub = put(at, Some("2.0.1"));
        hub.set_line("next", "2.0.2 1").unwrap();
        hub.set_line("starts", "1").unwrap();
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let blocked = at.join(blocker);
        fs::create_dir(&blocked).unwrap();
        let result = hub.install(&file("2.0.3", b"distinct signed layer")[..], &public);
        assert_eq!(result, Err(Refused::Save));
        assert_eq!(fs::read(at.join("next")).ok().as_deref(), Some(b"2.0.2 1\n".as_slice()), "failed replacement must leave the queued trial and its try count intact");
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_layer_kept(&good);
        assert_layer_kept(&trial);
        assert!(fresh_stages(at).is_empty());
        // The global bad-start counter is reset just before publishing next,
        // not a trial's own count. If that last publication fails, the old
        // queued trial is still scheduled with its original count.
        let starts = if blocker == ".next.new" { b"0\n" } else { b"1\n" };
        assert_eq!(fs::read(at.join("starts")).unwrap(), starts);

        // The ordinary healthy-current cleanup and next boot must still
        // recognize this trial; unreferenced partial replacement artifacts
        // may be reclaimed by the normal cleanup.
        fs::remove_dir(blocked).unwrap();
        hub.all_is_well().unwrap();
        assert_layer_kept(&good);
        assert_layer_kept(&trial);
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.2 1\n");
        assert_eq!(start(at).as_deref(), Some("2.0.2"));
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.2 2\n");
    }

    #[test]
    fn failed_replacement_layer_rename_keeps_queued_trial() {
        failed_distinct_replacement_keeps_queue("2.0.3.layer");
    }

    #[test]
    fn failed_replacement_checksum_write_keeps_queued_trial() {
        failed_distinct_replacement_keeps_queue("2.0.3.sum");
    }

    #[test]
    fn failed_replacement_news_write_keeps_queued_trial() {
        failed_distinct_replacement_keeps_queue("2.0.3.news");
    }

    #[test]
    fn failed_replacement_start_counter_write_keeps_queued_trial() {
        failed_distinct_replacement_keeps_queue(".starts.new");
    }

    #[test]
    fn failed_replacement_next_publication_keeps_queued_trial() {
        failed_distinct_replacement_keeps_queue(".next.new");
    }

    #[test]
    fn successful_distinct_replacement_still_schedules_the_new_trial() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path();
        let public = key().verifying_key();
        queued_update(at);
        let good = keep_layer_bytes(at, "2.0.1");
        let trial = keep_layer_bytes(at, "2.0.2");
        let hub = put(at, Some("2.0.1"));
        hub.set_line("next", "2.0.2 1").unwrap();
        hub.set_line("starts", "1").unwrap();
        let manifest = hub.install(&file("2.0.3", b"distinct signed layer")[..], &public).unwrap();
        assert_eq!(fs::read(at.join("current")).unwrap(), b"2.0.1\n");
        assert_eq!(fs::read(at.join("next")).unwrap(), b"2.0.3 0\n");
        assert_eq!(fs::read(at.join("starts")).unwrap(), b"0\n");
        assert_layer_kept(&good);
        assert_layer_kept(&trial);
        assert_eq!(fs::read(at.join("2.0.3.layer")).unwrap(), b"distinct signed layer");
        assert_eq!(fs::read_to_string(at.join("2.0.3.sum")).unwrap().trim(), manifest.sha256);
        assert_eq!(fs::read_to_string(at.join("2.0.3.news")).unwrap().trim(), manifest.news);
        assert!(fresh_stages(at).is_empty());
        assert_eq!(start(at).as_deref(), Some("2.0.3"));
    }

    #[test]
    fn files_that_were_changed_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let hub = put(dir.path(), None);
        let public = key().verifying_key();
        let good = file("2.0.1", b"layer one");
        let changed = |from: &str, to: &str| String::from_utf8(good.clone()).unwrap().replace(from, to).into_bytes();
        let mut other = Vec::new();
        make(b"x", "2.0.1", "card-2", "", &key(), &mut other).unwrap();
        let mut stranger = Vec::new();
        make(b"layer one", "2.0.1", "card-1", "", &SigningKey::from_bytes(&[8; 32]), &mut stranger).unwrap();
        for (bad, why) in [
            (changed("2.0.1", "2.0.9"), Refused::Signature),
            (changed("layer one", "layer two"), Refused::Damaged),
            (changed("layer one", "layer one and more"), Refused::Damaged),
            (good[..good.len() - 1].to_vec(), Refused::Damaged),
            (good[..40].to_vec(), Refused::NotAnUpdate),
            (b"%PDF-1.7\n\n\n".to_vec(), Refused::NotAnUpdate),
            (vec![], Refused::NotAnUpdate),
            (other, Refused::OtherBase),
            (stranger, Refused::Signature),
        ] {
            assert_eq!(hub.install(&bad[..], &public), Err(why));
        }
        assert!(hub.next().is_none());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0, "nothing is left over");
    }

    #[test]
    fn versions_cannot_lead_anywhere_else() {
        for bad in ["", "../x", "a b", ".hidden", "-rf", "a/b", "a\nb", &"x".repeat(41)] {
            assert!(make(b"x", bad, "card-1", "", &key(), &mut Vec::new()).is_err(), "{bad:?}");
        }
    }
}
