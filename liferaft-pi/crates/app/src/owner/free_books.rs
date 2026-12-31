//! Free editions and the public Gutenberg text index. Never fetch a URL supplied by the dashboard or a catalog file.
use super::{App, Owner, Posted, Who, field, genuine, own};
use crate::{hub::Hub, web};
use axum::{
    Router,
    extract::{Form, State},
    http::StatusCode,
    response::Response,
    routing::{get, post},
};
use liferaft_core::own::{About, HEADROOM, Refused};
use serde_json::json;
use std::{
    io::{Read, Write},
    process::{Command, Stdio},
    sync::Arc,
};

const LIMIT: u64 = 24 * 1024 * 1024;
const SPACE: &str = "Check library storage and try again.";
const SOURCE: &str =
    "The source did not provide a usable file or size. Check internet access or use the publisher link.";

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/library/free-books", get(catalog))
        .route("/library/free-books/index", post(index))
        .route("/library/free-books/check", post(check))
        .route("/library/free-books/save", post(save))
}

struct Edition {
    id: &'static str,
    title: &'static str,
    author: &'static str,
    genres: &'static [&'static str],
    provider: Provider,
}
use Provider::{Gutenberg, Standard};
enum Provider {
    Gutenberg(u32),
    Standard(&'static str),
}

const BOOKS: &[Edition] = &[
    Edition {
        id: "se-pride",
        title: "Pride and Prejudice",
        author: "Jane Austen",
        genres: &["Romance", "Satire"],
        provider: Standard("jane-austen/pride-and-prejudice"),
    },
    Edition {
        id: "pg-164",
        title: "Twenty Thousand Leagues Under the Seas",
        author: "Jules Verne",
        genres: &["Adventure", "Science fiction"],
        provider: Gutenberg(164),
    },
    Edition {
        id: "se-garden",
        title: "The Secret Garden",
        author: "Frances Hodgson Burnett",
        genres: &["Children’s", "Coming of age"],
        provider: Standard("frances-hodgson-burnett/the-secret-garden"),
    },
    Edition {
        id: "pg-84",
        title: "Frankenstein",
        author: "Mary Shelley",
        genres: &["Gothic", "Science fiction"],
        provider: Gutenberg(84),
    },
    Edition {
        id: "se-time",
        title: "The Time Machine",
        author: "H. G. Wells",
        genres: &["Science fiction"],
        provider: Standard("h-g-wells/the-time-machine"),
    },
    Edition {
        id: "pg-55",
        title: "The Wonderful Wizard of Oz",
        author: "L. Frank Baum",
        genres: &["Adventure", "Children’s", "Fantasy"],
        provider: Gutenberg(55),
    },
    Edition {
        id: "se-island",
        title: "Treasure Island",
        author: "Robert Louis Stevenson",
        genres: &["Adventure"],
        provider: Standard("robert-louis-stevenson/treasure-island"),
    },
    Edition {
        id: "pg-514",
        title: "Little Women",
        author: "Louisa May Alcott",
        genres: &["Coming of age", "Family"],
        provider: Gutenberg(514),
    },
];

impl Edition {
    fn page(&self) -> String {
        match self.provider {
            Gutenberg(n) => format!("https://www.gutenberg.org/ebooks/{n}"),
            Standard(slug) => format!("https://standardebooks.org/ebooks/{slug}"),
        }
    }
    fn file(&self, format: &str) -> Option<(String, String)> {
        let url = match (&self.provider, format) {
            (Gutenberg(n), _) => return gutenberg(*n, format),
            (Standard(slug), "epub") => format!("{}/downloads/{}.epub", self.page(), slug.replace('/', "_")),
            _ => return None,
        };
        Some((format!("{}-{format}.epub", self.id), url))
    }
}

fn room(hub: &Hub) -> Option<u64> {
    own::available(hub.own()?.folder()).map(|free| free.saturating_sub(HEADROOM))
}

async fn catalog(State(owner): App, _who: Who) -> Response {
    let value = tokio::task::spawn_blocking(move || {
        let books: Vec<_> = BOOKS
            .iter()
            .map(|book| {
                let formats: Vec<_> = ["epub", "images"]
                    .into_iter()
                    .filter_map(|format| {
                        let (name, _) = book.file(format)?;
                        Some(json!({ "id": format, "name": name, "exists": owner.hub.has_file(&name) }))
                    })
                    .collect();
                let source = match book.provider {
                    Gutenberg(_) => "Project Gutenberg",
                    Standard(_) => "Standard Ebooks",
                };
                json!({
                    "id": book.id, "title": book.title, "author": book.author, "genres": book.genres,
                    "page": book.page(), "source": source, "formats": formats
                })
            })
            .collect();
        let library = owner.hub.library();
        let existing: Vec<_> = library.catalog.iter().filter(|i| i.file.ends_with(".epub")).map(|i| &i.file).collect();
        json!({ "books": books, "existing":existing, "available": room(&owner.hub), "reserve": HEADROOM, "limit": LIMIT })
    })
    .await;
    match value {
        Ok(v) => web::json(StatusCode::OK, &v),
        Err(_) => problem(SPACE),
    }
}
fn problem(message: &str) -> Response {
    web::json(StatusCode::BAD_REQUEST, &json!({"problem":message}))
}

// The public CSV contains descriptions, never a trusted download URL. Keep just
// the attribution needed for private saves in memory until the next refresh.
type Titles = std::collections::BTreeMap<u32, (String, String)>;
static TITLES: std::sync::RwLock<Titles> = std::sync::RwLock::new(Titles::new());
const INDEX: &str = "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv";
const BAD_INDEX: &str = "Could not load Gutenberg’s text catalog. Check internet access and try again.";

fn parse_index(bytes: &[u8]) -> Result<(Titles, Vec<u8>), &'static str> {
    let mut reader = csv::Reader::from_reader(bytes);
    let headers = reader.headers().map_err(|_| BAD_INDEX)?;
    if !headers.iter().eq([
        "Text#",
        "Type",
        "Issued",
        "Title",
        "Language",
        "Authors",
        "Subjects",
        "LoCC",
        "Bookshelves",
    ]) {
        return Err(BAD_INDEX);
    }
    let mut titles = Titles::new();
    let mut out = vec![b'['];
    for row in reader.records() {
        let row = row.map_err(|_| BAD_INDEX)?;
        if &row[1] != "Text" {
            continue;
        }
        let n = row[0].parse::<u32>().map_err(|_| BAD_INDEX)?;
        if n == 0 || row[3].trim().is_empty() || titles.len() >= 200_000 {
            return Err(BAD_INDEX);
        }
        if !titles.is_empty() {
            out.push(b',');
        }
        if titles.insert(n, (row[3].to_owned(), row[4].to_owned())).is_some() {
            return Err(BAD_INDEX);
        }
        serde_json::to_writer(&mut out, &(n, &row[3], &row[5], &row[4], &row[8])).map_err(|_| BAD_INDEX)?;
    }
    if titles.is_empty() {
        return Err(BAD_INDEX);
    }
    out.push(b']');
    Ok((titles, out))
}

async fn index(axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return super::own::old_page();
    }
    let result = tokio::task::spawn_blocking(|| {
        static LOADING: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = LOADING.try_lock().map_err(|_| BAD_INDEX)?;
        let data = retrieve(INDEX, None)?;
        let (titles, body) = parse_index(&data)?;
        *TITLES.write().map_err(|_| BAD_INDEX)? = titles;
        Ok::<_, &'static str>(body)
    })
    .await;
    match result {
        Ok(Ok(body)) => {
            use axum::response::IntoResponse;
            ([("content-type", "application/json"), ("cache-control", "no-store")], body).into_response()
        }
        _ => problem(BAD_INDEX),
    }
}

fn resolve(id: &str, format: &str) -> Result<(String, String, String, String), &'static str> {
    let invalid = "Choose a listed book.";
    if let Some(raw) = id.strip_prefix("pg-") {
        let n = raw.parse::<u32>().map_err(|_| invalid)?;
        if id != format!("pg-{n}") {
            return Err(invalid);
        }
        if let Some((title, lang)) = TITLES.read().map_err(|_| BAD_INDEX)?.get(&n) {
            let (name, url) = gutenberg(n, format).ok_or("Choose a listed format.")?;
            return Ok((name, url, title.clone(), lang.clone()));
        }
    }
    let b = BOOKS.iter().find(|b| b.id == id).ok_or(invalid)?;
    let (name, url) = b.file(format).ok_or("Choose a listed format.")?;
    Ok((name, url, b.title.into(), "en".into()))
}

fn gutenberg(n: u32, format: &str) -> Option<(String, String)> {
    let suffix = match format {
        "epub" => "",
        "images" => "-images",
        _ => return None,
    };
    Some((format!("pg-{n}-{format}.epub"), format!("https://aleph.gutenberg.org/cache/epub/{n}/pg{n}{suffix}.epub")))
}

async fn check(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return super::own::old_page();
    }
    request(owner, fields, false).await
}
async fn save(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return super::own::old_page();
    }
    request(owner, fields, true).await
}

async fn request(owner: Arc<Owner>, fields: Vec<(String, String)>, saving: bool) -> Response {
    let result = tokio::task::spawn_blocking(move || {
        let (name, url, title, lang) = resolve(field(&fields, "id"), field(&fields, "format"))?;
        if owner.hub.has_file(&name) {
            return Err("This filename already exists. Review your saved files.");
        }
        let available = room(&owner.hub).ok_or(SPACE)?;
        static TRANSFER: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = TRANSFER.try_lock().map_err(|_| "Another book is being checked. Try again shortly.")?;
        if !saving {
            let bytes = read_size(&url)?;
            return Ok(json!({"bytes":bytes,"available":available}));
        }
        let size = field(&fields, "bytes").parse::<u64>().map_err(|_| SOURCE)?;
        let remaining = field(&fields, "remaining").parse::<u64>().map_err(|_| SPACE)?;
        if field(&fields, "rights") != "yes" || !(1..=LIMIT).contains(&size) {
            return Err("Confirm local rights and check sizes again.");
        }
        if remaining < size || available < remaining {
            return Err(SPACE);
        }
        let data = retrieve(&url, Some(size))?;
        add(&owner.hub, &title, &lang, &name, &data, remaining)?;
        Ok(json!({"name":name,"bytes":size,"available":room(&owner.hub)}))
    })
    .await;
    match result {
        Ok(Ok(v)) => web::json(StatusCode::OK, &v),
        Ok(Err(reason)) => problem(reason),
        Err(_) => problem(SPACE),
    }
}

fn read_size(url: &str) -> Result<u64, &'static str> {
    let data = retrieve(url, None)?;
    let header = std::str::from_utf8(&data).map_err(|_| SOURCE)?;
    let (mime, length) = header.split_once('\n').ok_or(SOURCE)?;
    // Some challenge pages return 200 and the size of an HTML form.
    if !edition_type(mime) {
        return Err(SOURCE);
    }
    parse_size(length.as_bytes())
}

fn edition_type(value: &str) -> bool {
    matches!(
        value.split(';').next().unwrap_or_default().trim().to_ascii_lowercase().as_str(),
        "application/epub+zip" | "application/octet-stream" | "application/zip"
    )
}

fn parse_size(data: &[u8]) -> Result<u64, &'static str> {
    let n = std::str::from_utf8(data).ok().and_then(|s| s.trim().parse::<u64>().ok()).ok_or(SOURCE)?;
    if !(1..=LIMIT).contains(&n) {
        return Err("Size unknown or above the 24 MiB limit.");
    }
    Ok(n)
}

// No shell, configuration, cookies, redirects or retries. Limit even a chunked response.
fn retrieve(url: &str, size: Option<u64>) -> Result<Vec<u8>, &'static str> {
    let mut cmd = Command::new("/usr/bin/curl");
    // Retain the host's HTTPS proxy and trust store without passing the dashboard environment.
    cmd.env_clear();
    for name in [
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
        "NO_PROXY",
        "no_proxy",
        "CURL_CA_BUNDLE",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
    ] {
        if let Some(value) = std::env::var_os(name) {
            cmd.env(name, value);
        }
    }
    cmd.args([
        "--disable",
        "--silent",
        "--fail",
        "--proto",
        "=https",
        "--connect-timeout",
        "8",
        "--max-time",
        "60",
        "--user-agent",
        "LifeRaft-BookPicker/1.0",
    ]);
    let index = url == INDEX;
    let cap = if index { 48 * 1024 * 1024 } else { size.unwrap_or(512) };
    if index || size.is_some() {
        let n = cap;
        cmd.args(["--max-filesize", &n.to_string(), "--write-out", "%{http_code}"]);
    } else {
        cmd.args([
            "--head",
            "--output",
            "/dev/null",
            "--write-out",
            "%{content_type}\n%header{content-length}%{http_code}",
        ]);
    }
    let mut child =
        cmd.arg(url).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|_| SOURCE)?;
    let mut data = Vec::new();
    let read = child.stdout.take().unwrap().take(cap + 4).read_to_end(&mut data);
    let status = child.wait().map_err(|_| SOURCE)?;
    if !status.success() || read.is_err() || data.len() as u64 > cap + 3 {
        return Err(SOURCE);
    }
    unpack_response(data, size)
}

fn unpack_response(mut data: Vec<u8>, size: Option<u64>) -> Result<Vec<u8>, &'static str> {
    if !data.ends_with(b"200") {
        return Err(SOURCE);
    }
    data.truncate(data.len() - 3);
    if size.is_some_and(|n| data.len() as u64 != n) {
        return Err("File size changed. Check sizes again.");
    }
    Ok(data)
}

fn add(hub: &Hub, title: &str, lang: &str, name: &str, data: &[u8], remaining: u64) -> Result<(), &'static str> {
    use std::os::unix::fs::OpenOptionsExt;
    if !data.starts_with(b"PK\x03\x04")
        || !data.windows(b"application/epub+zip".len()).any(|v| v == b"application/epub+zip")
    {
        return Err(SOURCE);
    }
    if room(hub).ok_or(SPACE)? < remaining {
        return Err(SPACE);
    }
    let rest = remaining.checked_sub(data.len() as u64).ok_or(SPACE)?;
    let waiting = hub.own().ok_or(SPACE)?.waiting().map_err(|_| SPACE)?;
    let path = waiting.join(format!("book-{}", liferaft_core::hex(&liferaft_core::random::<16>())));
    let mut file =
        std::fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&path).map_err(|_| SPACE)?;
    let result = (|| {
        file.write_all(data).map_err(|_| SPACE)?;
        drop(file);
        let about = About::new(title, lang, name, jiff::Timestamp::now().as_second());
        hub.change_own(|dir| {
            if hub.has_file(name) {
                return Err(Refused::Taken);
            }
            if own::available(dir.folder()).is_none_or(|free| free < HEADROOM || free - HEADROOM < rest) {
                return Err(Refused::Room);
            }
            dir.check_address(name)?;
            dir.take(&path, name, about)
        })
        .map_err(|_| "Could not confirm the save. Review your files and available space.")
    })();
    let _ = std::fs::remove_file(path);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_catalog_preserves_quoted_metadata_and_rejects_duplicates() {
        let header = "Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves\r\n";
        let row = "99991,Text,,\"Blue, Green\",fr,Writer,,,Category: Adventure; Sea\r\n";
        let (titles, bytes) = parse_index(format!("{header}{row}17,Sound,,Song,en,,,,Music\n").as_bytes()).unwrap();
        assert_eq!(titles.len(), 1);
        assert_eq!(titles[&99991].1, "fr");
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),
            json!([[99991, "Blue, Green", "Writer", "fr", "Category: Adventure; Sea"]])
        );
        assert!(parse_index(format!("{header}{row}{row}").as_bytes()).is_err());
        assert!(parse_index(b"challenge page").is_err());
        assert!(resolve("pg-../9", "epub").is_err());
        assert!(gutenberg(99991, "html").is_none());
    }

    #[test]
    fn catalog_names_are_unique_and_known() {
        let mut names = std::collections::HashSet::new();
        let mut ids = std::collections::HashSet::new();
        for book in BOOKS {
            assert!(ids.insert(book.id));
            assert!(book.file("epub").is_some());
            for format in ["epub", "images"] {
                if let Some((name, url)) = book.file(format) {
                    assert!(
                        url.starts_with("https://aleph.gutenberg.org/cache/epub/")
                            || url.starts_with("https://standardebooks.org/ebooks/")
                    );
                    assert_eq!(liferaft_core::own::file_name(&name).unwrap(), name);
                    assert!(names.insert(liferaft_core::own::key(&name).unwrap()));
                }
            }
        }
    }
    #[test]
    fn rejects_challenges_missing_lengths_and_changed_downloads() {
        assert!(!edition_type("text/html; charset=utf-8"));
        assert!(edition_type("application/octet-stream"));
        assert!(edition_type("application/epub+zip"));
        assert!(unpack_response(b"123302".to_vec(), None).is_err());
        assert!(unpack_response(b"abc200".to_vec(), Some(4)).is_err());
        assert!(unpack_response(b"abc200".to_vec(), Some(2)).is_err());
        assert_eq!(unpack_response(b"abc200".to_vec(), Some(3)).unwrap(), b"abc");
        assert_eq!(parse_size(b"20480"), Ok(20480));
        for invalid in ["", "?", "-1", "0", "25165825"] {
            assert!(parse_size(invalid.as_bytes()).is_err());
        }
    }
}
