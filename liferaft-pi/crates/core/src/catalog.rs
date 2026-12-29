//! What is on the shelf in the back room: every document, book and Kiwix
//! archive found on this device, whether or not guests may see it.

use crate::content::{Content, Group, is_id};
use crate::lang::{Both, doc_lang};
use crate::own;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Document,
    Book,
    Archive,
    /// A street map. Its text copy is the list of its streets and places.
    Map,
    /// An app for Android phones.
    App,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Item {
    /// Unique, and safe in a web address: `guide-en`, `book-my-first-aid`,
    /// `archive-wikipedia_en_100_2026-04`.
    pub key: String,
    pub kind: Kind,
    /// The same for every language edition of one document.
    pub id: String,
    pub language: String,
    pub title: Both,
    pub group: Group,
    /// File name, without a folder.
    pub file: String,
    pub bytes: u64,
    #[serde(default)]
    pub picture: bool,
    pub publisher: Option<String>,
    pub source_url: Option<String>,
    /// Where the original is. Never written to a guest shelf.
    #[serde(skip)]
    pub path: PathBuf,
}

impl Item {
    pub fn extension(&self) -> &str {
        self.file.rsplit_once('.').map_or("", |(_, e)| e)
    }
}

/// Folders to look in. All but the documents are optional.
#[derive(Clone, Debug, Default)]
pub struct Folders {
    pub documents: PathBuf,
    pub books: Option<PathBuf>,
    pub archives: Option<PathBuf>,
    pub maps: Option<PathBuf>,
    pub apps: Option<PathBuf>,
    /// What the owner has added on the dashboard.
    pub own: Option<PathBuf>,
}

#[derive(Clone, Debug, Default)]
pub struct Catalog {
    items: BTreeMap<String, Item>,
    /// Plain sentences for the owner: files skipped, documents missing.
    pub notes: Vec<String>,
}

impl Catalog {
    /// Looks through the folders. Only names listed in the content files are
    /// taken from the documents folder, so a stray file is reported to the
    /// owner instead of quietly becoming something that can be shared.
    pub fn scan(content: &Content, folders: &Folders) -> std::io::Result<Catalog> {
        let mut out = Catalog::default();
        for (name, path, bytes) in files(&folders.documents)? {
            let Some((stem, ext)) = name.rsplit_once('.') else { continue };
            let known = stem
                .rsplit_once('-')
                .filter(|(_, lang)| doc_lang(lang).is_some() && matches!(ext, "pdf" | "html"))
                .and_then(|(id, lang)| content.document(id).map(|d| (d, lang)));
            let Some((doc, lang)) = known else {
                out.notes.push(format!("{name} is not listed in library.toml, so it is not offered."));
                continue;
            };
            let source = content.sources.iter().find(|s| s.id == doc.id && s.lang == lang);
            out.add(Item {
                key: stem.to_string(),
                kind: Kind::Document,
                id: doc.id.clone(),
                language: lang.to_string(),
                title: Both::new(&doc.en, &doc.es),
                group: if matches!(lang, "en" | "es") { doc.group } else { Group::Languages },
                file: name,
                bytes,
                picture: doc.picture,
                publisher: source.map(|s| s.publisher.clone()),
                source_url: source.map(|s| s.url.clone()),
                path,
            });
        }
        for s in &content.sources {
            let key = format!("{}-{}", s.id, s.lang);
            if !out.items.contains_key(&key) {
                out.notes.push(format!("{key} is listed but the file is missing."));
            }
        }
        if let Some(dir) = &folders.books {
            for (name, path, bytes) in files(dir)? {
                let Some((stem, ext)) = name.rsplit_once('.') else { continue };
                if !matches!(ext.to_ascii_lowercase().as_str(), "pdf" | "epub") {
                    continue;
                }
                out.add(Item {
                    key: format!("book-{}", slug(stem)),
                    kind: Kind::Book,
                    id: format!("book-{}", slug(stem)),
                    language: "en".into(),
                    title: Both::new(stem, stem),
                    group: Group::Books,
                    file: name.clone(),
                    bytes,
                    picture: false,
                    publisher: None,
                    source_url: None,
                    path,
                });
            }
        }
        let large = [
            (&folders.archives, ".zim", "archive", Kind::Archive, Group::Archives, "Kiwix"),
            (&folders.maps, ".pmtiles", "map", Kind::Map, Group::Maps, "OpenStreetMap"),
        ];
        for (dir, end, word, kind, group, publisher) in large {
            for (name, path, bytes) in dir.as_deref().map_or(Ok(vec![]), files)? {
                let Some(stem) = name.strip_suffix(end) else { continue };
                let known =
                    content.archives.iter().filter(|a| stem.starts_with(&a.prefix)).max_by_key(|a| a.prefix.len());
                out.add(Item {
                    key: format!("{word}-{stem}"),
                    kind,
                    id: if kind == Kind::Archive { reader_name(stem) } else { stem.to_string() },
                    language: known.map_or("en", |a| &a.language).to_string(),
                    title: known.map_or_else(|| Both::new(stem, stem), |a| Both::new(&a.en, &a.es)),
                    group,
                    file: name.clone(),
                    bytes,
                    picture: false,
                    publisher: Some(publisher.into()),
                    source_url: None,
                    path,
                });
            }
        }
        out.apps(content, folders.apps.as_deref().map_or(Ok(vec![]), files)?);
        if let Some(folder) = folders.own.as_deref().filter(|f| f.is_dir()) {
            out.added(folder)?;
        }
        Ok(out)
    }

    fn added(&mut self, folder: &Path) -> std::io::Result<()> {
        let list = own::list(folder);
        for (name, path, bytes) in files(folder)? {
            let Some(key) = own::key(&name) else { continue };
            let about = list.get(&name).cloned().unwrap_or_else(|| own::About::new("", "", &name, 0));
            let archive = name.ends_with(".zim");
            self.add(Item {
                id: if archive { reader_name(&key["archive-".len()..]) } else { key.clone() },
                key,
                kind: if archive { Kind::Archive } else { Kind::Book },
                language: about.language,
                title: Both::new(&about.title, &about.title),
                group: Group::Added,
                file: name,
                bytes,
                picture: false,
                publisher: None,
                source_url: None,
                path,
            });
        }
        Ok(())
    }

    /// Offer only the newest curated file. A changed file needs a new choice.
    fn apps(&mut self, content: &Content, mut files: Vec<(String, PathBuf, u64)>) {
        files.retain(|(name, ..)| name.ends_with(".apk"));
        files.sort_by_cached_key(|(name, ..)| std::cmp::Reverse(numbers(name)));
        let mut newest = BTreeMap::new();
        for (name, path, bytes) in files {
            let known = content.apps.list.iter().find_map(|a| Some((a, version(&name, &a.prefix)?)));
            let Some((app, version)) = known else {
                self.notes.push(format!("{name} is not an app this hub knows, so it is not offered."));
                continue;
            };
            if let Some(newer) = newest.get(&app.id) {
                self.notes.push(format!("{name} is older than {newer}, so it is not offered."));
                continue;
            }
            newest.insert(&app.id, name.clone());
            let Ok(key) = app_key(&app.id, &name, &path) else {
                self.notes.push(format!("{name} could not be read. Check the file and scan again."));
                continue;
            };
            self.add(Item {
                key,
                kind: Kind::App,
                id: app.id.clone(),
                language: "en".into(),
                title: Both::new(
                    format!("{} app for Android phones", app.name),
                    format!("Aplicación {} para teléfonos Android", app.name),
                ),
                group: Group::Apps,
                file: name.clone(),
                bytes,
                picture: false,
                publisher: Some(app.name.clone()),
                source_url: Some(app.from.replace("{version}", version)),
                path,
            });
        }
    }

    fn add(&mut self, item: Item) {
        if !safe_file_name(&item.file) {
            self.notes.push(format!("{:?} has characters a web address can't carry, so it is not offered.", item.file));
        } else if self.items.contains_key(&item.key) || self.items.values().any(|i| i.file == item.file) {
            self.notes.push(format!("{} has the same name as another file, so only the first is offered.", item.file));
        } else {
            self.items.insert(item.key.clone(), item);
        }
    }

    /// Stable links on the private network. Guest selection always uses get.
    pub fn download(&self, key: &str) -> Option<&Item> {
        self.get(key).or_else(|| self.iter().find(|i| i.kind == Kind::App && app_family(&i.key) == key))
    }

    pub fn get(&self, key: &str) -> Option<&Item> {
        self.items.get(key)
    }

    pub fn iter(&self) -> impl Iterator<Item = &Item> {
        self.items.values()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
}

/// Stable address for links and pending reminders, never an approval.
pub fn app_family(key: &str) -> &str {
    match key.split_once('.') {
        Some((family, _)) if family.starts_with("app-") => family,
        _ => key,
    }
}

/// Bind the versioned filename and the complete file to one sharing choice.
pub(crate) fn app_key(id: &str, name: &str, path: &Path) -> std::io::Result<String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = std::fs::File::open(path)?;
    let mut hash = Sha256::new();
    hash.update(name.as_bytes());
    hash.update([0]);
    let mut buffer = vec![0; 128 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok(format!("app-{id}.{}", crate::hex(&hash.finalize())))
}

/// The version in the name of an app file: `2.8.5` in `Meshtastic-2.8.5.apk`.
pub fn version<'a>(file: &'a str, prefix: &str) -> Option<&'a str> {
    let version = file.strip_prefix(prefix)?.strip_suffix(".apk")?;
    let plain = version.starts_with(|c: char| c.is_ascii_digit())
        && version.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'));
    plain.then_some(version)
}

/// The numbers in a name, for putting versions in order: 2.10 is newer than 2.9.
fn numbers(name: &str) -> Vec<u64> {
    name.split(|c: char| !c.is_ascii_digit()).filter_map(|n| n.parse().ok()).collect()
}

/// Regular files only. Links and folders are skipped, so nothing outside the
/// folder can be reached through it.
pub(crate) fn files(dir: &Path) -> std::io::Result<Vec<(String, PathBuf, u64)>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        if let Ok(name) = entry.file_name().into_string() {
            out.push((name, entry.path(), entry.metadata()?.len()));
        }
    }
    out.sort();
    Ok(out)
}

fn safe_file_name(name: &str) -> bool {
    !name.starts_with('.')
        && name.len() <= 200
        && !name.chars().any(|c| c.is_control() || matches!(c, '/' | '\\' | '"'))
}

/// What the book reader (kiwix-serve) calls an archive: the name of its file
/// in small letters, without accents and spaces.
fn reader_name(stem: &str) -> String {
    crate::search::fold(stem).replace(' ', "_").replace('+', "plus")
}

/// A web-safe version of a book's file name.
pub(crate) fn slug(name: &str) -> String {
    let folded = crate::search::fold(name);
    let mut out = String::new();
    for c in folded.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let mut out = out.trim_end_matches('-').chars().take(48).collect::<String>().trim_end_matches('-').to_string();
    // Names in other alphabets still need a distinct address.
    if !is_id(&out) || folded.chars().any(|c| c.is_alphabetic() && !c.is_ascii()) {
        use sha2::{Digest, Sha256};
        let tail = &crate::hex(&Sha256::digest(name.as_bytes()))[..8];
        out = if out.is_empty() { tail.to_string() } else { format!("{out}-{tail}") };
    }
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::content::tests::real;
    use std::fs;

    /// A small back room with real file names.
    pub fn sample(dir: &Path) -> Catalog {
        for d in ["documents", "books", "archives", "maps", "apps"] {
            fs::create_dir_all(dir.join(d)).unwrap();
        }
        for (name, text) in [
            ("documents/food-en.pdf", "food english"),
            ("documents/food-es.pdf", "comida"),
            ("documents/water-vi.pdf", "vietnamese"),
            ("documents/water-en.pdf", "water"),
            ("documents/cert-en.pdf", "training"),
            ("documents/recovery-en.pdf", "papers"),
            ("documents/surprise.pdf", "not listed"),
            ("documents/family photo-en.jpg", "private"),
            ("books/Where There Is No Doctor.pdf", "book"),
            ("books/notes.txt", "skip"),
            ("archives/wikipedia_en_100_2026-04.zim", "zim"),
            ("archives/unknown_archive.zim", "zim2"),
            ("maps/somewhere.pmtiles", "a map"),
            ("maps/notes.txt", "skip"),
            ("apps/Meshtastic-2.9.4.apk", "an old app"),
            ("apps/Meshtastic-2.10.0.apk", "an app"),
            ("apps/MeshCore-1.52.0.apk", "another app"),
            ("apps/Game-1.apk", "not known"),
            ("apps/Meshtastic-latest.apk", "no version"),
        ] {
            fs::write(dir.join(name), text).unwrap();
        }
        let folders = Folders {
            documents: dir.join("documents"),
            books: Some(dir.join("books")),
            archives: Some(dir.join("archives")),
            maps: Some(dir.join("maps")),
            apps: Some(dir.join("apps")),
            own: Some(dir.join("own")),
        };
        Catalog::scan(&real(), &folders).unwrap()
    }

    #[test]
    fn archives_are_called_what_the_reader_calls_them() {
        assert_eq!(reader_name("wikipedia_en_100_2026-04"), "wikipedia_en_100_2026-04");
        assert_eq!(reader_name("Our Wiki+Médicine_2"), "our_wikiplusmedicine_2");
    }

    #[test]
    fn finds_and_names_everything() {
        let dir = tempfile::tempdir().unwrap();
        let c = sample(dir.path());
        let food = c.get("food-es").unwrap();
        assert_eq!(food.title.es, "Alimentos y agua durante un apagón");
        assert_eq!(food.group, Group::Essentials);
        assert_eq!(food.publisher.as_deref(), Some("FDA"));
        assert_eq!(c.get("water-vi").unwrap().group, Group::Languages);
        assert_eq!(c.get("cert-en").unwrap().group, Group::More);
        assert_eq!(c.get("book-where-there-is-no-doctor").unwrap().kind, Kind::Book);
        assert_eq!(
            c.get("archive-wikipedia_en_100_2026-04").unwrap().title.en,
            "Wikipedia, 100 top articles in English"
        );
        assert_eq!(c.get("archive-unknown_archive").unwrap().title.en, "unknown_archive");
        let map = c.get("map-somewhere").unwrap();
        assert_eq!((map.kind, map.title.en.as_str()), (Kind::Map, "somewhere"));
        assert_eq!(c.len(), 12);
    }

    #[test]
    fn the_newest_app_counts() {
        let dir = tempfile::tempdir().unwrap();
        let c = sample(dir.path());
        let app = c.download("app-meshtastic").unwrap();
        assert_eq!((app.kind, app.group, app.file.as_str()), (Kind::App, Group::Apps, "Meshtastic-2.10.0.apk"));
        assert!(app.source_url.as_ref().unwrap().ends_with("/releases/tag/v2.10.0"));
        assert_eq!(c.download("app-meshcore").unwrap().title.es, "Aplicación MeshCore para teléfonos Android");
        for (file, why) in [
            ("Meshtastic-2.9.4.apk", "older than Meshtastic-2.10.0.apk"),
            ("Game-1.apk", "not an app this hub knows"),
            ("Meshtastic-latest.apk", "not an app this hub knows"),
        ] {
            assert!(c.notes.iter().any(|n| n.starts_with(file) && n.contains(why)), "{file}: {:?}", c.notes);
        }
        assert_eq!(version("MeshCore-1.52.0.apk", "MeshCore-"), Some("1.52.0"));
        assert_eq!(version("MeshCore-1\"52.apk", "MeshCore-"), None);
    }

    #[test]
    fn strays_are_reported_not_offered() {
        let dir = tempfile::tempdir().unwrap();
        let c = sample(dir.path());
        assert!(c.iter().all(|i| !i.file.contains("surprise") && !i.file.contains("photo")));
        assert!(c.notes.iter().any(|n| n.starts_with("surprise.pdf")));
        assert!(c.notes.iter().any(|n| n.starts_with("family photo-en.jpg")));
        assert!(c.notes.iter().any(|n| n == "recovery-vi is listed but the file is missing."));
    }

    #[cfg(unix)]
    #[test]
    fn links_are_never_followed() {
        let dir = tempfile::tempdir().unwrap();
        sample(dir.path());
        fs::write(dir.path().join("secret"), "private").unwrap();
        std::os::unix::fs::symlink(dir.path().join("secret"), dir.path().join("documents/first-response-en.pdf"))
            .unwrap();
        let c = sample(dir.path());
        assert!(c.get("first-response-en").is_none());
    }

    #[test]
    fn book_names_become_addresses() {
        assert_eq!(slug("Where There Is No Doctor (2023)"), "where-there-is-no-doctor-2023");
        assert_eq!(slug("Manual de Campaña"), "manual-de-campana");
        assert!(slug("救急手册").len() == 8);
        assert_ne!(slug("救急手册"), slug("救急手冊2"));
        assert!(is_id(&slug("../../etc/passwd")));
    }
}
