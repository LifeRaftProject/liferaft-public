//! The guest shelf: a folder that holds only what the owner chose to share.
//!
//! The guest website runs as its own user and can read nothing else, so a
//! mistake in the website still can't show a guest something that was not put
//! here. Each change builds a complete new folder beside the old one and then
//! switches to it in a single step. Phones in the middle of a download keep
//! the file they opened, and nobody is disconnected.
//!
//! The shelf from before the last change is kept. If the card damages the
//! newest one, guests get that instead, and if both are gone they still get
//! the advice and phone numbers built into the program.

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

pub fn state_reads_restricted(root: &Path) -> bool {
    !matches!(fs::symlink_metadata(root.join(STATE_UNREADABLE)), Err(e) if e.kind() == io::ErrorKind::NotFound)
}

/// Empty durable marker; never contains private settings and never follows a
/// pre-existing link.
pub fn restrict_state_reads(root: &Path) -> io::Result<()> {
    match fs::OpenOptions::new().create_new(true).write(true).open(root.join(STATE_UNREADABLE)) {
        Ok(marker) => marker.sync_all()?,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e),
    }
    fs::File::open(root)?.sync_all()
}

pub fn allow_state_reads(root: &Path) -> io::Result<()> {
    match fs::remove_file(root.join(STATE_UNREADABLE)) {
        Ok(()) => fs::File::open(root)?.sync_all(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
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
        let found = ["current", "previous"].iter().find_map(|name| Shelf::open(&root.join(name)).ok());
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
        Store { root: root.into(), place }
    }

    /// The name that always leads to the shelf guests see now.
    pub fn current_path(&self) -> PathBuf {
        self.root.join("current")
    }

    pub fn current(&self) -> io::Result<Shelf> {
        Shelf::open(&self.current_path())
    }

    /// Builds a new shelf and makes it the current one. On any error the
    /// current shelf stays as it was. `text` is the folder of text copies.
    pub fn publish(&self, catalog: &Catalog, selection: &Selection, text: Option<&Path>) -> io::Result<Manifest> {
        let mut chosen = Vec::new();
        for key in selection {
            let item = catalog
                .get(key)
                .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, format!("{key} is no longer on this device")))?;
            chosen.push(item);
        }
        let shelves = self.root.join("shelves");
        fs::create_dir_all(&shelves)?;
        let known = self.current().ok();
        let draft = shelves.join(format!(".draft-{}", crate::hex(&crate::random::<6>())));
        let result = self.build(&draft, &chosen, text, known.as_ref()).and_then(|manifest| {
            let target = shelves.join(&manifest.rev);
            if target.exists() && Shelf::open(&target).is_err() {
                fs::remove_dir_all(&target)?;
            }
            if target.exists() {
                fs::remove_dir_all(&draft)?;
            } else {
                fs::rename(&draft, &target)?;
            }
            // All of it has to be on the card before a name leads to it, and
            // the new name before anything older is thrown away.
            Disk.settle(&shelves)?;
            self.switch(&manifest.rev)?;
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
            self.put(&item.path, &target)?;
            let copy = text.map(|t| t.join(format!("{}.txt", item.key))).filter(|p| p.is_file());
            if let Some(copy) = &copy {
                self.put(copy, &dir.join("text").join(format!("{}.txt", item.key)))?;
            }
            // These are gigabytes and never go in a phone pack, so they need
            // no checksum here.
            let modified = seconds(&meta);
            let crc32 = match item.kind {
                Kind::Archive | Kind::Map => 0,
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

    /// Points `current` at a shelf in one step, so a reader sees the old shelf
    /// or the new one and never half of each. `previous` keeps the last one
    /// that could be read.
    fn switch(&self, rev: &str) -> io::Result<()> {
        let new = Path::new("shelves").join(rev);
        let old = fs::read_link(self.current_path()).ok().filter(|old| *old != new);
        if let Some(old) = old.filter(|old| Shelf::open(&self.root.join(old)).is_ok()) {
            self.point("previous", &old)?;
        }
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
        for name in ["previous", "current"] {
            let path = self.root.join(name);
            if Shelf::open(&path).is_ok_and(|s| {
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
        let previous = self.root.join("previous");
        if Shelf::open(&previous).is_ok_and(|s| s.get(key).is_some()) && fs::remove_file(&previous).is_ok() {
            self.tidy();
        }
    }

    /// Keeps the current shelf and the one before it. Anything else is older,
    /// or was left half finished by a power cut.
    fn tidy(&self) {
        let used: Vec<_> = ["current", "previous"]
            .iter()
            .filter_map(|name| fs::read_link(self.root.join(name)).ok()?.file_name().map(|n| n.to_os_string()))
            .collect();
        let Ok(entries) = fs::read_dir(self.root.join("shelves")) else { return };
        for entry in entries.flatten().filter(|e| !used.contains(&e.file_name())) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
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
        assert_eq!(names(&dir.path().join("share/shelves")).len(), 2, "keeps this shelf and the one before");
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
        let second = store.publish(&catalog, &pick(&["water-en"]), None).unwrap();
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
        let third = store.publish(&catalog, &pick(&["cert-en"]), None).unwrap();
        assert_eq!(Shelf::open(&root.join("previous")).unwrap().manifest, first);
        fs::write(root.join("shelves").join(&third.rev).join("shelf.json"), "junk").unwrap();
        store.publish(&catalog, &pick(&["cert-en"]), None).unwrap();
        assert_eq!(Shelf::best(&root).manifest, third);

        fs::remove_dir_all(root.join("shelves")).unwrap();
        assert!(Shelf::best(&root).manifest.items.is_empty());
        store.publish(&catalog, &pick(&["cert-en"]), None).unwrap();
        assert_eq!(Shelf::best(&root).manifest, third);
    }

    #[test]
    fn a_file_that_leaves_the_library_leaves_the_card() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = sample(dir.path());
        let root = dir.path().join("share");
        let store = Store::new(&root, Place::Link);
        store.publish(&catalog, &pick(&["food-en", "water-en"]), None).unwrap();
        store.publish(&catalog, &pick(&["food-en"]), None).unwrap();
        store.forget("food-es");
        assert_eq!(names(&root), ["current", "previous", "shelves"]);
        store.forget("water-en");
        assert_eq!(names(&root), ["current", "shelves"]);
        assert_eq!(names(&root.join("shelves")).len(), 1);
        assert!(store.current().unwrap().get("food-en").is_some());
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
