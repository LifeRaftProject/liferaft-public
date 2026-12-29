//! The guest shelf: a folder that holds only what the owner chose to share.
//!
//! The guest website runs as its own user and can read nothing else, so a
//! mistake in the website still can't show a guest something that was not put
//! here. Each change builds a complete new folder beside the old one and then
//! switches to it in a single step. Phones in the middle of a download keep
//! the file they opened, and nobody is disconnected.
//!
//! An earlier shelf is eligible as fallback only when all of its items are
//! still explicitly selected. An older release's unverified `previous` name
//! is ignored until a successful publication checks the choice. If no safe
//! shelf can be read, guests still get the advice and phone numbers built in.

use crate::catalog::{Catalog, Item, Kind};
use crate::keep::{Card, Disk};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

/// Keys of the items guests may see. Empty means nothing is shared.
pub type Selection = BTreeSet<String>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ShelfItem {
    #[serde(flatten)]
    pub item: Item,
    pub crc32: u32,
    /// When the original last changed, in seconds. Says if `crc32` still holds.
    pub modified: u64,
    /// A plain-text copy exists, for search.
    pub text: bool,
    /// Makes a corrected copy count as a change.
    pub text_crc32: u32,
    /// The copy can also be read page by page, without a PDF app.
    pub readable: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u32,
    /// Changes whenever the content does.
    pub rev: String,
    pub items: Vec<ShelfItem>,
}

/// How a file gets onto the shelf.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// A second name for the same file. No space used, and the back room can
    /// stay closed to the guest user. Copies when the two are on different
    /// drives.
    Link,
    /// A pointer to the original. For trying things out on a computer only.
    Point,
}

/// Where shelves are kept.
#[derive(Clone, Debug)]
pub struct Store {
    root: PathBuf,
    place: Place,
    #[cfg(test)]
    before_app_copy: Option<fn(&Item, &Path) -> io::Result<()>>,
}

/// A shelf that is open for reading.
#[derive(Clone, Debug)]
pub struct Shelf {
    pub dir: PathBuf,
    pub manifest: Manifest,
}

/// An unreadable private state is not a new installation. Until a readable
/// restart prepares the shelf successfully, only built-in guides are served.
const STATE_UNREADABLE: &str = "hub-state-unreadable";
const SELECTION_UNCERTAIN: &str = "hub-selection-uncertain";

/// A fallback that has been checked against the new explicit selection. The
/// legacy `previous` pointer may contain deselected keys and is never served.
pub const SAFE_PREVIOUS: &str = "previous-safe";
const LEGACY_PREVIOUS: &str = "previous";

/// A shelf name must lead directly to a revision beneath `shelves`. Missing
/// is different from an uncertain or malformed reference.
fn pointer(root: &Path, name: &str) -> io::Result<Option<PathBuf>> {
    let target = match fs::read_link(root.join(name)) {
        Ok(target) => target,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    if revision(&target).is_none() {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid guest shelf reference"));
    }
    Ok(Some(target))
}

fn revision(target: &Path) -> Option<&str> {
    let rev = target.to_str()?.strip_prefix("shelves/")?;
    (rev.len() == 16 && rev.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then_some(rev)
}

fn open_target(root: &Path, target: &Path) -> io::Result<Shelf> {
    let rev = revision(target).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid guest shelf reference"))?;
    let path = root.join(target);
    if !fs::symlink_metadata(root.join("shelves"))?.is_dir()
        || !fs::symlink_metadata(&path)?.is_dir()
        || !fs::symlink_metadata(path.join("shelf.json"))?.is_file()
    {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid guest shelf folder"));
    }
    let shelf = Shelf::open(&path)?;
    if shelf.manifest.rev != rev {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "guest shelf revision does not match its reference"));
    }
    Ok(shelf)
}

fn marker_present(root: &Path, name: &str) -> bool {
    !matches!(fs::symlink_metadata(root.join(name)), Err(e) if e.kind() == io::ErrorKind::NotFound)
}

pub fn state_reads_restricted(root: &Path) -> bool {
    marker_present(root, STATE_UNREADABLE) || selection_reads_uncertain(root)
}

/// A pending withdrawal has not yet durably recorded its private intent. A
/// preceding shelf alone can no longer establish what the owner authorized.
pub fn selection_reads_uncertain(root: &Path) -> bool {
    marker_present(root, SELECTION_UNCERTAIN)
}

/// Empty durable marker; never contains private settings and never follows a
/// pre-existing link.
fn restrict_reads(root: &Path, name: &str) -> io::Result<()> {
    match fs::OpenOptions::new().create_new(true).write(true).open(root.join(name)) {
        Ok(marker) => marker.sync_all()?,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e),
    }
    fs::File::open(root)?.sync_all()
}

pub fn restrict_state_reads(root: &Path) -> io::Result<()> {
    restrict_reads(root, STATE_UNREADABLE)
}

pub fn restrict_selection_reads(root: &Path) -> io::Result<()> {
    restrict_reads(root, SELECTION_UNCERTAIN)
}

fn allow_reads(root: &Path, name: &str) -> io::Result<()> {
    match fs::remove_file(root.join(name)) {
        Ok(()) => fs::File::open(root)?.sync_all(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

pub fn allow_state_reads(root: &Path) -> io::Result<()> {
    allow_reads(root, STATE_UNREADABLE)
}

pub fn allow_selection_reads(root: &Path) -> io::Result<()> {
    allow_reads(root, SELECTION_UNCERTAIN)
}

impl Shelf {
    pub fn open(dir: &Path) -> io::Result<Shelf> {
        let dir = dir.canonicalize()?;
        let text = fs::read(dir.join("shelf.json"))?;
        let manifest: Manifest = serde_json::from_slice(&text).map_err(io::Error::other)?;
        if manifest.version != 1 {
            return Err(io::Error::other("this shelf was made by another version of Life Raft"));
        }
        if manifest.rev != fingerprint(&manifest.items)? {
            return Err(io::Error::other("the list of this shelf is damaged"));
        }
        Ok(Shelf { dir, manifest })
    }

    /// The newest shelf that can be read, or an empty one. The guest site
    /// always has something to work with.
    pub fn best(root: &Path) -> Shelf {
        if state_reads_restricted(root) {
            return Self::empty(root);
        }
        let found = ["current", SAFE_PREVIOUS].iter().find_map(|name| {
            // If a pointer itself is uncertain, stop instead of guessing at
            // another shelf. A missing or damaged manifest may use the checked fallback.
            match pointer(root, name) {
                Ok(Some(target)) => match open_target(root, &target) {
                    Ok(shelf) => Some(shelf),
                    Err(e) if e.kind() == io::ErrorKind::InvalidData => Some(Self::empty(root)),
                    Err(_) => None,
                },
                Ok(None) => None,
                Err(_) => Some(Self::empty(root)),
            }
        });
        if state_reads_restricted(root) {
            return Self::empty(root);
        }
        found.unwrap_or_else(|| Self::empty(root))
    }

    fn empty(root: &Path) -> Shelf {
        Shelf {
            dir: root.join("nothing"),
            manifest: Manifest { version: 1, rev: "empty".into(), items: Vec::new() },
        }
    }

    pub fn get(&self, key: &str) -> Option<&ShelfItem> {
        self.manifest.items.iter().find(|i| i.item.key == key)
    }

    /// The path of a shared file. The name comes from the shelf's own list,
    /// never from a web address.
    pub fn path(&self, item: &ShelfItem) -> PathBuf {
        self.dir.join("files").join(&item.item.file)
    }

    /// The text copy of an item.
    pub fn text(&self, item: &ShelfItem) -> Option<PathBuf> {
        item.text.then(|| self.dir.join("text").join(format!("{}.txt", item.item.key)))
    }

    /// The pages of an item's text, first page first.
    pub fn pages(&self, item: &ShelfItem) -> Vec<String> {
        self.text(item).map_or(vec![], |path| read_pages(&path))
    }
}

/// Splits a text copy into pages. Copies are made with one form feed after
/// each page.
pub fn read_pages(path: &Path) -> Vec<String> {
    let Ok(bytes) = fs::read(path) else { return Vec::new() };
    let text = String::from_utf8_lossy(&bytes);
    let mut pages: Vec<String> = text.split('\u{c}').map(str::to_string).collect();
    if pages.last().is_some_and(|p| p.trim().is_empty()) {
        pages.pop();
    }
    pages
}

impl Store {
    pub fn new(root: impl Into<PathBuf>, place: Place) -> Store {
        Store {
            root: root.into(),
            place,
            #[cfg(test)]
            before_app_copy: None,
        }
    }

    /// The name that always leads to the shelf guests see now.
    pub fn current_path(&self) -> PathBuf {
        self.root.join("current")
    }

    pub fn current(&self) -> io::Result<Shelf> {
        let target = pointer(&self.root, "current")?.ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
        open_target(&self.root, &target)
    }

    /// Builds a new shelf and makes it the current one. On any error the
    /// current shelf stays as it was. `text` is the folder of text copies.
    pub fn publish(&self, catalog: &Catalog, selection: &Selection, text: Option<&Path>) -> io::Result<Manifest> {
        self.publish_with(catalog, selection, text, || Ok(()))
    }

    /// Records owner authority after a verified shelf is built but before its
    /// reference is changed. A failed build never changes owner authority.
    pub fn publish_with(&self, catalog: &Catalog, selection: &Selection, text: Option<&Path>,
        before_switch: impl FnOnce() -> io::Result<()>) -> io::Result<Manifest> {
        let mut chosen = Vec::new();
        for key in selection {
            let item = catalog
                .get(key)
                .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, format!("{key} is no longer on this device")))?;
            chosen.push(item);
        }
        // Do not build, replace or clean up a revision while an existing
        // reference cannot be interpreted safely.
        for name in ["current", SAFE_PREVIOUS, LEGACY_PREVIOUS] {
            pointer(&self.root, name)?;
        }
        let shelves = self.root.join("shelves");
        fs::create_dir_all(&shelves)?;
        if !fs::symlink_metadata(&shelves)?.is_dir() {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid guest shelf folder"));
        }
        let known = self.current().ok();
        let draft = shelves.join(format!(".draft-{}", crate::hex(&crate::random::<6>())));
        let result = self.build(&draft, &chosen, text, known.as_ref()).and_then(|manifest| {
            let target = shelves.join(&manifest.rev);
            let relative = Path::new("shelves").join(&manifest.rev);
            match fs::symlink_metadata(&target) {
                Ok(meta) if !meta.is_dir() => return Err(io::Error::other("invalid guest shelf folder")),
                Ok(_) => match open_target(&self.root, &relative) {
                    Ok(_) => (),
                    // A missing or confirmed damaged manifest can be rebuilt.
                    // A real read error or unexpected shape must not erase it.
                    Err(e) if e.kind() == io::ErrorKind::NotFound
                        || e.kind() == io::ErrorKind::Other && e.raw_os_error().is_none() => fs::remove_dir_all(&target)?,
                    Err(e) => return Err(e),
                },
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                Err(e) => return Err(e),
            }
            if target.exists() {
                fs::remove_dir_all(&draft)?;
            } else {
                fs::rename(&draft, &target)?;
            }
            // All of it has to be on the card before a name leads to it, and
            // the new name before anything older is thrown away.
            Disk.settle(&shelves)?;
            open_target(&self.root, &relative)?;
            before_switch()?;
            self.switch(&manifest.rev, selection)?;
            Ok(manifest)
        });
        if result.is_err() {
            let _ = fs::remove_dir_all(&draft);
        } else {
            self.tidy();
        }
        result
    }

    fn build(&self, dir: &Path, chosen: &[&Item], text: Option<&Path>, known: Option<&Shelf>) -> io::Result<Manifest> {
        fs::create_dir(dir)?;
        fs::create_dir(dir.join("files"))?;
        fs::create_dir(dir.join("text"))?;
        let mut items = Vec::new();
        for item in chosen {
            let meta = fs::symlink_metadata(&item.path)?;
            if !meta.is_file() {
                return Err(io::Error::other(format!("{} is not a plain file", item.file)));
            }
            let target = dir.join("files").join(&item.file);
            let meta = if item.kind == Kind::App {
                // An in-place update must never rewrite an approved guest copy.
                #[cfg(test)]
                if let Some(before) = self.before_app_copy {
                    before(item, &target)?;
                }
                copy_app(item, &target)?
            } else {
                self.put(&item.path, &target)?;
                meta
            };
            let copy = text.map(|t| t.join(format!("{}.txt", item.key))).filter(|p| p.is_file());
            if let Some(copy) = &copy {
                self.put(copy, &dir.join("text").join(format!("{}.txt", item.key)))?;
            }
            // These are gigabytes and never go in a phone pack, so they need
            // no checksum here.
            let modified = seconds(&meta);
            let crc32 = match item.kind {
                Kind::Archive | Kind::Map => 0,
                Kind::App => checksum(&target)?,
                _ => match known.and_then(|k| k.get(&item.key)) {
                    Some(k) if k.item.bytes == meta.len() && k.modified == modified => k.crc32,
                    _ => checksum(&item.path)?,
                },
            };
            items.push(ShelfItem {
                item: Item { bytes: meta.len(), path: PathBuf::new(), ..(*item).clone() },
                crc32,
                modified,
                text: copy.is_some(),
                text_crc32: copy.as_deref().map_or(Ok(0), checksum)?,
                readable: item.kind != Kind::Map && copy.is_some_and(|c| crate::reader::readable(&read_pages(&c))),
            });
        }
        let manifest = Manifest { version: 1, rev: fingerprint(&items)?, items };
        write_new(&dir.join("shelf.json"), &serde_json::to_vec_pretty(&manifest)?)?;
        for folder in [&dir.join("files"), &dir.join("text"), dir] {
            Disk.settle(folder)?;
        }
        Ok(manifest)
    }

    fn put(&self, from: &Path, to: &Path) -> io::Result<()> {
        match self.place {
            #[cfg(unix)]
            Place::Point => std::os::unix::fs::symlink(from.canonicalize()?, to),
            #[cfg(not(unix))]
            Place::Point => fs::copy(from, to).map(|_| ()),
            Place::Link => match fs::hard_link(from, to) {
                Err(e) if e.kind() == io::ErrorKind::CrossesDevices => {
                    eprintln!("{} is on another drive, so it is copied", from.display());
                    fs::copy(from, to)?;
                    fs::File::open(to)?.sync_all()
                }
                other => other,
            },
        }
    }

    /// Retire any untrusted fallback before changing current. A usable prior
    /// shelf must contain only keys in the new explicit selection. Import a
    /// legacy reference only after this check, never on the guest read path.
    fn switch(&self, rev: &str, selection: &Selection) -> io::Result<()> {
        let new = Path::new("shelves").join(rev);
        let current = pointer(&self.root, "current")?;
        let previous = pointer(&self.root, SAFE_PREVIOUS)?;
        let legacy = pointer(&self.root, LEGACY_PREVIOUS)?;
        let old = current.as_ref().and_then(|target| open_target(&self.root, target).ok());
        let subset = |shelf: &Shelf| shelf.manifest.items.iter().all(|i| selection.contains(&i.item.key));
        let in_old = |shelf: &Shelf, old: &Shelf| shelf.manifest.items.iter().all(|i| old.get(&i.item.key).is_some());
        // A fallback made visible before commit must also be allowed by the
        // existing choice. A legacy reference has no such proof when current
        // is unreadable; never authorize it merely because new choices include it.
        let fallback = current.as_ref().filter(|target| *target != &new && old.as_ref().is_some_and(|s| subset(s)))
            .or_else(|| previous.as_ref().filter(|target| *target != &new && open_target(&self.root, target).is_ok_and(|s| {
                subset(&s) && old.as_ref().is_none_or(|old| in_old(&s, old))
            })))
            .or_else(|| legacy.as_ref().filter(|target| *target != &new && old.as_ref().is_some_and(|old| {
                open_target(&self.root, target).is_ok_and(|s| subset(&s) && in_old(&s, old))
            })));
        if fallback != previous.as_ref() {
            if let Some(target) = fallback {
                self.point(SAFE_PREVIOUS, target)?;
            } else if previous.is_some() {
                fs::remove_file(self.root.join(SAFE_PREVIOUS))?;
            }
        }
        if legacy.is_some() {
            fs::remove_file(self.root.join(LEGACY_PREVIOUS))?;
        }
        // Persist the restricted fallback before making the new choice visible.
        Disk.settle(&self.root)?;
        self.point("current", &new)?;
        Disk.settle(&self.root)
    }

    fn point(&self, name: &str, to: &Path) -> io::Result<()> {
        #[cfg(unix)]
        {
            let next = self.root.join(".next");
            let _ = fs::remove_file(&next);
            std::os::unix::fs::symlink(to, &next)?;
            fs::rename(&next, self.root.join(name))
        }
        #[cfg(not(unix))]
        {
            let _ = (name, to);
            Err(io::Error::other("the shelf needs Linux"))
        }
    }

    /// A shelf with an unavailable choice must not remain reachable, even as
    /// the fallback, while the owner is waiting to review that choice. No
    /// earlier, deselected item may become visible through that fallback.
    pub fn withdraw_pending(&self, active: &Selection, pending: &Selection) -> io::Result<()> {
        if pending.is_empty() {
            return Ok(());
        }
        let mut removed = false;
        // Remove the fallback first so it cannot become active when current is removed.
        for name in [LEGACY_PREVIOUS, SAFE_PREVIOUS, "current"] {
            let path = self.root.join(name);
            if name != LEGACY_PREVIOUS && pointer(&self.root, name).ok().flatten()
                .and_then(|target| open_target(&self.root, &target).ok()).is_some_and(|s| {
                    s.manifest.items.iter().all(|i| active.contains(&i.item.key) && !pending.contains(&i.item.key))
                }) {
                continue;
            }
            match fs::remove_file(path) {
                Ok(()) => removed = true,
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                Err(e) => return Err(e),
            }
        }
        if removed {
            Disk.settle(&self.root)?;
            self.tidy();
        }
        Ok(())
    }

    /// Frees the room of a file that leaves the library. The shelf from before
    /// may still hold on to it.
    pub fn forget(&self, key: &str) {
        let mut removed = false;
        for name in [LEGACY_PREVIOUS, SAFE_PREVIOUS] {
            if pointer(&self.root, name).ok().flatten().and_then(|target| open_target(&self.root, &target).ok())
                .is_some_and(|s| s.get(key).is_some()) && fs::remove_file(self.root.join(name)).is_ok()
            {
                removed = true;
            }
        }
        if removed {
            self.tidy();
        }
    }

    /// Keeps the referenced shelves. When any reference is uncertain, don't
    /// remove possibly live files. Legacy references are retired at publication.
    fn tidy(&self) {
        let mut used = Vec::new();
        for name in ["current", SAFE_PREVIOUS, LEGACY_PREVIOUS] {
            match pointer(&self.root, name) {
                Ok(Some(target)) => {
                    match fs::symlink_metadata(self.root.join(&target)) {
                        Ok(meta) if meta.is_dir() => (),
                        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                        _ => return,
                    }
                    used.extend(target.file_name().map(|n| n.to_os_string()));
                }
                Ok(None) => (),
                Err(_) => return,
            }
        }
        let shelves = self.root.join("shelves");
        if !fs::symlink_metadata(&shelves).is_ok_and(|meta| meta.is_dir()) {
            return;
        }
        let Ok(entries) = fs::read_dir(shelves) else { return };
        for entry in entries.flatten().filter(|e| !used.contains(&e.file_name())) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Read at most one byte beyond the reviewed size, even if the source
/// keeps growing. Only the verified guest copy describes the download.
#[cfg(unix)]
fn copy_app(item: &Item, target: &Path) -> io::Result<fs::Metadata> {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

    let limit = item.bytes.checked_add(1).ok_or_else(|| io::Error::other("invalid app size"))?;
    let input = fs::File::open(&item.path)?;
    let mode = input.metadata()?.permissions().mode() & 0o666;
    let mut output = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(target)?;
    let copied = io::copy(&mut input.take(limit), &mut output)?;
    let staged = output.metadata()?;
    if copied != item.bytes || staged.len() != item.bytes
        || crate::catalog::app_key(&item.id, &item.file, target)? != item.key
    {
        return Err(io::Error::other("phone app changed since review"));
    }
    output.set_permissions(fs::Permissions::from_mode(mode))?;
    output.sync_all()?;
    Ok(staged)
}

// Do not create a guest copy without private staging permissions.
#[cfg(not(unix))]
fn copy_app(_item: &Item, _target: &Path) -> io::Result<fs::Metadata> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "private app staging is unavailable on this platform"))
}

/// Changes whenever anything on the list does.
fn fingerprint(items: &[ShelfItem]) -> io::Result<String> {
    use sha2::{Digest, Sha256};
    Ok(crate::hex(&Sha256::digest(serde_json::to_vec(items)?))[..16].to_string())
}

fn seconds(meta: &fs::Metadata) -> u64 {
    let since = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok());
    since.map_or(0, |d| d.as_secs())
}

fn checksum(path: &Path) -> io::Result<u32> {
    let mut file = fs::File::open(path)?;
    let mut hash = crc32fast::Hasher::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        match file.read(&mut buffer)? {
            0 => return Ok(hash.finalize()),
            n => hash.update(&buffer[..n]),
        }
    }
}

/// Writes a new file and waits until it is safely on the card.
fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::catalog::tests::sample;

    fn pick(keys: &[&str]) -> Selection {
        keys.iter().map(|k| k.to_string()).collect()
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut out: Vec<_> =
            fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        out.sort();
        out
    }

    #[test]
    fn curated_app_overrun_stops_after_one_extra_byte() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let app = catalog.download("app-meshtastic").unwrap();
        fs::write(&app.path, [b'X'; 4096]).unwrap();
        let target = dir.path().join("partial");
        assert!(copy_app(app, &target).is_err());
        assert_eq!(fs::metadata(target).unwrap().len(), app.bytes + 1);
    }

    #[test]
    fn curated_manifest_describes_verified_copy_after_source_changes() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let app = catalog.download("app-meshtastic").unwrap();
        let mut store = Store::new(dir.path().join("share"), Place::Link);
        // The source is short at stat time, then restored before the copy.
        fs::write(&app.path, b"x").unwrap();
        fs::File::open(&app.path).unwrap().set_modified(std::time::UNIX_EPOCH).unwrap();
        store.before_app_copy = Some(|item, _| fs::write(&item.path, b"an app"));
        store.publish(&catalog, &pick(&[&app.key]), None).unwrap();
        let shelf = store.current().unwrap();
        let entry = shelf.get(&app.key).unwrap();
        let staged = fs::metadata(shelf.path(entry)).unwrap();
        assert_eq!(staged.len(), app.bytes);
        assert_eq!(entry.item.bytes, staged.len());
        assert_eq!(entry.modified, seconds(&staged));
    }

    #[test]
    fn curated_copy_failure_discards_the_draft_without_changing_approval() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let app = catalog.download("app-meshtastic").unwrap();
        let other = catalog.download("app-meshcore").unwrap();
        let root = dir.path().join("share");
        let mut store = Store::new(&root, Place::Link);
        let old = store.publish(&catalog, &pick(&[&app.key]), None).unwrap();
        let chosen = pick(&[&other.key]);
        let fail = || panic!("failed build must not commit approval");
        store.before_app_copy = Some(|_, path| {
            fs::write(path, b"partial")?;
            Err(io::ErrorKind::StorageFull.into())
        });
        let err = store.publish_with(&catalog, &chosen, None, fail).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::StorageFull);
        store.before_app_copy = None;
        let original = fs::read(&other.path).unwrap();
        fs::write(&other.path, [b'X'; 4096]).unwrap();
        assert!(store.publish_with(&catalog, &chosen, None, fail).is_err());
        let shelf = store.current().unwrap();
        assert_eq!(shelf.manifest, old);
        assert_eq!(names(&root.join("shelves")), [old.rev]);
        assert_eq!(fs::read(shelf.path(shelf.get(&app.key).unwrap())).unwrap(), b"an app");
        fs::write(&other.path, original).unwrap();
        store.publish(&catalog, &chosen, None).unwrap();
        let current = store.current().unwrap();
        assert!(current.get(&other.key).is_some() && current.get(&app.key).is_none());
    }

    #[test]
    fn only_chosen_items_reach_the_shelf() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let store = Store::new(dir.path().join("share"), Place::Link);
        assert!(store.current().is_err());

        store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        let shelf = store.current().unwrap();
        assert_eq!(names(&shelf.dir.join("files")), ["food-en.pdf", "water-en.pdf"]);
        assert!(shelf.get("cert-en").is_none());
        // The list guests' phones can cause to be read says nothing about
        // where the originals are.
        let list = fs::read_to_string(shelf.dir.join("shelf.json")).unwrap();
        assert!(!list.contains("documents"), "{list}");

        store.publish(&catalog, &pick(&[]), None).unwrap();
        assert!(names(&store.current().unwrap().dir.join("files")).is_empty());
    }

    #[test]
    fn a_failed_change_leaves_guests_as_they_were() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let store = Store::new(dir.path().join("share"), Place::Link);
        let first = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();

        let e = store.publish(&catalog, &pick(&["food-en", "nothing-en"]), None).unwrap_err();
        assert!(e.to_string().contains("nothing-en"));
        fs::remove_file(dir.path().join("documents/cert-en.pdf")).unwrap();
        assert!(store.publish(&catalog, &pick(&["food-en", "cert-en"]), None).is_err());

        assert_eq!(store.current().unwrap().manifest, first);
        assert_eq!(names(&dir.path().join("share/shelves")), std::slice::from_ref(&first.rev));
    }

    #[test]
    fn a_file_swapped_for_a_link_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let store = Store::new(dir.path().join("share"), Place::Link);
        fs::write(dir.path().join("private"), "secret").unwrap();
        let victim = dir.path().join("documents/food-en.pdf");
        fs::remove_file(&victim).unwrap();
        std::os::unix::fs::symlink(dir.path().join("private"), &victim).unwrap();
        assert!(store.publish(&catalog, &pick(&["food-en"]), None).is_err());
    }

    #[test]
    fn open_downloads_survive_a_change() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let store = Store::new(dir.path().join("share"), Place::Link);
        store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        let shelf = store.current().unwrap();
        let mut open = fs::File::open(shelf.path(shelf.get("food-en").unwrap())).unwrap();
        for keys in [&["water-en"][..], &["cert-en"], &["recovery-en"]] {
            store.publish(&catalog, &pick(keys), None).unwrap();
        }
        let mut text = String::new();
        open.read_to_string(&mut text).unwrap();
        assert_eq!(text, "food english");
        assert_eq!(names(&dir.path().join("share/shelves")).len(), 1, "deselected shelves are not retained as fallback");
    }

    #[test]
    fn text_copies_travel_with_their_document() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let text = dir.path().join("text");
        fs::create_dir(&text).unwrap();
        fs::write(text.join("food-en.txt"), "page one\u{c}page two\u{c}").unwrap();
        fs::write(text.join("cert-en.txt"), "private until shared\u{c}").unwrap();
        let store = Store::new(dir.path().join("share"), Place::Link);
        store.publish(&catalog, &pick(&["food-en", "water-en"]), Some(&text)).unwrap();
        let shelf = store.current().unwrap();
        assert_eq!(names(&shelf.dir.join("text")), ["food-en.txt"]);
        assert_eq!(shelf.pages(shelf.get("food-en").unwrap()), ["page one", "page two"]);
        assert!(shelf.pages(shelf.get("water-en").unwrap()).is_empty());

        // A corrected copy reaches guests too, though the document is the same.
        fs::remove_file(text.join("food-en.txt")).unwrap();
        fs::write(text.join("food-en.txt"), "page 1\u{c}page two\u{c}").unwrap();
        store.publish(&catalog, &pick(&["food-en", "water-en"]), Some(&text)).unwrap();
        let shelf = store.current().unwrap();
        assert_eq!(shelf.pages(shelf.get("food-en").unwrap()), ["page 1", "page two"]);
    }

    #[test]
    fn publishing_the_same_choice_twice_is_harmless() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let store = Store::new(dir.path().join("share"), Place::Link);
        let a = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        let b = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.items[0].crc32, crc32fast::hash(b"food english"));
    }

    /// The card can damage any file at any time. Guests then get the shelf from
    /// before, or an empty one, and the next change repairs everything.
    #[test]
    fn a_damaged_shelf_gives_way_to_the_one_before() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        assert!(Shelf::best(&root).manifest.items.is_empty());
        let first = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        let second = store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        assert_eq!(Shelf::best(&root).manifest, second);

        let list = root.join("shelves").join(&second.rev).join("shelf.json");
        let good = fs::read_to_string(&list).unwrap();
        for bad in
            ["", "{", &good.replace("water-en.pdf", "water-es.pdf"), &good.replace("\"bytes\": 5", "\"bytes\": 6")]
        {
            fs::write(&list, bad).unwrap();
            assert_eq!(Shelf::best(&root).manifest, first, "{bad}");
        }
        // The damaged one doesn't push out the good one, even if the owner
        // picks something new or the same thing again.
        let third = store.publish(&catalog, &pick(&["food-en", "cert-en"]), None).unwrap();
        assert_eq!(Shelf::open(&root.join(SAFE_PREVIOUS)).unwrap().manifest, first);
        fs::write(root.join("shelves").join(&third.rev).join("shelf.json"), "junk").unwrap();
        store.publish(&catalog, &pick(&["food-en", "cert-en"]), None).unwrap();
        assert_eq!(Shelf::best(&root).manifest, third);

        fs::remove_dir_all(root.join("shelves")).unwrap();
        assert!(Shelf::best(&root).manifest.items.is_empty());
        store.publish(&catalog, &pick(&["food-en", "cert-en"]), None).unwrap();
        assert_eq!(Shelf::best(&root).manifest, third);
    }

    #[test]
    fn a_file_that_leaves_the_library_leaves_the_card() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        store.publish(&catalog, &pick(&["food-en", "water-en", "cert-en"]), None).unwrap();
        store.forget("food-es");
        assert_eq!(names(&root), ["current", SAFE_PREVIOUS, "shelves"]);
        store.forget("water-en");
        assert_eq!(names(&root), ["current", "shelves"]);
        assert_eq!(names(&root.join("shelves")).len(), 1);
        assert!(store.current().unwrap().get("food-en").is_some());
    }

    #[test]
    fn shelf_deselection_current_failure_never_revives_unshared_keys() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        store.publish(&catalog, &pick(&["water-en"]), None).unwrap();
        assert!(Shelf::best(&root).get("food-en").is_none());
        let current = root.join("current");
        let held = root.join("held-current");
        fs::rename(&current, &held).unwrap();
        assert!(Shelf::best(&root).get("food-en").is_none());
        fs::rename(&held, &current).unwrap();
        fs::write(current.join("shelf.json"), "damaged").unwrap();
        assert!(Shelf::best(&root).get("food-en").is_none());
    }

    #[test]
    fn shelf_deselection_legacy_fallback_is_not_read_before_verified_publication() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        let old = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        let target = root.join("shelves").join(&old.rev);
        let held = root.join("held-shelf");
        fs::rename(&target, &held).unwrap();
        store.publish(&catalog, &pick(&["water-en"]), None).unwrap();
        fs::rename(&held, &target).unwrap();
        let legacy = root.join("previous");
        let _ = fs::remove_file(&legacy);
        std::os::unix::fs::symlink(Path::new("shelves").join(old.rev), &legacy).unwrap();
        fs::remove_file(root.join("current")).unwrap();
        assert!(Shelf::best(&root).manifest.items.is_empty());
        fs::create_dir(root.join(".next")).unwrap();
        assert!(store.publish(&catalog, &pick(&["food-en", "water-en"]), None).is_err());
        assert!(Shelf::best(&root).manifest.items.is_empty(), "a failed publication cannot authorize new choices through the legacy fallback");
        fs::remove_dir(root.join(".next")).unwrap();
        store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        assert!(!legacy.exists());
        fs::remove_file(root.join("current")).unwrap();
        assert!(Shelf::best(&root).manifest.items.is_empty());
    }

    #[test]
    fn shelf_deselection_verified_publication_migrates_legacy_subset() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        let first = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        let legacy = root.join("previous");
        let _ = fs::remove_file(root.join("previous-safe"));
        let _ = fs::remove_file(&legacy);
        std::os::unix::fs::symlink(Path::new("shelves").join(&first.rev), &legacy).unwrap();
        store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        assert!(!legacy.exists());
        fs::remove_file(root.join("current")).unwrap();
        assert_eq!(Shelf::best(&root).manifest, first);
    }

    #[test]
    fn shelf_deselection_malformed_fallback_pointer_refuses_publication_without_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        let a = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        let unreferenced = root.join("shelves").join("unreferenced");
        fs::create_dir(&unreferenced).unwrap();
        std::os::unix::fs::symlink("../not-a-shelf", root.join("previous-safe")).unwrap();
        assert!(store.publish(&catalog, &pick(&["water-en"]), None).is_err());
        assert_eq!(store.current().unwrap().manifest, a);
        assert!(unreferenced.is_dir(), "uncertain references must prevent cleanup");
    }

    #[test]
    fn shelf_deselection_additive_fallback_and_failed_switch_remain_safe() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        let a = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        let b = store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        fs::rename(root.join("current"), root.join("held-current")).unwrap();
        assert_eq!(Shelf::best(&root).manifest, a);
        fs::rename(root.join("held-current"), root.join("current")).unwrap();
        fs::create_dir(root.join(".next")).unwrap();
        assert!(store.publish(&catalog, &pick(&["water-en"]), None).is_err());
        assert_eq!(store.current().unwrap().manifest, b);
    }

    #[test]
    fn shelf_deselection_safe_pointer_never_follows_an_indirect_revision() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        let a = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        let revision = root.join("shelves").join(&a.rev);
        let outside = dir.path().join("outside");
        fs::rename(&revision, &outside).unwrap();
        std::os::unix::fs::symlink(&outside, &revision).unwrap();
        fs::remove_file(root.join("current")).unwrap();
        std::os::unix::fs::symlink(Path::new("shelves").join(a.rev), root.join("previous-safe")).unwrap();
        assert!(Shelf::best(&root).manifest.items.is_empty());
    }

    #[test]
    fn what_a_power_cut_left_behind_is_cleared_away() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        fs::create_dir_all(root.join("shelves/.draft-00ff/files")).unwrap();
        std::os::unix::fs::symlink("shelves/nowhere", root.join(".next")).unwrap();
        let store = Store::new(&root, Place::Link);
        let only = store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        assert_eq!(names(&root.join("shelves")), [only.rev]);
        assert_eq!(names(&root), ["current", "shelves"]);
    }
}
