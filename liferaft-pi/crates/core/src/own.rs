//! Files that the owner adds to the library: documents, books, and archives
//! for the book reader.
//!
//! A file can take an hour over Wi-Fi, so it comes in pieces, and when the
//! connection breaks off the next try goes on where the last one stopped. It
//! becomes part of the library only when all of it is on the card and it is
//! what its name says.

use crate::catalog::{files, slug};
use crate::keep;
use crate::lang::doc_lang;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// Bytes that stay free, because the hub needs some for itself.
pub const HEADROOM: u64 = 1_000_000_000;

/// The most that comes in one piece.
pub const PIECE: usize = 4 << 20;

/// Files that nobody finished sending. More than that aren't kept.
const UNFINISHED: usize = 3;

/// What a phone plays instead of showing it. Only kinds that every phone knows
/// by itself, because the hub never converts anything.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Media {
    Audio,
    Video,
}

impl Media {
    /// By the end of the name of a file.
    pub fn of(name: &str) -> Option<Media> {
        match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
            "mp3" | "m4a" | "m4b" => Some(Media::Audio),
            "mp4" => Some(Media::Video),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    /// Not one of the kinds that the library takes, by its name.
    Kind,
    /// There is a file with this name already.
    Taken,
    /// It doesn't fit on the card.
    Room,
    /// It isn't what its name says, or a part of it is missing.
    Content,
    /// The piece doesn't follow the ones before it. This many bytes are there.
    Order(u64),
    /// Nobody has begun to send this file.
    Unknown,
    Save,
}

impl Refused {
    /// A short word for web addresses.
    pub fn code(self) -> &'static str {
        match self {
            Refused::Kind => "own-kind",
            Refused::Taken => "own-taken",
            Refused::Room => "own-room",
            Refused::Content => "own-content",
            Refused::Order(_) => "upload",
            Refused::Unknown => "own-unknown",
            Refused::Save => "save",
        }
    }
}

/// What the owner says about a file.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct About {
    pub title: String,
    pub language: String,
    /// Seconds since 1970.
    pub added: i64,
}

impl About {
    /// From a form. A file without a title gets one from its name.
    pub fn new(title: &str, language: &str, file: &str, now: i64) -> About {
        let plain = |text: &str| {
            let text: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
            text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect::<String>()
        };
        let stem = file.rsplit_once('.').map_or(file, |(s, _)| s).replace('_', " ");
        let title = Some(plain(title)).filter(|t| !t.is_empty()).unwrap_or_else(|| plain(&stem));
        let language = doc_lang(language).map_or("en", |l| l.code).to_string();
        About { title, language, added: now }
    }
}

/// A file on its way to the hub.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Coming {
    #[serde(skip)]
    pub id: String,
    pub name: String,
    pub size: u64,
    #[serde(skip)]
    pub have: u64,
    pub about: About,
}

/// The folder with everything the owner has added.
#[derive(Clone, Debug)]
pub struct Own {
    folder: PathBuf,
}

/// What the owner wrote about the files in the folder.
pub fn list(folder: &Path) -> BTreeMap<String, About> {
    keep::load_json(&folder.join("list.json")).ok().and_then(|f| f.into_option()).unwrap_or_default()
}

/// A tidy name for a file. Archives keep only what their address can carry,
/// because the book reader makes it out of the name.
pub fn file_name(raw: &str) -> Result<String, Refused> {
    let name = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    let (stem, end) = name.rsplit_once('.').ok_or(Refused::Kind)?;
    let end = end.trim().to_ascii_lowercase();
    if !matches!(end.as_str(), "pdf" | "epub" | "zim") && Media::of(name).is_none() {
        return Err(Refused::Kind);
    }
    let archive = end == "zim";
    let good = |c: char| match archive {
        true => c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'),
        false => c.is_alphanumeric() || " .-_,()'&+".contains(c),
    };
    let plain = |c: char| if archive && !c.is_ascii() { crate::search::fold(&c.to_string()) } else { c.into() };
    let stem: String = stem.chars().map(plain).collect();
    let stem: String = stem.chars().map(|c| if good(c) { c } else { '_' }).take(100).collect();
    let stem = stem.trim_matches(|c: char| c == '.' || c == ' ');
    if stem.is_empty() { Err(Refused::Kind) } else { Ok(format!("{stem}.{end}")) }
}

/// Looks into a file, so that a web page that says "not found" isn't kept as a
/// guide, and half an archive isn't kept as a whole one.
fn is_what_it_says(path: &Path) -> io::Result<bool> {
    let mut file = fs::File::open(path)?;
    let size = file.metadata()?.len();
    let mut start = vec![0; size.min(1024) as usize];
    file.read_exact(&mut start)?;
    let contains = |bytes: &[u8], what: &[u8]| bytes.windows(what.len()).any(|w| w == what);
    Ok(match path.extension().and_then(|e| e.to_str()) {
        Some("pdf") => contains(&start, b"%PDF-"),
        Some("epub") => {
            // Its list of contents is at the end.
            file.seek(SeekFrom::Start(size.saturating_sub(1 << 20)))?;
            let mut end = Vec::new();
            file.read_to_end(&mut end)?;
            start.starts_with(b"PK\x03\x04") && contains(&end, b"META-INF/container.xml")
        }
        // The last 16 bytes are a checksum, and the header says where it is.
        Some("zim") => {
            let checksum = start.get(72..80).and_then(|b| b.try_into().ok()).map(u64::from_le_bytes);
            start.starts_with(b"ZIM\x04") && checksum.and_then(|at| at.checked_add(16)) == Some(size)
        }
        // Either words about the song come first, or its sound.
        Some("mp3") => start.starts_with(b"ID3") || matches!(start[..], [0xff, b, ..] if b & 0xe0 == 0xe0),
        Some("m4a" | "m4b" | "mp4") => start.get(4..8) == Some(b"ftyp"),
        _ => false,
    })
}

fn save<T>(result: io::Result<T>) -> Result<T, Refused> {
    result.map_err(|e| {
        eprintln!("a file of the owner: {e}");
        if e.kind() == io::ErrorKind::StorageFull { Refused::Room } else { Refused::Save }
    })
}

impl Own {
    pub fn new(folder: PathBuf) -> Own {
        Own { folder }
    }

    pub fn folder(&self) -> &Path {
        &self.folder
    }

    /// Where files wait until all of them is there. It is on the same storage,
    /// so that the last step is only a new name.
    pub fn waiting(&self) -> io::Result<PathBuf> {
        let folder = self.folder.join("coming");
        fs::create_dir_all(&folder)?;
        Ok(folder)
    }

    /// Clears away what a power cut left behind, at the start.
    pub fn tidy(&self) {
        let Ok(folder) = self.waiting() else { return };
        let known: Vec<String> = self.unfinished().into_iter().map(|c| c.id).collect();
        for (name, path, _) in files(&folder).unwrap_or_default() {
            if !known.iter().any(|id| *id == name || format!("{id}.json") == name) {
                let _ = fs::remove_file(path);
            }
        }
    }

    /// Files that somebody began to send, the newest first.
    pub fn unfinished(&self) -> Vec<Coming> {
        let Ok(folder) = self.waiting() else { return vec![] };
        let read = |(name, path, _): (String, PathBuf, u64)| {
            let id = name.strip_suffix(".json")?.to_string();
            let coming: Coming = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
            let have = fs::metadata(folder.join(&id)).map_or(0, |m| m.len());
            Some(Coming { id, have, ..coming })
        };
        let mut all: Vec<Coming> = files(&folder).unwrap_or_default().into_iter().filter_map(read).collect();
        all.sort_by_key(|c| std::cmp::Reverse(c.about.added));
        all
    }

    fn one(&self, id: &str) -> Result<Coming, Refused> {
        self.unfinished().into_iter().find(|c| c.id == id).ok_or(Refused::Unknown)
    }

    /// Begins to take a file, or goes on with one. `room` is how many bytes
    /// are free, `taken` says whether another file has the name.
    pub fn begin(
        &self,
        raw: &str,
        size: u64,
        about: impl Fn(&str) -> About,
        room: u64,
        taken: impl Fn(&str) -> bool,
    ) -> Result<Coming, Refused> {
        use sha2::{Digest, Sha256};
        let name = file_name(raw)?;
        if taken(&name) {
            return Err(Refused::Taken);
        }
        let id = crate::hex(&Sha256::digest(format!("{name}\n{size}")))[..16].to_string();
        let have = self.one(&id).map_or(0, |c| c.have);
        if size == 0 {
            return Err(Refused::Content);
        }
        if (size - have.min(size)).checked_add(HEADROOM).is_none_or(|need| need > room) {
            return Err(Refused::Room);
        }
        let folder = save(self.waiting())?;
        let coming = Coming { id: id.clone(), about: about(&name), name, size, have };
        let list = save(serde_json::to_vec(&coming).map_err(io::Error::other))?;
        save(fs::OpenOptions::new().create(true).append(true).open(folder.join(&id)))?;
        save(fs::write(folder.join(format!("{id}.json")), list))?;
        for old in self.unfinished().into_iter().filter(|c| c.id != id).skip(UNFINISHED - 1) {
            self.give_up(&old.id);
        }
        Ok(coming)
    }

    /// Takes one piece, and says how much is there now.
    pub fn add(&self, id: &str, at: u64, piece: &[u8]) -> Result<u64, Refused> {
        let coming = self.one(id)?;
        if at != coming.have {
            return Err(Refused::Order(coming.have));
        }
        let now = at + piece.len() as u64;
        if now > coming.size {
            return Err(Refused::Content);
        }
        let mut file = save(fs::OpenOptions::new().append(true).open(save(self.waiting())?.join(id)))?;
        // What counts as here is also here after a power cut.
        save(file.write_all(piece).and_then(|()| file.sync_data()))?;
        Ok(now)
    }

    pub fn give_up(&self, id: &str) {
        if let Ok(coming) = self.one(id)
            && let Ok(folder) = self.waiting()
        {
            let _ = fs::remove_file(folder.join(&coming.id));
            let _ = fs::remove_file(folder.join(format!("{}.json", coming.id)));
        }
    }

    /// Makes a file that is all there a part of the library.
    pub fn finish(&self, id: &str) -> Result<String, Refused> {
        let coming = self.one(id)?;
        if coming.have != coming.size {
            return Err(Refused::Order(coming.have));
        }
        let from = save(self.waiting())?.join(id);
        let done = self.take(&from, &coming.name, coming.about.clone());
        if matches!(done, Ok(()) | Err(Refused::Content)) {
            self.give_up(id);
        }
        done.map(|()| coming.name)
    }

    /// Takes a file that came in one go. `from` has to be in the folder that
    /// [`Own::waiting`] gives.
    pub fn take(&self, from: &Path, name: &str, about: About) -> Result<(), Refused> {
        // The look inside goes by the end of the name.
        let end = name.rsplit_once('.').map_or("", |(_, e)| e);
        let named = from.with_extension(end);
        save(fs::rename(from, &named))?;
        if !save(is_what_it_says(&named))? {
            let _ = fs::remove_file(&named);
            return Err(Refused::Content);
        }
        // Guests read the same file under another name, as another user.
        #[cfg(unix)]
        save(fs::set_permissions(&named, std::os::unix::fs::PermissionsExt::from_mode(0o644)))?;
        save(fs::File::open(&named).and_then(|f| f.sync_all()))?;
        // First the words about it, because a file without them would show up
        // under its plain name after a power cut.
        let mut list = list(&self.folder);
        list.insert(name.into(), about);
        self.keep(&list)?;
        save(fs::rename(&named, self.folder.join(name)))?;
        save(fs::File::open(&self.folder).and_then(|f| f.sync_all()))
    }

    fn keep(&self, list: &BTreeMap<String, About>) -> Result<(), Refused> {
        save(keep::save_json(&self.folder.join("list.json"), list, true))
    }

    /// Gives a file another title or language.
    pub fn describe(&self, name: &str, about: About) -> Result<(), Refused> {
        let mut list = list(&self.folder);
        if !self.has(name) {
            return Err(Refused::Unknown);
        }
        let added = list.get(name).map_or(about.added, |a| a.added);
        list.insert(name.into(), About { added, ..about });
        self.keep(&list)
    }

    fn has(&self, name: &str) -> bool {
        file_name(name).as_deref() == Ok(name) && self.folder.join(name).is_file()
    }

    pub fn remove(&self, name: &str) -> Result<(), Refused> {
        if !self.has(name) {
            return Err(Refused::Unknown);
        }
        save(fs::remove_file(self.folder.join(name)))?;
        let mut list = list(&self.folder);
        list.remove(name);
        self.keep(&list)
    }
}

/// The address of an own file in the library.
pub fn key(name: &str) -> Option<String> {
    let (stem, end) = name.rsplit_once('.')?;
    match end {
        "pdf" | "epub" => Some(format!("own-{}", slug(stem))),
        "zim" => Some(format!("archive-{stem}")),
        _ => Media::of(name).map(|_| format!("media-{}", slug(stem))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The smallest archive that passes for one.
    pub fn zim(size: usize) -> Vec<u8> {
        let mut out = vec![7; size];
        out[..4].copy_from_slice(b"ZIM\x04");
        out[72..80].copy_from_slice(&(size as u64 - 16).to_le_bytes());
        out
    }

    fn about(file: &str) -> About {
        About::new("", "", file, 1)
    }

    const PLENTY: u64 = 10 * HEADROOM;

    #[test]
    fn names_are_tidied() {
        let good = |raw: &str| file_name(raw).unwrap();
        assert_eq!(good(r"C:\Users\me\My plan (2026).PDF"), "My plan (2026).pdf");
        assert_eq!(good("../../etc/Año nuevo?.epub"), "Año nuevo_.epub");
        assert_eq!(good("..hidden.pdf"), "hidden.pdf");
        assert_eq!(good("wikipedia en médicine+.zim"), "wikipedia_en_medicine_.zim");
        assert_eq!(good(&format!("{}.pdf", "x".repeat(300))).len(), 104);
        for bad in ["plan", "plan.exe", ".pdf", "...pdf", "plan.pdf.html", ""] {
            assert_eq!(file_name(bad), Err(Refused::Kind), "{bad}");
        }
        assert_eq!(
            About::new("  Our \n plan ", "es", "x.pdf", 5),
            About { title: "Our plan".into(), language: "es".into(), added: 5 }
        );
        assert_eq!(About::new("", "klingon", "our_family plan.pdf", 5).title, "our family plan");
        assert_eq!(About::new("", "klingon", "x.pdf", 5).language, "en");
        assert_eq!(
            (key("My plan.pdf").unwrap(), key("a_b.zim").unwrap()),
            ("own-my-plan".into(), "archive-a_b".into())
        );
    }

    #[test]
    fn a_file_that_breaks_off_goes_on_later() {
        let dir = tempfile::tempdir().unwrap();
        let own = Own::new(dir.path().join("own"));
        let file = zim(10_000);
        let begin = || own.begin("My wiki.zim", 10_000, about, PLENTY, |_| false).unwrap();
        let one = begin();
        assert_eq!((one.name.as_str(), one.have, one.id.len()), ("My_wiki.zim", 0, 16));
        assert_eq!(own.add(&one.id, 0, &file[..4000]), Ok(4000));
        // The answer got lost, so the same piece comes again.
        assert_eq!(own.add(&one.id, 0, &file[..4000]), Err(Refused::Order(4000)));
        assert_eq!(own.finish(&one.id), Err(Refused::Order(4000)));
        assert_eq!(begin().have, 4000);
        assert_eq!(own.unfinished()[0].have, 4000);
        assert!(list(own.folder()).is_empty());
        assert_eq!(own.add(&one.id, 4000, &file[4000..]), Ok(10_000));
        assert_eq!(own.add(&one.id, 10_000, b"more"), Err(Refused::Content));
        assert_eq!(own.finish(&one.id), Ok("My_wiki.zim".into()));
        assert_eq!(fs::read(own.folder().join("My_wiki.zim")).unwrap(), file);
        assert_eq!(list(own.folder())["My_wiki.zim"].title, "My wiki");
        assert!(own.unfinished().is_empty() && files(&own.waiting().unwrap()).unwrap().is_empty());
        assert_eq!(own.add(&one.id, 0, b"x"), Err(Refused::Unknown));

        own.describe("My_wiki.zim", About::new("Our wiki", "es", "", 9)).unwrap();
        assert_eq!(
            list(own.folder())["My_wiki.zim"],
            About { title: "Our wiki".into(), language: "es".into(), added: 1 }
        );
        own.remove("My_wiki.zim").unwrap();
        assert!(list(own.folder()).is_empty() && !own.folder().join("My_wiki.zim").exists());
        for bad in ["My_wiki.zim", "../secret.pdf", "list.json", ""] {
            assert_eq!(own.remove(bad), Err(Refused::Unknown), "{bad}");
        }
    }

    #[test]
    fn only_what_fits_and_is_right_comes_in() {
        let dir = tempfile::tempdir().unwrap();
        let own = Own::new(dir.path().join("own"));
        let begin = |name: &str, size, room| own.begin(name, size, about, room, |n| n == "taken.pdf");
        assert_eq!(begin("game.exe", 5, PLENTY).unwrap_err(), Refused::Kind);
        assert_eq!(begin("taken.pdf", 5, PLENTY).unwrap_err(), Refused::Taken);
        assert_eq!(begin("big.zim", 1000, HEADROOM + 999).unwrap_err(), Refused::Room);
        assert_eq!(begin("huge.zim", u64::MAX, u64::MAX).unwrap_err(), Refused::Room);
        assert_eq!(begin("empty.pdf", 0, PLENTY).unwrap_err(), Refused::Content);
        let send = |name: &str, bytes: &[u8]| {
            let id = begin(name, bytes.len() as u64, PLENTY).unwrap().id;
            own.add(&id, 0, bytes).unwrap();
            own.finish(&id)
        };
        let mut short = zim(5000);
        short.truncate(4000);
        assert_eq!(send("half.zim", &short), Err(Refused::Content));
        assert_eq!(send("page.pdf", b"<html>Sign in to this Wi-Fi first"), Err(Refused::Content));
        assert_eq!(send("tiny.zim", b"ZIM\x04"), Err(Refused::Content));
        assert_eq!(send("page.epub", b"PK\x03\x04 something else"), Err(Refused::Content));
        assert!(own.unfinished().is_empty(), "what is wrong isn't kept");
        assert_eq!(send("good.pdf", b"\n%PDF-1.7 and so on"), Ok("good.pdf".into()));
        assert_eq!(send("good.epub", b"PK\x03\x04 ... META-INF/container.xml ..."), Ok("good.epub".into()));
        assert_eq!(send("song.mp3", b"ID3\x04 and so on"), Ok("song.mp3".into()));
        assert_eq!(send("bare.mp3", b"\xff\xfb\x90 and so on"), Ok("bare.mp3".into()));
        assert_eq!(send("book.M4B", b"\0\0\0\x20ftypM4B "), Ok("book.m4b".into()));
        assert_eq!(send("film.mp4", b"\0\0\0\x20ftypisom"), Ok("film.mp4".into()));
        for bad in ["page.mp3", "page.m4a", "page.mp4"] {
            assert_eq!(send(bad, b"<html>Sign in to this Wi-Fi first"), Err(Refused::Content), "{bad}");
        }
        assert_eq!((key("My song.mp3").as_deref(), key("cover.jpg")), (Some("media-my-song"), None));

        // The power went while a file came in one go, or right after its end.
        begin("half.pdf", 9, PLENTY).unwrap();
        for name in ["whole-1", "whole-2.pdf", "0123456789abcdef.json"] {
            fs::write(own.waiting().unwrap().join(name), "x").unwrap();
        }
        own.tidy();
        assert_eq!(own.unfinished().len(), 1);
        assert_eq!(files(&own.waiting().unwrap()).unwrap().len(), 2);

        // What nobody finishes doesn't pile up.
        for i in 0..6 {
            own.begin(&format!("{i}.pdf"), 9, |n| About::new("", "", n, i), PLENTY, |_| false).unwrap();
        }
        let left: Vec<String> = own.unfinished().into_iter().map(|c| c.name).collect();
        assert_eq!(left, ["5.pdf", "4.pdf", "3.pdf"]);
    }
}
