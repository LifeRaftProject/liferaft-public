//! What both websites share: pages, files, downloads and the server itself.

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::Multipart;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::Response;
use include_dir::{Dir, include_dir};
use jiff::tz::TimeZone;
use liferaft_core::companion::Air;
use liferaft_core::content::Content;
pub use liferaft_core::health::size;
use liferaft_core::hex;
use liferaft_core::keep::{self, Found};
use liferaft_core::lang::Lang;
use liferaft_core::locale::{Locale, Units};
use minijinja::syntax::SyntaxConfig;
use minijinja::value::Serde;
use minijinja::{Environment, Value, context};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::io;
use std::net::IpAddr;
use std::ops::Range;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, RwLock};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt, AsyncWrite, AsyncWriteExt};
use tower::ServiceExt;

static WEB: Dir = include_dir!("$CARGO_MANIFEST_DIR/../../web");
static CONTENT: Dir = include_dir!("$LIFERAFT_CONTENT");

/// A new address for the style sheet and scripts whenever they change, so a
/// phone can keep them for good and never shows an old one.
static STATIC_VERSION: LazyLock<String> = LazyLock::new(|| {
    let mut hash = crc32fast::Hasher::new();
    let mut folders: Vec<&Dir> = WEB.get_dir("static").into_iter().collect();
    while let Some(dir) = folders.pop() {
        folders.extend(dir.dirs());
        dir.files().for_each(|f| hash.update(f.contents()));
    }
    format!("{:08x}", hash.finalize())
});

/// The files with all words, guides and numbers, as one mark that any change
/// to them changes.
static CONTENT_MARK: LazyLock<String> = LazyLock::new(|| {
    let mut files: Vec<_> = CONTENT.files().collect();
    files.sort_by_key(|f| f.path());
    let mut hash = Sha256::new();
    for file in files {
        hash.update(file.path().to_string_lossy().as_bytes());
        hash.update((file.contents().len() as u64).to_be_bytes());
        hash.update(file.contents());
    }
    hex(&hash.finalize())[..8].to_string()
});

pub fn static_base() -> String {
    format!("/static/{}", *STATIC_VERSION)
}

/// The words and page templates built into this program.
pub struct Site {
    pub content: Content,
    templates: Environment<'static>,
    /// For a page that a mistake has left without one of its values. Tests
    /// and the preview go without, so that the mistake shows.
    forgiving: Option<Environment<'static>>,
    /// All words in each language, ready for the templates.
    words: [Value; 2],
}

/// All words and guides that are in the program, as the owner has chosen in the
/// setup. The hub has them in any case, also if it can't use that.
pub fn content(chosen: Option<&Locale>) -> Result<Content, String> {
    let read = |name: &str| CONTENT.get_file(name).and_then(|f| f.contents_utf8()).map(str::to_string);
    Content::load(&read, chosen).or_else(|why| {
        chosen.ok_or_else(|| why.clone())?;
        eprintln!("the texts don't go with what was chosen in the setup: {why}");
        Content::load(&read, None)
    })
}

impl Site {
    pub fn load(chosen: Option<&Locale>) -> Result<Site, String> {
        Site::with(content(chosen)?)
    }

    pub fn with(content: Content) -> Result<Site, String> {
        let mut templates = Environment::new();
        templates.set_undefined_behavior(minijinja::UndefinedBehavior::Strict);
        templates.set_syntax(SyntaxConfig::builder().trim_blocks(true).build().map_err(|e| e.to_string())?);
        templates.add_function("drawing", drawing);
        templates.add_function("encoded", encode);
        // The dashboard is in English.
        let r = &content.region;
        templates.add_global("helper", cfg!(helper));
        // Shown at the bottom of every page, so that anybody can say which version they have.
        templates.add_global("app_version", env!("CARGO_PKG_VERSION"));
        templates.add_global("metric", content.locale.units == Units::Metric);
        // The number on the button at the top of every page. Without one, there
        // is no button.
        templates.add_global("urgent", content.urgent().map(|c| c.number.clone()));
        // For radios: the region in words, and whether MeshCore says what to
        // use there.
        let band = content.locale.band();
        templates.add_global("band", band.map(|b| b.title));
        templates.add_global("preset", band.and_then(Air::first).is_some());
        templates
            .add_global("region", context! { name => &r.name.en, example => &r.example.en, source => &r.source.en });
        let mut folders = vec![WEB.get_dir("templates").ok_or("no templates")?];
        while let Some(dir) = folders.pop() {
            folders.extend(dir.dirs());
            for file in dir.files() {
                let name = file.path().strip_prefix("templates").map_err(|e| e.to_string())?;
                let name = name.to_string_lossy().replace('\\', "/");
                let text = file.contents_utf8().ok_or("a template isn't text")?;
                templates.add_template_owned(name, text.to_string()).map_err(|e| format!("{e:#}"))?;
            }
        }
        let words =
            Lang::ALL.map(|l| content.strings.iter().map(|(k, v)| (k.clone(), v.get(l))).collect::<BTreeMap<_, _>>());
        let words = words.map(|w| Value::from(Serde(w)));
        let forgiving = (!cfg!(debug_assertions)).then(|| with_gaps(&templates));
        Ok(Site { content, templates, forgiving, words })
    }

    /// Says which guides and numbers are in here: the day somebody last
    /// checked the phone numbers, and the mark of the files.
    pub fn content_version(&self) -> String {
        format!("{}-{}", self.content.contacts.checked, *CONTENT_MARK)
    }

    pub fn words(&self, lang: Lang) -> Value {
        self.words[lang as usize].clone()
    }

    /// One of the words, for use outside a template.
    pub fn word(&self, lang: Lang, key: &str) -> &str {
        self.content.strings.get(key).map_or("", |w| w.get(lang))
    }

    /// On failure this says where, but not what the reader was looking at.
    pub fn render(&self, template: &str, context: Value) -> Result<String, String> {
        let make = |with: &Environment| with.get_template(template).and_then(|t| t.render(&context));
        let said = |e: minijinja::Error| {
            format!("{}, line {}: {}", e.name().unwrap_or(template), e.line().unwrap_or(0), e.kind())
        };
        make(&self.templates).map_err(said).or_else(|why| {
            let forgiving = self.forgiving.as_ref().ok_or_else(|| why.clone())?;
            eprintln!("a page has a gap: {why}");
            make(forgiving).map_err(said)
        })
    }
}

/// The file with what the owner chose in the setup, in the folder that every part
/// can read. The dashboard writes it.
pub const LOCALE: &str = "locale.json";

/// The words and page templates as the owner wants them now. When that changes,
/// every part takes new ones, without a restart.
pub struct Texts {
    file: PathBuf,
    /// Makes them. In tests they are about a made-up town.
    load: Load,
    /// Which file these are made by, and the texts.
    now: RwLock<(Mark, Arc<Site>)>,
}

/// When the file came, and its number on the card. Nothing if there is none.
type Mark = Option<(i64, i64, u64)>;

pub type Load = fn(Option<&Locale>) -> Result<Site, String>;

impl Texts {
    pub fn open(share: &Path) -> Result<Texts, String> {
        Texts::by(share, Site::load)
    }

    pub fn by(share: &Path, load: Load) -> Result<Texts, String> {
        let file = share.join(LOCALE);
        let (mark, site) = (Texts::mark(&file), load(Texts::chosen(&file).as_ref())?);
        settle(&site.content.locale);
        Ok(Texts { file, load, now: RwLock::new((mark, Arc::new(site))) })
    }

    fn mark(file: &Path) -> Mark {
        std::fs::metadata(file).ok().map(|m| (m.mtime(), m.mtime_nsec(), m.ino()))
    }

    /// What the owner chose in the setup, if anything.
    pub fn chosen(file: &Path) -> Option<Locale> {
        let found = keep::load_json::<Option<Locale>>(file).unwrap_or(Found::Nothing);
        found.into_option().flatten().map(Locale::checked)
    }

    pub fn now(&self) -> Arc<Site> {
        let mark = Texts::mark(&self.file);
        {
            let known = self.now.read().unwrap_or_else(|e| e.into_inner());
            if known.0 == mark {
                return Arc::clone(&known.1);
            }
        }
        let mut known = self.now.write().unwrap_or_else(|e| e.into_inner());
        // Somebody else may have been quicker.
        if known.0 != mark {
            known.0 = mark;
            match (self.load)(Texts::chosen(&self.file).as_ref()) {
                Ok(site) => {
                    settle(&site.content.locale);
                    known.1 = Arc::new(site);
                }
                Err(why) => eprintln!("the texts stay as they were: {why}"),
            }
        }
        Arc::clone(&known.1)
    }
}

/// A drawing as a part of the page, for pages that have to work without their
/// pictures. Only what is built into this program gets here.
fn drawing(name: &str) -> Result<Value, minijinja::Error> {
    let text = built_in(name).filter(|_| name.ends_with(".svg")).and_then(|b| std::str::from_utf8(b).ok());
    let missing = || minijinja::Error::new(minijinja::ErrorKind::InvalidOperation, "no such drawing");
    text.map(|t| Value::from_safe_string(t.trim().into())).ok_or_else(missing)
}

/// In an emergency, a page with a gap is better than none.
fn with_gaps(templates: &Environment<'static>) -> Environment<'static> {
    let mut forgiving = templates.clone();
    forgiving.set_undefined_behavior(minijinja::UndefinedBehavior::Chainable);
    forgiving
}

/// The name that somebody typed to get here, without the port.
pub fn name_of(headers: &HeaderMap) -> &str {
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    host.rsplit_once(':').map_or(host, |(name, _)| name).trim_end_matches('.')
}

/// Whether that is one of our own names.
pub fn is_ours(headers: &HeaderMap, names: &[String]) -> bool {
    let name = name_of(headers);
    names.iter().any(|n| n.eq_ignore_ascii_case(name))
}

/// The guests' pages on one of the two networks. The owner sees them on the
/// private one, where the guests' own address leads nowhere.
pub struct Side {
    /// What the pages answer to there. Anything else is a phone looking for
    /// the internet, and is shown the way in.
    pub names: Vec<String>,
    /// The first page, with its whole address.
    pub home: String,
    /// Where the book reader answers, if there is one.
    pub books: Option<String>,
}

const GUARD: &str = "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; media-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/// A page. Nothing is kept by the browser, because what is shared can change.
pub fn html(status: StatusCode, text: String) -> Response {
    let mut r = Response::new(Body::from(text));
    *r.status_mut() = status;
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(GUARD));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    // Tells other websites nothing. With "no-referrer", browsers would also
    // hide where a form was sent from, and the dashboard checks that.
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("same-origin"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    r
}

/// An answer to a script on one of the pages.
pub fn json(status: StatusCode, value: &serde_json::Value) -> Response {
    let mut r = Response::new(Body::from(value.to_string()));
    *r.status_mut() = status;
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}

/// Lets a page draw the map, which takes a helper in the background and
/// pictures made on the spot.
pub fn with_map(mut page: Response) -> Response {
    static WIDER: LazyLock<String> = LazyLock::new(|| GUARD.replace("data:;", "data: blob:; worker-src 'self';"));
    put(&mut page, header::CONTENT_SECURITY_POLICY, &WIDER);
    page
}

pub fn redirect(to: &str) -> Response {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = StatusCode::SEE_OTHER;
    if let Ok(to) = HeaderValue::from_str(to) {
        r.headers_mut().insert(header::LOCATION, to);
    }
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}

/// What the pages are made of.
pub fn built_in(name: &str) -> Option<&'static [u8]> {
    WEB.get_file(format!("static/{name}")).map(include_dir::File::contents)
}

/// The names in one of its folders.
#[cfg(test)]
pub fn names_in(folder: &str) -> Vec<String> {
    let dir = WEB.get_dir(format!("static/{folder}")).unwrap();
    dir.files().map(|f| f.path().strip_prefix("static").unwrap().to_string_lossy().replace('\\', "/")).collect()
}

/// Large files are stored packed. Every browser unpacks them by itself.
pub fn static_file(version: &str, name: &str) -> Option<Response> {
    (version == *STATIC_VERSION).then(|| file_for(name, "public, max-age=31536000, immutable"))?
}

/// The same for a name that stays, so that browsers ask again after a day.
pub fn picture_for_browsers(name: &str) -> Response {
    file_for(name, "public, max-age=86400").unwrap_or_else(|| redirect("/"))
}

fn file_for(name: &str, keep: &'static str) -> Option<Response> {
    let packed = built_in(&format!("{name}.gz"));
    let bytes = packed.or_else(|| built_in(name))?;
    let mut r = Response::new(Body::from(Bytes::from_static(bytes)));
    if packed.is_some() {
        r.headers_mut().insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
    }
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(mime(name)));
    r.headers_mut().insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(keep));
    Some(r)
}

/// What the pages for guests are made of. Everything else in there belongs to
/// the dashboard: nothing secret, but nothing for guests either.
pub fn for_guests(name: &str) -> bool {
    let own = [
        "style.css",
        "contrast.css",
        "theme.js",
        "icon.svg",
        "beat.js",
        "drawings.js",
        "map.js",
        "media.js",
        "meet.js",
        "print.js",
        "power.js",
        "energy.js",
        "energy.css",
    ];
    own.contains(&name) || name.starts_with("map/") || name.starts_with("brand/") && !name.contains("label")
}

/// What other people made: its name, who made it, and the file with its terms.
const CREDITS: [(&str, &str, &str); 5] = [
    ("Street map data", "OpenStreetMap contributors", "openstreetmap"),
    ("Look of the street map", "Protomaps, Mapzen", "protomaps-basemaps"),
    ("MapLibre GL JS", "MapLibre contributors", "maplibre-gl"),
    ("KdbxWeb", "Antelle", "kdbxweb"),
    ("hash-wasm", "Dani Biró", "hash-wasm"),
];

/// The first ones belong to the map, which guests see. The others belong to
/// the vault.
pub fn credits(all: bool) -> Vec<Value> {
    let shown = CREDITS.into_iter().take(if all { CREDITS.len() } else { 3 });
    shown.map(|(name, by, file)| minijinja::context! { name, by, href => format!("/terms/{file}.txt") }).collect()
}

/// What is new in a version, from `CHANGES.md`. One text for each point.
pub fn changes(version: &str) -> Vec<String> {
    let of_it = |part: &&str| part.lines().next().is_some_and(|heading| heading.trim() == version);
    let part = include_str!("../../../CHANGES.md").split("\n## ").find(of_it).unwrap_or_default();
    part.split("\n- ").skip(1).map(|point| point.split_whitespace().collect::<Vec<_>>().join(" ")).collect()
}

pub fn terms(name: &str) -> Option<Response> {
    let file = WEB.get_file(format!("licenses/{name}"))?;
    let mut r = Response::new(Body::from(Bytes::from_static(file.contents())));
    put(&mut r, header::CONTENT_TYPE, "text/plain; charset=utf-8");
    put(&mut r, header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    Some(r)
}

/// A certificate for phones and computers to install.
pub fn certificate(der: Vec<u8>) -> Response {
    let mut r = Response::new(Body::from(der));
    put(&mut r, header::CONTENT_TYPE, "application/x-x509-ca-cert");
    put(&mut r, header::CONTENT_DISPOSITION, "attachment; filename=\"life-raft-hub.crt\"");
    put(&mut r, header::CACHE_CONTROL, "no-store");
    r
}

pub fn mime(name: &str) -> &'static str {
    match name.rsplit_once('.').map_or("", |(_, e)| e) {
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "pdf" => "application/pdf",
        "html" => "text/html; charset=utf-8",
        "epub" => "application/epub+zip",
        "mp3" => "audio/mpeg",
        "m4a" | "m4b" => "audio/mp4",
        "mp4" => "video/mp4",
        "zip" => "application/zip",
        "apk" => "application/vnd.android.package-archive",
        _ => "application/octet-stream",
    }
}

/// A piece of a download.
pub enum Piece {
    Bytes(Vec<u8>),
    File(PathBuf, Range<u64>),
}

/// A download of known size, made of pieces.
pub struct Download {
    /// The name the file gets on the phone.
    pub name: String,
    pub mime: &'static str,
    pub length: u64,
    /// Changes when the content does, so a broken download only continues if
    /// it is still the same file.
    pub tag: String,
    /// Save to the phone instead of opening it.
    pub attach: bool,
}

/// Sends a download, or the part of it that was asked for.
pub fn download(
    method: &Method,
    headers: &HeaderMap,
    file: Download,
    pieces: impl FnOnce(Range<u64>) -> Vec<Piece>,
) -> Response {
    let tag = format!("\"{}\"", file.tag);
    let text = |name| headers.get(name).and_then(|v: &HeaderValue| v.to_str().ok());
    let mut r = Response::new(Body::empty());
    put(&mut r, header::ETAG, &tag);
    put(&mut r, header::CACHE_CONTROL, "no-cache");
    // The phone still has it, so nothing needs to be sent again.
    if text(header::IF_NONE_MATCH).is_some_and(|t| t.split(',').any(|t| t.trim().trim_start_matches("W/") == tag)) {
        *r.status_mut() = StatusCode::NOT_MODIFIED;
        return r;
    }
    let same = text(header::IF_RANGE).is_none_or(|t| t == tag);
    let wanted = text(header::RANGE).filter(|_| same).map(|range| span(range, file.length));
    let range = match wanted {
        None | Some(Wanted::All) => 0..file.length,
        Some(Wanted::Part(range)) => {
            *r.status_mut() = StatusCode::PARTIAL_CONTENT;
            put(&mut r, header::CONTENT_RANGE, &format!("bytes {}-{}/{}", range.start, range.end - 1, file.length));
            range
        }
        Some(Wanted::Impossible) => {
            *r.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            put(&mut r, header::CONTENT_RANGE, &format!("bytes */{}", file.length));
            return r;
        }
    };
    put(&mut r, header::CONTENT_TYPE, file.mime);
    put(&mut r, header::CONTENT_LENGTH, &(range.end - range.start).to_string());
    put(&mut r, header::ACCEPT_RANGES, "bytes");
    put(&mut r, header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    // Saved web pages in the library must not run anything. Some browsers
    // refuse to show a PDF under the same rule, and it needs none.
    if file.mime != "application/pdf" {
        let nothing = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";
        put(&mut r, header::CONTENT_SECURITY_POLICY, nothing);
    }
    let kind = if file.attach { "attachment" } else { "inline" };
    put(&mut r, header::CONTENT_DISPOSITION, &format!("{kind}; filename*=UTF-8''{}", encode(&file.name)));
    if method != Method::HEAD {
        *r.body_mut() = stream(pieces(range));
    }
    r
}

fn put(r: &mut Response, name: header::HeaderName, value: &str) {
    if let Ok(value) = HeaderValue::from_str(value) {
        r.headers_mut().insert(name, value);
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Wanted {
    All,
    Part(Range<u64>),
    Impossible,
}

/// Sends something to play, if there is a place for it and enough power.
pub fn play(
    seats: &crate::media::Seats,
    peer: Option<Peer>,
    quiet: bool,
    media: liferaft_core::own::Media,
    answer: impl FnOnce() -> Response,
) -> Response {
    let ip = peer.map_or(IpAddr::from([127, 0, 0, 1]), |p| p.0);
    let refuse = |why: &str| json(StatusCode::SERVICE_UNAVAILABLE, &serde_json::json!({ "why": why }));
    if quiet { refuse("power") } else { seats.play(ip, media, answer).unwrap_or_else(|| refuse("full")) }
}

/// Reads a `Range` header. Anything unusual gets the whole file, which is
/// always a correct answer.
fn span(text: &str, length: u64) -> Wanted {
    let Some((from, to)) = text.strip_prefix("bytes=").and_then(|t| t.split_once('-')) else { return Wanted::All };
    let range = match (from.trim().parse::<u64>(), to.trim().parse::<u64>()) {
        (Ok(a), Ok(b)) if a <= b => a..b.saturating_add(1).min(length),
        (Ok(a), Err(_)) if to.trim().is_empty() => a..length,
        (Err(_), Ok(n)) if from.trim().is_empty() => length.saturating_sub(n)..length,
        _ => return Wanted::All,
    };
    if range.start < range.end { Wanted::Part(range) } else { Wanted::Impossible }
}

/// Percent-encodes a file name for a header.
pub fn encode(text: &str) -> String {
    text.bytes().fold(String::new(), |mut out, b| {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_') {
            out.push(char::from(b));
        } else {
            use std::fmt::Write;
            let _ = write!(out, "%{b:02X}");
        }
        out
    })
}

/// Reads the pieces only as fast as the phone takes them.
fn stream(pieces: Vec<Piece>) -> Body {
    let (mut send, body) = http_body_util::channel::Channel::<Bytes, io::Error>::new(1);
    tokio::spawn(async move {
        for piece in pieces {
            let result = match piece {
                Piece::Bytes(b) => send.send_data(b.into()).await.map_err(io::Error::other),
                Piece::File(path, range) => send_file(&mut send, path, range).await,
            };
            if let Err(e) = result {
                // Breaks the connection, so the phone knows the file isn't whole.
                send.abort(e);
                return;
            }
        }
    });
    Body::new(body)
}

type Sender = http_body_util::channel::Sender<Bytes, io::Error>;

async fn send_file(send: &mut Sender, path: PathBuf, range: Range<u64>) -> io::Result<()> {
    let mut file = tokio::fs::File::open(path).await?;
    file.seek(io::SeekFrom::Start(range.start)).await?;
    let mut left = range.end - range.start;
    while left > 0 {
        let mut chunk = vec![0; left.min(64 * 1024) as usize];
        file.read_exact(&mut chunk).await?;
        left -= chunk.len() as u64;
        send.send_data(chunk.into()).await.map_err(io::Error::other)?;
    }
    Ok(())
}

/// Takes a form that ends with a file. The file goes to the card piece by
/// piece, because an update can be larger than the memory. Returns the words
/// from the form and the name of the file, or the code of what went wrong.
pub async fn receive(
    mut form: Multipart,
    genuine: impl Fn(&[(String, String)]) -> bool,
    to: &Path,
    most: u64,
) -> Result<Vec<(String, String)>, &'static str> {
    let mut words = Vec::new();
    while let Some(mut part) = form.next_field().await.map_err(|_| "upload")? {
        let name = part.name().unwrap_or_default().to_string();
        let Some(file_name) = part.file_name().map(str::to_string) else {
            let text = part.bytes().await.map_err(|_| "upload")?;
            words.push((name, String::from_utf8_lossy(&text[..text.len().min(4096)]).into_owned()));
            continue;
        };
        // The key stands in front of the file, so a stranger's file is never
        // written.
        if !genuine(&words) {
            return Err("form");
        }
        let _ = tokio::fs::remove_file(to).await;
        let mut options = tokio::fs::OpenOptions::new();
        let mut file = options.write(true).create_new(true).mode(0o600).open(to).await.map_err(|_| "save")?;
        let mut size = 0;
        while let Some(chunk) = part.chunk().await.map_err(|_| "upload")? {
            size += chunk.len() as u64;
            if size > most {
                return Err("too-large");
            }
            file.write_all(&chunk).await.map_err(|_| "save")?;
        }
        file.flush().await.map_err(|_| "save")?;
        words.push((name, file_name));
    }
    if genuine(&words) { Ok(words) } else { Err("form") }
}

/// The address of the device that sent a request.
#[derive(Clone, Copy, Debug)]
pub struct Peer(pub IpAddr);

const MOST_CONNECTIONS: usize = 400;
const MOST_FROM_ONE: usize = 24;

/// Counts the open connections of each phone.
type Open = Arc<Mutex<HashMap<IpAddr, usize>>>;

/// One counted connection. Leaving gives the place back, also after a fault.
struct Seat(Open, IpAddr);

impl Seat {
    fn take(open: &Open, ip: IpAddr) -> Option<Seat> {
        let mut all = open.lock().unwrap_or_else(|e| e.into_inner());
        let mine = all.entry(ip).or_default();
        if *mine >= MOST_FROM_ONE {
            return None;
        }
        *mine += 1;
        Some(Seat(Arc::clone(open), ip))
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = all.get_mut(&self.1) {
            *n -= 1;
            if *n == 0 {
                all.remove(&self.1);
            }
        }
    }
}

/// Runs a website, encrypted if there is a certificate for it. One phone can't
/// use up all connections, and a phone that goes silent is let go.
pub async fn serve(
    listener: tokio::net::TcpListener,
    app: Router,
    encryption: Option<Arc<rustls::ServerConfig>>,
) -> io::Result<()> {
    let slots = Arc::new(tokio::sync::Semaphore::new(MOST_CONNECTIONS));
    let open = Open::default();
    let encryption = encryption.map(tokio_rustls::TlsAcceptor::from);
    loop {
        let slot = Arc::clone(&slots).acquire_owned().await.map_err(io::Error::other)?;
        let (socket, from) = match listener.accept().await {
            Ok(x) => x,
            Err(_) => {
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        let ip = from.ip().to_canonical();
        let Some(seat) = Seat::take(&open, ip) else { continue };
        // Someone who walked away in the middle of a download is let go after
        // a minute instead of a quarter of an hour.
        let _ = socket2::SockRef::from(&socket).set_tcp_user_timeout(Some(Duration::from_secs(60)));
        let (app, encryption) = (app.clone(), encryption.clone());
        tokio::spawn(async move {
            let _here = (seat, slot);
            match encryption {
                None => talk(socket, app, ip).await,
                Some(e) => {
                    if let Ok(Ok(socket)) = tokio::time::timeout(Duration::from_secs(20), e.accept(socket)).await {
                        talk(socket, app, ip).await;
                    }
                }
            }
        });
    }
}

async fn talk(socket: impl AsyncRead + AsyncWrite + Unpin + Send + 'static, app: Router, ip: IpAddr) {
    let service = hyper::service::service_fn(move |mut request: hyper::Request<hyper::body::Incoming>| {
        request.extensions_mut().insert(Peer(ip));
        app.clone().oneshot(request.map(Body::new))
    });
    let _ = hyper::server::conn::http1::Builder::new()
        .timer(hyper_util::rt::TokioTimer::new())
        .header_read_timeout(Duration::from_secs(20))
        .serve_connection(hyper_util::rt::TokioIo::new(socket), service)
        .await;
}

const MONTHS: [[&str; 12]; 2] = [
    [
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ],
    [
        "enero",
        "febrero",
        "marzo",
        "abril",
        "mayo",
        "junio",
        "julio",
        "agosto",
        "septiembre",
        "octubre",
        "noviembre",
        "diciembre",
    ],
];

/// "December 23, 2026" or "23 de diciembre de 2026".
pub fn day(date: jiff::civil::Date, lang: Lang) -> String {
    let month = MONTHS[lang as usize][usize::from(date.month().unsigned_abs()) - 1];
    match lang {
        Lang::En => format!("{month} {}, {}", date.day(), date.year()),
        Lang::Es => format!("{} de {month} de {}", date.day(), date.year()),
    }
}

/// The clock that people read where the hub is.
#[derive(Clone)]
struct Here {
    /// Nothing until somebody has said it. Then all times are UTC, and say so.
    zone: Option<TimeZone>,
    twelve_hours: bool,
}

impl Here {
    fn of(locale: &Locale) -> Here {
        let zone = Some(&locale.zone).filter(|z| !z.is_empty()).and_then(|z| TimeZone::get(z).ok());
        Here { zone, twelve_hours: locale.twelve_hours }
    }

    fn local(&self, at: jiff::Timestamp) -> jiff::civil::DateTime {
        self.zone.clone().unwrap_or(TimeZone::UTC).to_datetime(at)
    }

    fn clock(&self, time: jiff::civil::Time, lang: Lang) -> String {
        let (hour, minute) = (time.hour(), time.minute());
        let half = match (lang, hour < 12) {
            _ if !self.twelve_hours => "",
            (Lang::En, true) => "\u{a0}AM",
            (Lang::En, false) => "\u{a0}PM",
            (Lang::Es, true) => "\u{a0}a.\u{a0}m.",
            (Lang::Es, false) => "\u{a0}p.\u{a0}m.",
        };
        let hour = if self.twelve_hours { (hour + 11) % 12 + 1 } else { hour };
        let zone = if self.zone.is_none() { "\u{a0}UTC" } else { "" };
        format!("{hour}:{minute:02}{half}{zone}")
    }

    fn moment(&self, at: jiff::Timestamp, lang: Lang) -> String {
        let at = self.local(at);
        let month = MONTHS[lang as usize][usize::from(at.month().unsigned_abs()) - 1];
        match lang {
            Lang::En => format!("{month} {}, {}", at.day(), self.clock(at.time(), lang)),
            Lang::Es => format!("{} de {month}, {}", at.day(), self.clock(at.time(), lang)),
        }
    }
}

static HERE: LazyLock<RwLock<Here>> = LazyLock::new(|| {
    #[cfg(test)]
    let usual = crate::tests::america();
    #[cfg(not(test))]
    let usual = content(None).map(|c| c.locale).unwrap_or_default();
    RwLock::new(Here::of(&usual))
});

/// All pages show the times of this place from now on. All tests share one
/// clock, so there it stays as it is.
fn settle(locale: &Locale) {
    if !cfg!(test) {
        *HERE.write().unwrap_or_else(|e| e.into_inner()) = Here::of(locale);
    }
}

/// The same, by what the owner chose in the setup, for a part without texts.
pub fn settle_by(share: &Path) {
    if let Some(locale) = Texts::chosen(&share.join(LOCALE)) {
        settle(&locale);
    }
}

fn here() -> Here {
    HERE.read().unwrap_or_else(|e| e.into_inner()).clone()
}

/// "7:05 AM", "7:05 a. m." or "19:05"
pub fn clock(time: jiff::civil::Time, lang: Lang) -> String {
    here().clock(time, lang)
}

/// The time where the hub is.
pub fn local(at: jiff::Timestamp) -> jiff::civil::DateTime {
    here().local(at)
}

/// "December 23, 7:05 AM"
pub fn moment(at: jiff::Timestamp, lang: Lang) -> String {
    here().moment(at, lang)
}

#[cfg(test)]
mod tests {
    use super::*;
    use liferaft_core::locale::Country;

    #[test]
    fn ranges_follow_the_standard() {
        let part = |t| span(t, 1000);
        assert_eq!(part("bytes=0-0"), Wanted::Part(0..1));
        assert_eq!(part("bytes=500-"), Wanted::Part(500..1000));
        assert_eq!(part("bytes=-200"), Wanted::Part(800..1000));
        assert_eq!(part("bytes=-5000"), Wanted::Part(0..1000));
        assert_eq!(part("bytes=900-5000"), Wanted::Part(900..1000));
        assert_eq!(part("bytes=0-18446744073709551615"), Wanted::Part(0..1000));
        assert_eq!(part("bytes=1000-"), Wanted::Impossible);
        assert_eq!(part("bytes=-0"), Wanted::Impossible);
        for odd in ["bytes=5-2", "bytes=a-b", "items=0-5", "bytes=0-1,4-5", ""] {
            assert_eq!(part(odd), Wanted::All, "{odd}");
        }
    }

    #[test]
    fn a_page_with_a_gap_still_shows_on_the_real_hub() {
        let mut site = Site::load(None).unwrap();
        // Check the profile default, then exercise both modes in every build.
        assert_eq!(site.forgiving.is_some(), !cfg!(debug_assertions));
        site.forgiving = None;
        assert!(site.render("owner/notices.html", minijinja::context! {}).is_err());
        site.forgiving = Some(with_gaps(&site.templates));
        for (name, _) in site.templates.templates() {
            site.render(name, minijinja::context! {}).unwrap_or_else(|why| panic!("{why}"));
        }
        assert!(site.render("nothing.html", minijinja::context! {}).is_err());
    }

    #[test]
    fn dates_read_naturally_in_both_languages() {
        let at: jiff::Timestamp = "2026-12-23T12:05:00Z".parse().unwrap();
        let usual = |code| Here::of(&Locale::usual(&Country::get(code).unwrap()));
        let here = usual("US");
        assert_eq!(here.moment(at, Lang::En), "December 23, 7:05\u{a0}AM");
        assert_eq!(here.moment(at, Lang::Es), "23 de diciembre, 7:05\u{a0}a.\u{a0}m.");
        assert_eq!(day(here.local(at).date(), Lang::Es), "23 de diciembre de 2026");
        let noon: jiff::Timestamp = "2026-07-04T16:00:00Z".parse().unwrap();
        assert_eq!(here.moment(noon, Lang::En), "July 4, 12:00\u{a0}PM");
        // Elsewhere the day may be over already.
        assert_eq!(usual("DE").moment(noon, Lang::En), "July 4, 18:00");
        assert_eq!(usual("NZ").moment(at, Lang::Es), "24 de diciembre, 1:05\u{a0}a.\u{a0}m.");
        assert_eq!(Here::of(&Locale::default()).moment(noon, Lang::En), "July 4, 16:00\u{a0}UTC");
    }

    /// The setup is one file in a folder that every part can read.
    #[test]
    fn texts_follow_what_the_owner_has_chosen() {
        let dir = tempfile::tempdir().unwrap();
        let texts = Texts::open(dir.path()).unwrap();
        let before = texts.now();
        assert!(Arc::ptr_eq(&before, &texts.now()), "nothing has changed");
        let choose = |locale: Option<&Locale>| keep::save_json(&dir.path().join(LOCALE), &locale, false).unwrap();
        let mut locale = Locale::usual(&Country::get("AU").unwrap());
        choose(Some(&locale));
        let after = texts.now();
        assert!(!Arc::ptr_eq(&before, &after) && Arc::ptr_eq(&after, &texts.now()));
        assert_eq!(after.content.locale, locale);
        // Part of what is there comes from another version, or from nobody.
        locale.zone = "Moon/Crater".into();
        choose(Some(&locale));
        assert_eq!(texts.now().content.locale, locale.checked());
        choose(None);
        assert_eq!(texts.now().content.locale, before.content.locale);
        for file in [LOCALE, ".locale.json.before"] {
            std::fs::write(dir.path().join(file), "half of a fi").unwrap();
        }
        assert_eq!(texts.now().content.locale, before.content.locale);
    }

    #[test]
    fn names_are_safe_in_headers() {
        assert_eq!(encode("guía \"a\".pdf\r\nX: y"), "gu%C3%ADa%20%22a%22.pdf%0D%0AX%3A%20y");
    }
}
