//! The guest website.
//!
//! It runs as its own user, can read nothing but the guest shelf and has no
//! way to change anything. Every page works without scripts, because the small
//! window a phone opens when it joins a network may not run them.

use crate::apps;
use crate::brand;
use crate::fair;
use crate::map::{self, Asked as AskedMap, Maps, Start, Wish};
use crate::media::Seats;
use crate::web::{self, Download, Peer, Piece, Side, Site, Texts};
use axum::Router;
use axum::extract::{Extension, Path, Query, Request, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::get;
use liferaft_core::bulletin::{Board, Clock};
use liferaft_core::catalog::{Kind, app_family};
use liferaft_core::content::{Evidence, Group, Section};
use liferaft_core::keep::{self, Found};
use liferaft_core::lang::{Both, Lang, doc_lang};
use liferaft_core::locale::Units;
use liferaft_core::mode::Mode;
use liferaft_core::net::SHORT_NAME;
use liferaft_core::own::Media;
use liferaft_core::qr;
use liferaft_core::radio::Firmware;
use liferaft_core::radios;
use liferaft_core::reader;
use liferaft_core::search::{Entry, Hit, Index};
use liferaft_core::shelf::{Shelf, ShelfItem};
use liferaft_core::tools::{self, Feels, Heat, Skin};
use liferaft_core::zip::{Layout, Member, Part};
use minijinja::value::Serde;
use minijinja::{Value, context};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::os::unix::fs::MetadataExt;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, RwLock};

/// The guest shelf and a search index of exactly what is on it.
struct Loaded {
    site: Arc<Site>,
    /// Where the names of the newest shelf and the one before it lead.
    names: [Option<PathBuf>; 2],
    shelf: Shelf,
    /// At home, and away from it.
    index: [OnceLock<Index>; 2],
    maps: Mutex<Option<GuestMaps>>,
}

// A shelf name can stay the same when a linked map is truncated or replaced.
// Remember the files observed for this shelf, never adding replacements to it.
struct MapFile {
    path: PathBuf,
    opened: std::fs::Metadata,
}

impl MapFile {
    fn new(path: PathBuf) -> Option<Self> {
        let opened = std::fs::metadata(&path).ok()?;
        opened.is_file().then_some(Self { path, opened })
    }

    fn current(&self) -> bool {
        std::fs::metadata(&self.path).is_ok_and(|now| {
            let old = &self.opened;
            (old.dev(), old.ino(), old.len(), old.mtime(), old.mtime_nsec())
                == (now.dev(), now.ino(), now.len(), now.mtime(), now.mtime_nsec())
        })
    }
}

struct GuestMaps {
    files: Vec<(MapFile, Option<MapFile>)>,
    maps: Arc<Maps>,
}

impl GuestMaps {
    fn open(files: Vec<(MapFile, Option<MapFile>)>) -> Self {
        let paths = files.iter().map(|(map, list)| (map.path.clone(), list.as_ref().map(|f| f.path.clone())));
        let maps = Arc::new(Maps::open(paths));
        Self { files, maps }
    }
}

/// Whether phones get it as a file to read. Archives and maps are gigabytes,
/// and have pages of their own, like the apps.
pub fn is_file(kind: Kind) -> bool {
    matches!(kind, Kind::Document | Kind::Book)
}

impl Loaded {
    fn has_map(&self) -> bool {
        !self.maps().is_empty()
    }

    fn maps(&self) -> Arc<Maps> {
        let mut cache = self.maps.lock().unwrap_or_else(|e| e.into_inner());
        let known = cache.get_or_insert_with(|| {
            let maps = self.shelf.manifest.items.iter().filter(|i| i.item.kind == Kind::Map);
            let files = maps.filter_map(|i| {
                let map = MapFile::new(self.shelf.path(i)).filter(|f| f.opened.len() == i.item.bytes)?;
                Some((map, self.shelf.text(i).and_then(MapFile::new)))
            });
            GuestMaps::open(files.collect())
        });
        // Only re-open surviving maps if something changed. Drop stale place
        // lists and rendered pictures together with the old tile cache.
        let count = known.files.len();
        let mut changed = false;
        known.files.retain_mut(|(map, list)| {
            if list.as_ref().is_some_and(|f| !f.current()) {
                *list = None;
                changed = true;
            }
            map.current()
        });
        if changed || known.files.len() != count {
            *known = GuestMaps::open(std::mem::take(&mut known.files));
        }
        Arc::clone(&known.maps)
    }

    /// Built on first use after a change. Takes a moment on the Pi.
    fn index(&self, away: bool) -> &Index {
        self.index[usize::from(away)].get_or_init(|| {
            let entry = |i: &ShelfItem| Entry {
                key: i.item.key.clone(),
                language: i.item.language.clone(),
                title: i.item.title.clone(),
                pages: self.shelf.pages(i),
                headings: vec![],
            };
            let found = |i: &&ShelfItem| is_file(i.item.kind) || i.item.kind == Kind::App;
            let shelf = self.shelf.manifest.items.iter().filter(found).map(entry);
            Index::build(shelf.chain(own_pages(&self.site, away)).collect(), &self.site.content.synonyms)
        })
    }
}

/// What the owner's side tells the guest side, besides the shelf itself.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Posted {
    pub clock: Clock,
    pub board: Board,
    /// What the hub is for right now.
    pub mode: Mode,
    pub power: Power,
    /// Hardly anybody else can join the Wi-Fi.
    pub crowded: bool,
    /// Where distances on the map count from, if the owner lets guests see it.
    pub start: Option<Start>,
    /// LoRa radios that answer people who are far away.
    pub radios: Vec<radios::Asked>,
}

/// What guests should know about the hub's power.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Power {
    /// Books are closed sooner.
    pub saving: bool,
    /// Music and videos have to wait, because they take the most.
    pub quiet: bool,
    /// The hub may go off soon, so people should take along what they need.
    pub low: bool,
}

impl Posted {
    pub fn read(share: &std::path::Path) -> Posted {
        if liferaft_core::shelf::state_reads_restricted(share) {
            return Posted::default();
        }
        let posted = keep::load_json(&share.join("notices.json")).unwrap_or(Found::Nothing).into_option().unwrap_or_default();
        if liferaft_core::shelf::state_reads_restricted(share) { Posted::default() } else { posted }
    }
}

pub struct Guest {
    texts: Texts,
    /// The folder with the shelves and the notices. Nothing else is readable.
    pub share: PathBuf,
    /// Where guests find it. The pages say so.
    pub address: String,
    loaded: RwLock<Option<Arc<Loaded>>>,
    /// Places for phones that play something.
    seats: Seats,
}

type App = State<Arc<Guest>>;
type Reply = Result<Response, Failure>;

/// Why a page can't be shown.
pub enum Failure {
    Missing(Lang),
    Broken(Lang, String),
}

impl Guest {
    pub fn new(texts: Texts, share: PathBuf, address: String) -> Guest {
        Guest { texts, share, address, loaded: RwLock::default(), seats: Seats::new(6, 2) }
    }

    /// The shelf as it is now. A change by the owner counts from the next
    /// request on. If the card has damaged the newest shelf, this is the one
    /// before it, or an empty one: the advice in this program needs none.
    fn loaded(&self) -> Arc<Loaded> {
        let names = ["current", liferaft_core::shelf::SAFE_PREVIOUS].map(|name| std::fs::read_link(self.share.join(name)).ok());
        let site = self.texts.now();
        let restricted = liferaft_core::shelf::state_reads_restricted(&self.share);
        if restricted {
            *self.loaded.write().unwrap_or_else(|e| e.into_inner()) = None;
        }
        // Pointer names alone do not prove that a previously cached revision
        // is still a real shelf. Validate the current/fallback manifest and
        // its path on every request; reuse expensive indexes only for the
        // same verified snapshot. A replaced directory or manifest must not
        // be followed through a cached path.
        let mut shelf = Shelf::best(&self.share);
        // An older shelf may link directly to a file replaced during an update.
        shelf.manifest.items.retain(|i| i.item.kind != Kind::App || app_family(&i.item.key) != i.item.key);
        let known = self.loaded.read().unwrap_or_else(|e| e.into_inner()).clone();
        if !restricted
            && let Some(known) = known.filter(|k| k.names == names && Arc::ptr_eq(&k.site, &site)
                && k.shelf.dir == shelf.dir && k.shelf.manifest == shelf.manifest)
            && !liferaft_core::shelf::state_reads_restricted(&self.share)
        {
            return known;
        }
        let fresh = Arc::new(Loaded { site, names, shelf, index: Default::default(), maps: Mutex::new(None) });
        // Do not cache an earlier shelf: a repaired manifest can become
        // readable without changing either pointer. Also discard a cache
        // left over from before a restriction was recorded.
        let current = self.share.join("current").canonicalize().ok();
        let mut cache = self.loaded.write().unwrap_or_else(|e| e.into_inner());
        *cache = if !liferaft_core::shelf::state_reads_restricted(&self.share)
            && !fresh.shelf.manifest.items.is_empty()
            && current.as_ref() == Some(&fresh.shelf.dir)
        {
            Some(Arc::clone(&fresh))
        } else {
            None
        };
        fresh
    }

    fn posted(&self) -> Posted {
        Posted::read(&self.share)
    }

    /// Builds one page. `path` is the address without the language, so that
    /// the switch leads to the same page in the other one.
    fn page(&self, lang: Lang, path: &str, template: &str, more: Value) -> Reply {
        let (site, other) = (self.texts.now(), lang.other());
        let base = context! {
            lang => lang.code(),
            t => site.words(lang),
            static => web::static_base(),
            other => other.code(),
            other_name => doc_lang(other.code()).map(|l| l.native),
            other_path => format!("/{}/{path}", other.code()),
            address => &self.address,
            short => format!("http://{SHORT_NAME}/"),
        };
        let text = site.render(template, context! { ..more, ..base }).map_err(|e| Failure::Broken(lang, e))?;
        Ok(web::html(StatusCode::OK, text))
    }

    fn message(&self, status: StatusCode, lang: Lang, title: &str, text: &str) -> Response {
        let site = self.texts.now();
        let word = |key| site.word(lang, key);
        match self.page(lang, "", "message.html", context! { title => word(title), message => word(text) }) {
            Ok(mut r) => {
                *r.status_mut() = status;
                r
            }
            Err(_) => web::html(StatusCode::INTERNAL_SERVER_ERROR, "Life Raft".into()),
        }
    }
}

impl Failure {
    fn show(self, guest: &Guest) -> Response {
        match self {
            Failure::Missing(lang) => guest.message(StatusCode::NOT_FOUND, lang, "missing_title", "missing"),
            Failure::Broken(lang, why) => {
                eprintln!("guest page failed: {why}");
                guest.message(StatusCode::INTERNAL_SERVER_ERROR, lang, "broken_title", "broken")
            }
        }
    }
}

/// One document, ready for a page.
#[derive(Clone, Debug, Serialize)]
struct Card {
    key: String,
    title: String,
    /// The language the title is written in, for screen readers.
    title_lang: &'static str,
    language: String,
    /// The language's own name, when it isn't the reader's.
    native: Option<&'static str>,
    rtl: bool,
    kind: String,
    size: String,
    picture: bool,
    readable: bool,
    publisher: Option<String>,
    /// By the owner of this hub, not from an agency.
    added: bool,
}

impl From<Card> for Value {
    fn from(card: Card) -> Value {
        Serde(card).into()
    }
}

fn card(i: &ShelfItem, lang: Lang) -> Card {
    let item = &i.item;
    let language = doc_lang(&item.language);
    Card {
        key: item.key.clone(),
        title: item.title.get(lang).to_string(),
        title_lang: language.filter(|_| item.group == Group::Added).map_or(lang.code(), |l| l.code),
        language: item.language.clone(),
        native: language.filter(|l| l.code != lang.code()).map(|l| l.native),
        rtl: language.is_some_and(|l| l.rtl),
        kind: if item.extension() == "html" { "HTML".into() } else { item.extension().to_ascii_uppercase() },
        size: web::size(item.bytes),
        picture: item.picture,
        readable: !item.picture && i.readable,
        publisher: item.publisher.clone(),
        added: item.group == Group::Added,
    }
}

/// The edition of a document that suits a reader best.
fn edition<'a>(shelf: &'a Shelf, id: &str, lang: Lang) -> Option<&'a ShelfItem> {
    let by = |code: &str| shelf.manifest.items.iter().find(|i| i.item.id == id && i.item.language == code);
    by(lang.code()).or_else(|| by("en")).or_else(|| by("es"))
}

/// What the search calls the pages that aren't files on the shelf.
const OWN: &str = "own:";

/// The channels of a section in one line.
pub fn channels(s: &Section) -> String {
    let one = |(name, mhz): &(String, String)| format!("{name}: {mhz}");
    s.channels.iter().map(one).collect::<Vec<_>>().join(", ")
}

/// The short guides and the phone numbers, so that the search finds them too.
/// Each section and each number is a page of its own there.
fn own_pages(site: &Site, away: bool) -> Vec<Entry> {
    let mut out = Vec::new();
    for lang in [Lang::En, Lang::Es] {
        let entry = |id: &str, title: &Both, pages: Vec<String>, headings: Vec<String>| Entry {
            key: format!("{OWN}{}:{id}", lang.code()),
            language: lang.code().into(),
            title: title.clone(),
            pages,
            headings,
        };
        for p in &site.content.pages {
            let section = |(n, s): (usize, &Section)| {
                let steps = if lang == Lang::En { &s.steps.en } else { &s.steps.es };
                let lead = if n == 0 { p.lead.get(lang) } else { "" };
                format!("{lead} {}. {} {}", s.heading.get(lang), steps.join(" "), channels(s)).trim().to_string()
            };
            let headings = p.sections.iter().map(|s| s.heading.get(lang).to_string()).collect();
            out.push(entry(&p.id, &p.title, p.sections.iter().enumerate().map(section).collect(), headings));
        }
        let choose = |en: &str, es: &str| if lang == Lang::En { en.to_string() } else { es.to_string() };
        let c = site.content.contacts.shown(away);
        let mut lines: Vec<String> = Vec::new();
        for c in &c.contacts {
            let note = c.note.as_ref().map_or("", |n| n.get(lang));
            lines.push(format!("{}: {}. {note}", choose(&c.en, &c.es), c.number).trim().to_string());
        }
        lines.extend(c.places.iter().map(|p| format!("{}: {}, {}", choose(&p.en, &p.es), p.address, p.number)));
        if let Some(title) = site.content.strings.get("help_title") {
            out.push(entry("help", title, lines, vec![]));
        }
        if let Some(title) = site.content.strings.get("tools_title") {
            let word = |key: &str| site.word(lang, key).to_string();
            let about = |(_, words): &(&str, &[&str])| words.iter().map(|w| word(w)).collect::<Vec<_>>().join(". ");
            let headings = CALCULATORS.iter().map(|(id, _)| word(&format!("{id}_title"))).collect();
            out.push(entry("tools", title, CALCULATORS.iter().map(about).collect(), headings));
        }
    }
    out
}

/// The calculators that the search leads to, with the words they are found by.
/// The ones for bleach and food belong to guides, which come first there.
const CALCULATORS: [(&str, &[&str]); 3] = [
    ("feels", &["feels_title", "feels_note", "feels_temp", "feels_wind", "feels_humidity"]),
    ("battery", &["battery_title", "battery_wh", "battery_watts"]),
    ("sun", &["sun_title", "sun_rise", "sun_set"]),
];

/// A short guide or a phone number as an answer of the search.
fn own_hit(site: &Site, h: &Hit, language: Lang, id: &str, lang: Lang) -> Option<Value> {
    let code = language.code();
    let (title, note, href) = match site.content.page(id) {
        Some(p) => {
            // Of sections that fit about as well, the first one is best to
            // read on from.
            let first = h.more.iter().fold(h.page, |first, n| first.min(*n));
            let section = if first > 1 { format!("#s{first}") } else { String::new() };
            (p.title.get(lang), "search_own", format!("/{code}/guide/{id}{section}"))
        }
        None if id == "tools" => {
            // Page 0 stands for the title.
            let one = (h.page as usize).checked_sub(1).and_then(|n| CALCULATORS.get(n));
            let anchor = one.map_or(String::new(), |(anchor, _)| format!("#{anchor}"));
            (site.word(lang, "tools_title"), "tools_note", format!("/{code}/tools{anchor}"))
        }
        None => (site.word(lang, "help_title"), "tile_help_note", format!("/{code}/help")),
    };
    Some(context! {
        key => &h.key,
        title,
        language => code,
        native => doc_lang(code)?.native,
        own => site.word(lang, note),
        app => false,
        rtl => false,
        page => 0,
        href,
        snippet => Serde(&h.snippet),
        more => Vec::<u32>::new(),
    })
}

/// Where some steps come from.
#[derive(Clone, Debug, Serialize)]
struct Cited {
    title: String,
    /// Pages of a document on this shelf, with the best way to open each.
    pages: Vec<CitedPage>,
    /// An official web page. Opening it needs internet.
    url: Option<String>,
    /// The page is in English and the reader chose Spanish.
    foreign: bool,
}

#[derive(Clone, Debug, Serialize)]
struct CitedPage {
    page: u32,
    href: Option<String>,
}

impl From<Cited> for Value {
    fn from(cited: Cited) -> Value {
        Serde(cited).into()
    }
}

impl Loaded {
    /// Pages of a document, in the reader's edition if it has them. When the
    /// document isn't shared, it is still named, only without a way to open it.
    fn cited(&self, id: &str, en: &[u32], es: &[u32], lang: Lang) -> Cited {
        let shelf = &self.shelf;
        let by = |lang: Lang| shelf.get(&format!("{id}-{}", lang.code()));
        let spanish = (!es.is_empty()).then(|| by(Lang::Es)).flatten();
        let (item, edition) = match (lang, spanish, by(Lang::En)) {
            (Lang::Es, Some(i), _) | (Lang::En, Some(i), None) => (Some(i), Lang::Es),
            (_, _, Some(i)) => (Some(i), Lang::En),
            _ if en.is_empty() || (lang == Lang::Es && !es.is_empty()) => (None, Lang::Es),
            _ => (None, Lang::En),
        };
        let text = item.filter(|i| !i.item.picture).map_or(vec![], |i| shelf.pages(i));
        let open = |&page: &u32| {
            let shown = text.get(page as usize - 1).is_some_and(|p| reader::blocks(p).is_some());
            let href = item.map(|i| {
                let key = &i.item.key;
                if shown { format!("/{}/read/{key}/{page}", lang.code()) } else { format!("/file/{key}#page={page}") }
            });
            CitedPage { page, href }
        };
        let title = self.site.content.library.documents.iter().find(|d| d.id == id);
        Cited {
            title: title.map_or("", |d| if lang == Lang::Es { &d.es } else { &d.en }).into(),
            pages: if edition == Lang::Es { es } else { en }.iter().map(open).collect(),
            url: None,
            foreign: edition != lang,
        }
    }

    fn evidence(&self, evidence: &[Evidence], lang: Lang) -> Vec<Cited> {
        let one = |e: &Evidence| match &e.online {
            Some(id) => {
                let page = self.site.content.online.iter().find(|o| o.id == *id)?;
                let spanish = page.url_es.as_ref().filter(|_| lang == Lang::Es);
                Some(Cited {
                    title: page.title.get(lang).into(),
                    pages: vec![],
                    url: Some(spanish.unwrap_or(&page.url).clone()),
                    foreign: lang != Lang::En && spanish.is_none(),
                })
            }
            None => Some(self.cited(e.document.as_ref()?, &e.en, &e.es, lang)),
        };
        evidence.iter().filter_map(one).collect()
    }
}

pub fn router(guest: Arc<Guest>, side: Arc<Side>) -> Router {
    Router::new()
        .route("/", get(front))
        .route("/{lang}/", get(home))
        .route("/{lang}/guide/{id}", get(guide))
        .route("/{lang}/emergencies", get(emergencies))
        .route("/{lang}/help", get(help))
        .route("/{lang}/meet", get(meet))
        .route("/{lang}/guides", get(all_guides))
        .route("/{lang}/guides/{list}", get(some_guides))
        .route("/{lang}/languages", get(languages))
        .route("/{lang}/doc/{key}", get(document))
        .route("/{lang}/read/{key}", get(go_to_page))
        .route("/{lang}/read/{key}/{page}", get(read))
        .route("/{lang}/search", get(search))
        .route("/{lang}/save", get(save))
        .route("/{lang}/books", get(books))
        .route("/{lang}/media", get(media_page))
        .route("/{lang}/map", get(street_map))
        .route("/{lang}/map/paper", get(map_on_paper))
        .route("/map/{version}/picture", get(picture))
        .route("/{lang}/apps", get(phone_apps))
        .route("/{lang}/ask", get(ask_by_radio))
        .route("/{lang}/tools", get(calculators))
        .route("/{lang}/about", get(about))
        .route("/file/{key}", get(file))
        .route("/pack/{name}", get(pack))
        .route("/map/{version}/{z}/{x}/{y}", get(square))
        .route("/static/{version}/{*name}", get(static_file))
        .merge(brand::routes(brand::Kept::Guests))
        .route("/terms/{name}", get(terms))
        .fallback(missing)
        .layer(axum::middleware::from_fn(fair::share))
        .layer(axum::Extension(Arc::clone(&side)))
        .layer(axum::middleware::from_fn_with_state(side, door))
        .with_state(guest)
}

/// Phones test a new network by asking for a page they know. Sending them here
/// makes them open this site. They are never told that there is internet, so
/// they keep using their own signal for everything else. This answers under its
/// number and its short name, and sends people to the number, because that
/// works without a name service too.
async fn door(State(side): State<Arc<Side>>, request: Request, next: Next) -> Response {
    if web::is_ours(request.headers(), &side.names) { next.run(request).await } else { web::redirect(&side.home) }
}

impl Guest {
    /// The language of a phone, or the one that the owner has chosen.
    fn wanted(&self, headers: &HeaderMap) -> Lang {
        let said = headers.get(header::ACCEPT_LANGUAGE).and_then(|v| v.to_str().ok()).unwrap_or("");
        Lang::negotiate(said, self.texts.now().content.locale.language)
    }
}

async fn missing(State(guest): App, headers: HeaderMap, request: Request) -> Response {
    let lang = request.uri().path().split('/').nth(1).and_then(Lang::from_code);
    Failure::Missing(lang.unwrap_or_else(|| guest.wanted(&headers))).show(&guest)
}

async fn front(State(guest): App, headers: HeaderMap) -> Response {
    web::redirect(&format!("/{}/", guest.wanted(&headers).code()))
}

/// Runs a page builder away from the threads that serve connections, because
/// it reads files, and turns a failure into a page.
async fn build(guest: Arc<Guest>, code: String, work: impl FnOnce(&Guest, Lang) -> Reply + Send + 'static) -> Response {
    let Some(lang) = Lang::from_code(&code) else { return Failure::Missing(Lang::En).show(&guest) };
    let worker = Arc::clone(&guest);
    match tokio::task::spawn_blocking(move || work(&worker, lang)).await {
        Ok(Ok(r)) => r,
        Ok(Err(f)) => f.show(&guest),
        Err(e) => Failure::Broken(lang, e.to_string()).show(&guest),
    }
}

async fn home(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let posted = g.posted();
        let notices: Vec<Value> = posted
            .board
            .showing(jiff::Timestamp::now())
            .into_iter()
            .map(|n| {
                context! {
                    message => n.message.get(lang),
                    area => n.area.get(lang),
                    source => n.source.trim_end_matches('.'),
                    urgent => n.urgent,
                    observed => web::moment(n.observed, lang),
                    published => web::moment(n.posted, lang),
                    time_checked => n.clock.checked(),
                    expires => web::moment(n.expires, lang),
                }
            })
            .collect();
        let guides = &loaded.site.content.pages;
        let further = guides.iter().filter(|p| p.further_down);
        let further: Vec<Value> = further
            .map(|p| context! { id => &p.id, icon => &p.icon, title => p.title.get(lang), note => p.note.get(lang) })
            .collect();
        let items = &loaded.shelf.manifest.items;
        let more = context! {
            notices,
            connection => crate::connectivity::view(&g.share),
            news => crate::news::view(&g.share, true),
            briefing => if liferaft_core::shelf::state_reads_restricted(&g.share) {
                Value::from(())
            } else {
                let latest = crate::briefing::view(&g.share);
                if liferaft_core::shelf::state_reads_restricted(&g.share) { Value::from(()) } else { latest }
            },
            tiles => tiles(&loaded.site, lang, posted.mode, loaded.has_map()),
            further,
            clock_checked => posted.clock.checked(),
            battery_low => posted.power.low,
            crowded => posted.crowded,
            languages => other_languages(&loaded.shelf),
            has_books => items.iter().any(|i| matches!(i.item.kind, Kind::Book | Kind::Archive) && media_of(i).is_none()),
            has_media => items.iter().any(|i| media_of(i).is_some()),
            has_apps => items.iter().any(|i| i.item.kind == Kind::App),
            asks => !posted.radios.is_empty(),
        };
        g.page(lang, "", "home.html", more)
    })
    .await
}

/// The large buttons on the first page. What the mode needs most comes first.
fn tiles(site: &Site, lang: Lang, mode: Mode, has_map: bool) -> Vec<Value> {
    struct Tile<'a>(&'a str, String, &'a str, &'a str, &'a str);
    let guides = site.content.pages.iter().filter(|p| !p.further_down);
    let guides = guides.map(|p| Tile(&p.id, format!("guide/{}", p.id), &p.icon, p.title.get(lang), p.note.get(lang)));
    let map = if has_map { ("streets", "map") } else { ("maps", "guides/maps") };
    // Only a guide with a chapter for each kind of emergency has this list.
    let list = (!site.content.library.hazards.is_empty()).then_some(("emergencies", "emergencies", "alert"));
    let pages = [("help", "help", "phone"), (map.0, map.1, "maps"), ("meet", "meet", "meet"), ("save", "save", "save")];
    let pages = list.into_iter().chain(pages);
    let pages = pages.map(|(id, href, icon)| {
        let word = |key: String| site.word(lang, &key);
        Tile(id, href.into(), icon, word(format!("tile_{id}")), word(format!("tile_{id}_note")))
    });
    let mut all: Vec<Tile> = guides.chain(pages).collect();
    let first = mode.first();
    all.sort_by_key(|t| first.iter().position(|id| *id == t.0).unwrap_or(first.len()));
    let shown = |(n, Tile(id, href, icon, title, note)): (usize, Tile)| {
        // The first ones stand out. How many there are depends on the guides.
        let first = if first.is_empty() { href.starts_with("guide/") } else { n < 3 };
        context! { id, href => format!("/{}/{href}", lang.code()), icon, title, note, first }
    };
    all.into_iter().enumerate().map(shown).collect()
}

/// Languages on the shelf besides the two of this site.
fn other_languages(shelf: &Shelf) -> Vec<Value> {
    liferaft_core::lang::DOC_LANGS
        .iter()
        .filter(|l| Lang::from_code(l.code).is_none())
        .filter(|l| shelf.manifest.items.iter().any(|i| i.item.kind == Kind::Document && i.item.language == l.code))
        .map(|l| context! { code => l.code, native => l.native })
        .collect()
}

async fn guide(State(guest): App, Path((code, id)): Path<(String, String)>) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let content = &loaded.site.content;
        let p = content.page(&id).ok_or(Failure::Missing(lang))?;
        let sections: Vec<Value> = p
            .sections
            .iter()
            .map(|s| {
                context! {
                    heading => s.heading.get(lang),
                    steps => if lang == Lang::En { &s.steps.en } else { &s.steps.es },
                    warn => s.warn,
                    tool => &s.tool,
                    guide => s.guide.as_ref().and_then(|id| content.page(id)).map(|p| {
                        context! { id => &p.id, title => p.title.get(lang) }
                    }),
                    channels => Serde(&s.channels),
                    sources => loaded.evidence(&s.sources, lang),
                    pictures => s.pictures.iter().map(|d| context! { step => d.step, name => &d.name, alt => d.alt.get(lang) }).collect::<Vec<_>>(),
                }
            })
            .collect();
        let posted = g.posted();
        let away = posted.mode.hides_home();
        let contacts = p.contacts.iter().filter_map(|c| content.contact(c)).filter(|c| !(away && c.local));
        let contacts: Vec<Value> = contacts.map(|c| contact(c, lang)).collect();
        let beat = p.sections.iter().any(|s| s.tool.as_deref() == Some("beat"));
        let drawings = p.sections.iter().any(|s| !s.pictures.is_empty());
        let p = context! { icon => &p.icon, title => p.title.get(lang), lead => p.lead.get(lang), beat, drawings };
        let asks = id == "radio" && !posted.radios.is_empty();
        g.page(lang, &format!("guide/{id}"), "guide.html", context! { p, sections, contacts, asks })
    })
    .await
}

fn contact(c: &liferaft_core::content::Contact, lang: Lang) -> Value {
    context! {
        label => if lang == Lang::En { &c.en } else { &c.es },
        note => c.note.as_ref().map(|n| n.get(lang)),
        number => &c.number,
        urgent => c.urgent,
    }
}

async fn emergencies(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let hazards: Vec<Value> = loaded
            .site
            .content
            .library
            .hazards
            .iter()
            .filter_map(|h| {
                // A few topics are only in the newer English edition.
                let c = loaded.cited("guide", &[h.page_en], h.page_es.as_slice(), lang);
                let href = c.pages.first()?.href.clone()?;
                Some(context! { title => if lang == Lang::En { &h.en } else { &h.es }, href, foreign => c.foreign })
            })
            .collect();
        if loaded.site.content.library.hazards.is_empty() {
            return Err(Failure::Missing(lang));
        }
        g.page(lang, "emergencies", "emergencies.html", context! { hazards })
    })
    .await
}

async fn help(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let c = g.texts.now().content.contacts.shown(g.posted().mode.hides_home());
        let pick = |en: &String, es: &String| if lang == Lang::En { en.clone() } else { es.clone() };
        let more = context! {
            contacts => c.contacts.iter().map(|c| contact(c, lang)).collect::<Vec<_>>(),
            places => c.places.iter().map(|p| context! { label => pick(&p.en, &p.es), address => &p.address, number => &p.number }).collect::<Vec<_>>(),
            radios => c.radios.iter().map(|r| context! { label => pick(&r.en, &r.es), frequency => &r.frequency }).collect::<Vec<_>>(),
            checked => written_day(&c.checked, lang),
        };
        g.page(lang, "help", "help.html", more)
    })
    .await
}

fn written_day(text: &str, lang: Lang) -> String {
    text.parse().map_or_else(|_| text.to_string(), |d| web::day(d, lang))
}

async fn meet(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| g.page(lang, "meet", "meet.html", context! {})).await
}

/// One row for each document, in the reader's language if there is one.
fn best_editions(shelf: &Shelf, ids: impl Iterator<Item = String>, lang: Lang) -> Vec<Card> {
    ids.filter_map(|id| edition(shelf, &id, lang)).map(|i| card(i, lang)).collect()
}

fn group_word(group: Group) -> &'static str {
    match group {
        Group::Essentials => "group_essentials",
        Group::Maps => "group_maps",
        Group::Added => "added_title",
        _ => "group_more",
    }
}

async fn all_guides(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let word = |key| loaded.site.word(lang, key);
        let library = &loaded.site.content.library;
        let areas: Vec<Value> = library
            .areas
            .iter()
            .filter(|a| a.documents.iter().any(|d| edition(&loaded.shelf, d, lang).is_some()))
            .map(|a| context! { title => if lang == Lang::En { &a.en } else { &a.es }, href => format!("/{}/guides/{}", lang.code(), a.id) })
            .collect();
        let added = loaded.shelf.manifest.items.iter().filter(|i| i.item.group == Group::Added && is_file(i.item.kind));
        let groups: Vec<Value> = [Group::Essentials, Group::Maps, Group::More]
            .into_iter()
            .map(|group| {
                let ids = library.documents.iter().filter(|d| d.group == group).map(|d| d.id.clone());
                (group, best_editions(&loaded.shelf, ids, lang))
            })
            .chain([(Group::Added, added.map(|i| card(i, lang)).collect())])
            .filter(|(_, docs)| !docs.is_empty())
            .map(|(group, docs)| context! { id => Serde(group), heading => word(group_word(group)), docs })
            .collect();
        let links: Vec<Value> =
            if areas.is_empty() { vec![] } else { vec![context! { heading => word("guides_areas"), links => areas }] };
        let short = loaded.site.content.pages.iter().map(|p| context! { id => &p.id, title => p.title.get(lang) });
        let short: Vec<Value> = short.collect();
        let more = context! { title => word("guides_title"), icon_name => "guides", lead => "", short, links, groups };
        g.page(lang, "guides", "guides.html", more)
    })
    .await
}

async fn some_guides(State(guest): App, Path((code, list)): Path<(String, String)>) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let word = |key| loaded.site.word(lang, key);
        let library = &loaded.site.content.library;
        let (title, icon_name, lead, docs) = if list == "maps" {
            let ids = library.documents.iter().filter(|d| d.group == Group::Maps || d.map).map(|d| d.id.clone());
            (word("group_maps").to_string(), "maps", word("maps_note"), best_editions(&loaded.shelf, ids, lang))
        } else if let Some(area) = library.areas.iter().find(|a| a.id == list) {
            let title = if lang == Lang::En { &area.en } else { &area.es };
            (title.clone(), "guides", "", best_editions(&loaded.shelf, area.documents.iter().cloned(), lang))
        } else if let Some(language) = doc_lang(&list) {
            let mine =
                loaded.shelf.manifest.items.iter().filter(|i| i.item.kind == Kind::Document && i.item.language == list);
            (language.native.to_string(), "languages", word("languages_lead"), mine.map(|i| card(i, lang)).collect())
        } else {
            return Err(Failure::Missing(lang));
        };
        let groups: Vec<Value> =
            if docs.is_empty() { vec![] } else { vec![context! { id => &list, heading => "", docs }] };
        let streets = list == "maps" && loaded.shelf.manifest.items.iter().any(|i| i.item.kind == Kind::Map);
        let links = streets.then(|| {
            let map = context! { title => word("map_title"), href => format!("/{}/map", lang.code()) };
            context! { heading => "", links => vec![map] }
        });
        let links: Vec<Value> = links.into_iter().collect();
        let more = context! { title, icon_name, lead, short => false, links, groups };
        g.page(lang, &format!("guides/{list}"), "guides.html", more)
    })
    .await
}

async fn languages(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let word = |key| loaded.site.word(lang, key);
        let links: Vec<Value> = liferaft_core::lang::DOC_LANGS
            .iter()
            .filter(|l| {
                loaded.shelf.manifest.items.iter().any(|i| i.item.kind == Kind::Document && i.item.language == l.code)
            })
            .map(|l| context! { title => l.native, href => format!("/{}/guides/{}", lang.code(), l.code) })
            .collect();
        let more = context! {
            title => word("languages_title"),
            icon_name => "languages",
            lead => word("languages_lead"),
            short => false,
            links => vec![context! { heading => "", links }],
            groups => Vec::<Value>::new(),
        };
        g.page(lang, "languages", "guides.html", more)
    })
    .await
}

async fn document(State(guest): App, Path((code, key)): Path<(String, String)>) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let i = loaded.shelf.get(&key).filter(|i| is_file(i.item.kind)).ok_or(Failure::Missing(lang))?;
        if media_of(i).is_some() {
            return Ok(web::redirect(&format!("/{}/media#{key}", lang.code())));
        }
        let editions: Vec<Value> = loaded
            .shelf
            .manifest
            .items
            .iter()
            .filter(|o| o.item.kind == Kind::Document && o.item.id == i.item.id && o.item.key != key)
            .filter_map(|o| Some(context! { key => &o.item.key, language => &o.item.language, native => doc_lang(&o.item.language)?.native }))
            .collect();
        let collected = written_day(&loaded.site.content.library.collected, lang);
        let d = card(i, lang);
        g.page(lang, &format!("doc/{key}"), "doc.html", context! { d, editions, collected })
    })
    .await
}

#[derive(Deserialize)]
struct PageNumber {
    #[serde(default)]
    page: String,
}

async fn go_to_page(Path((code, key)): Path<(String, String)>, Query(q): Query<PageNumber>) -> Response {
    let page: u32 = q.page.trim().parse().unwrap_or(1);
    let plain = |t: &str| t.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'));
    let code = Lang::from_code(&code).unwrap_or(Lang::En).code();
    if plain(&key) { web::redirect(&format!("/{code}/read/{key}/{page}")) } else { web::redirect("/") }
}

async fn read(State(guest): App, Path((code, key, page)): Path<(String, String, String)>) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let i = loaded.shelf.get(&key).filter(|i| i.readable && !i.item.picture).ok_or(Failure::Missing(lang))?;
        let pages = loaded.shelf.pages(i);
        let page: usize = page.parse().map_err(|_| Failure::Missing(lang))?;
        let Some(text) = page.checked_sub(1).and_then(|p| pages.get(p)) else {
            let last = pages.len().max(1);
            return Ok(web::redirect(&format!("/{}/read/{key}/{}", lang.code(), page.clamp(1, last))));
        };
        let blocks = reader::blocks(text);
        let more = context! {
            d => card(i, lang),
            page,
            pages => pages.len(),
            in_doubt => blocks.is_none(),
            blocks => Serde(blocks.unwrap_or_default()),
        };
        g.page(lang, &format!("read/{key}/{page}"), "read.html", more)
    })
    .await
}

#[derive(Deserialize)]
struct Asked {
    #[serde(default)]
    q: String,
}

async fn search(State(guest): App, Path(code): Path<String>, Query(asked): Query<Asked>) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let q: String = asked.q.trim().chars().take(120).collect();
        let found = loaded.index(g.posted().mode.hides_home()).search(&q, lang, 20);
        let mut shown = HashSet::new();
        let hits: Vec<Value> = found
            .hits
            .iter()
            .filter_map(|h| {
                if let Some((code, id)) = h.key.strip_prefix(OWN).and_then(|k| k.split_once(':')) {
                    // Both languages can have the word. The better one counts.
                    let language = Lang::from_code(code).filter(|_| shown.insert(id))?;
                    return own_hit(&loaded.site, h, language, id, lang);
                }
                let i = loaded.shelf.get(&h.key)?;
                let pages = if h.page > 0 { loaded.shelf.pages(i) } else { vec![] };
                let shown = |page: u32| {
                    !i.item.picture && pages.get(page as usize - 1).is_some_and(|p| reader::blocks(p).is_some())
                };
                let app = i.item.kind == Kind::App;
                let href = match h.page {
                    _ if app => format!("/{}/apps#{}", lang.code(), i.item.id),
                    0 => format!("/{}/doc/{}", lang.code(), h.key),
                    p if shown(p) => format!("/{}/read/{}/{p}", lang.code(), h.key),
                    p => format!("/file/{}#page={p}", h.key),
                };
                let language = doc_lang(&i.item.language)?;
                Some(context! {
                    key => &h.key,
                    title => i.item.title.get(lang),
                    language => &i.item.language,
                    native => if app { "Android" } else { language.native },
                    own => "",
                    app,
                    rtl => language.rtl,
                    page => h.page,
                    href,
                    snippet => Serde(&h.snippet),
                    more => h.more.iter().copied().filter(|p| shown(*p)).collect::<Vec<_>>(),
                })
            })
            .collect();
        let path = format!("search?q={}", web::encode(&q));
        // "Example Road" isn't in any guide.
        let has_map = !q.is_empty() && loaded.has_map();
        let on_map = has_map.then(|| format!("/{}/map?q={}", lang.code(), web::encode(&q)));
        g.page(lang, &path, "search.html", context! { q, hits, corrected => found.corrected, on_map })
    })
    .await
}

async fn books(State(guest): App, Extension(side): Extension<Arc<Side>>, Path(code): Path<String>) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let of = |kind: Kind, added: bool| {
            let items = loaded.shelf.manifest.items.iter();
            items.filter(move |i| {
                i.item.kind == kind && (i.item.group == Group::Added) == added && media_of(i).is_none()
            })
        };
        let archives = |added| {
            let archive = |i: &ShelfItem| {
                let href = side.books.as_ref().map(|b| format!("{b}/viewer#{}", i.item.id));
                context! { title => i.item.title.get(lang), size => web::size(i.item.bytes), href }
            };
            of(Kind::Archive, added).map(archive).collect::<Vec<_>>()
        };
        let books = |added| of(Kind::Book, added).map(|i| card(i, lang)).collect::<Vec<_>>();
        let more = context! {
            archives => archives(false),
            books => books(false),
            own_archives => archives(true),
            own_books => books(true),
            reader => side.books.is_some(),
        };
        g.page(lang, "books", "books.html", more)
    })
    .await
}

/// What a phone plays, from the files that the owner has added.
fn media_of(i: &ShelfItem) -> Option<Media> {
    Media::of(&i.item.file).filter(|_| i.item.group == Group::Added)
}

async fn media_page(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let of = |kind: Media| {
            let items = loaded.shelf.manifest.items.iter().filter(move |i| media_of(i) == Some(kind));
            items.map(|i| card(i, lang)).collect::<Vec<_>>()
        };
        let quiet = g.posted().power.quiet;
        g.page(lang, "media", "media.html", context! { audio => of(Media::Audio), video => of(Media::Video), quiet })
    })
    .await
}

async fn street_map(State(guest): App, Path(code): Path<String>, Query(asked): Query<AskedMap>) -> Response {
    map_page(guest, code, asked, "map", "map.html").await
}

async fn map_on_paper(State(guest): App, Path(code): Path<String>, Query(mut asked): Query<AskedMap>) -> Response {
    let _turn = map::DRAWING.acquire().await;
    asked.on_paper = true;
    map_page(guest, code, asked, "map/paper", "map_paper.html").await
}

async fn map_page(
    guest: Arc<Guest>,
    code: String,
    asked: AskedMap,
    path: &'static str,
    template: &'static str,
) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let maps = loaded.maps();
        if maps.is_empty() {
            return Ok(web::redirect(&format!("/{}/guides/maps", lang.code())));
        }
        let m = maps.page(&loaded.site, lang, &format!("/{}/map", lang.code()), g.posted().start, &asked);
        let files = loaded.shelf.manifest.items.iter().any(|i| is_file(i.item.kind) && i.item.group == Group::Maps);
        g.page(lang, &format!("{path}{}", asked.again()), template, context! { m, files }).map(web::with_map)
    })
    .await
}

async fn picture(State(guest): App, Path(version): Path<String>, Query(wish): Query<Wish>) -> Response {
    let turn = map::DRAWING.acquire().await;
    let draw = move || {
        let _turn = turn;
        guest.loaded().maps().picture(&version, &wish, true)
    };
    tokio::task::spawn_blocking(draw)
        .await
        .unwrap_or_else(|_| web::html(StatusCode::INTERNAL_SERVER_ERROR, String::new()))
}

async fn phone_apps(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let apps = apps::list(&loaded.site.content, loaded.shelf.manifest.items.iter().map(|i| &i.item), lang);
        if apps.is_empty() {
            return Err(Failure::Missing(lang));
        }
        g.page(lang, "apps", "apps.html", context! { apps, asks => !g.posted().radios.is_empty() })
    })
    .await
}

/// How people miles away get an answer, as long as a radio here gives any.
async fn ask_by_radio(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let has_apps = loaded.shelf.manifest.items.iter().any(|i| i.item.kind == Kind::App);
        g.page(lang, "ask", "ask.html", context! { has_apps, ..g.asked(&loaded.site, lang) })
    })
    .await
}

async fn square(State(guest): App, Path((version, z, x, y)): Path<(String, u8, u32, u32)>) -> Response {
    let read = move || guest.loaded().maps().square(&version, z, x, y);
    tokio::task::spawn_blocking(read)
        .await
        .unwrap_or_else(|_| web::html(StatusCode::INTERNAL_SERVER_ERROR, String::new()))
}

/// Numbers as people type them: "1.5", "1,5", "−5" or "60 %". "½" is too much
/// to ask.
fn number(text: &str) -> Option<f64> {
    let plain = text.replace(',', ".").replace('−', "-");
    plain.trim_end_matches(['%', '°', ' ']).trim().parse::<f64>().ok().filter(|n| n.is_finite())
}

/// What people can see of the wind, by the strongest it can be then, in miles
/// per hour (the Beaufort scale).
const WINDS: [u32; 9] = [3, 7, 12, 18, 24, 31, 38, 46, 60];

fn degrees(fahrenheit: f64, units: Units) -> String {
    let one = |n: f64| (n.round() as i32).to_string().replace('-', "−");
    let (f, c) = (one(fahrenheit), one((fahrenheit - 32.0) / 1.8));
    match units {
        Units::Us => format!("{f}\u{a0}°F ({c}\u{a0}°C)"),
        Units::Metric => format!("{c}\u{a0}°C ({f}\u{a0}°F)"),
    }
}

/// How the air feels, in words, with the first aid that goes with it.
fn feels_shown(site: &Site, feels: Feels, lang: Lang) -> Value {
    let (like, key, aid) = match feels {
        Feels::Cold(like, skin) => {
            let (key, aid) = match skin {
                Skin::Safe => ("feels_safe", "Too cold"),
                Skin::Slow => ("feels_slow", "Frostbite"),
                Skin::FreezesIn30 => ("feels_30", "Frostbite"),
                Skin::FreezesIn10 => ("feels_10", "Frostbite"),
                Skin::FreezesIn5 => ("feels_5", "Frostbite"),
            };
            (Some(like), key, aid)
        }
        Feels::Mild => (None, "feels_mild", ""),
        Feels::HowHumid => (None, "feels_how_humid", ""),
        Feels::Hot(like, heat) => {
            let (key, aid) = match heat {
                Heat::Low => ("feels_low", ""),
                Heat::Caution => ("feels_caution", "Too hot"),
                Heat::ExtremeCaution => ("feels_extreme_caution", "Too hot"),
                Heat::Danger => ("feels_danger", "Too hot"),
                Heat::ExtremeDanger => ("feels_extreme_danger", "Too hot"),
            };
            (Some(like), key, aid)
        }
    };
    let like = like.map(|n| {
        let before = if n >= tools::HOTTEST { "feels_above" } else { "feels_like" };
        format!("{} {}.", site.word(lang, before), degrees(n, site.content.locale.units))
    });
    let guide = site.content.page("firstaid").filter(|_| !aid.is_empty()).and_then(|p| {
        let at = p.sections.iter().position(|s| s.heading.en.starts_with(aid))?;
        let title = format!("{}: {}", p.title.get(lang), p.sections[at].heading.get(lang));
        Some(context! { title, href => format!("/{}/guide/firstaid#s{}", lang.code(), at + 1) })
    });
    context! { like, text => site.word(lang, key), guide }
}

/// Quarters the way a measuring spoon is marked: 6 is "1½".
fn quarters(n: u32) -> String {
    let part = ["", "¼", "½", "¾"][n as usize % 4];
    if n < 4 { part.into() } else { format!("{}{part}", n / 4) }
}

async fn calculators(
    State(guest): App,
    Path(code): Path<String>,
    Query(f): Query<BTreeMap<String, String>>,
) -> Response {
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let text = |key: &str| f.get(key).map_or(String::new(), |v| v.chars().take(12).collect());
        let word = |key| loaded.site.word(lang, key);
        // Until somebody chooses, it is what the owner has chosen.
        let locale = &loaded.site.content.locale;
        let pick = |key: &str, metric: &'static str, us: &'static str| match text(key) {
            said if said == metric => metric,
            said if said == us => us,
            _ if locale.units == Units::Metric => metric,
            _ => us,
        };
        let (water, unit) = (text("water"), pick("unit", "l", "gal"));
        let gallons = number(&water).map(|n| if unit == "l" { n / tools::LITERS_PER_GALLON } else { n });
        let cloudy = f.contains_key("cloudy");
        let battery = number(&text("wh")).zip(number(&text("w"))).and_then(|(wh, w)| tools::runtime_hours(wh, 0.8, w));
        let round = |h: f64| if h < 10.0 { format!("{h:.1}") } else { format!("{h:.0}") };
        let (deg, wind) = (pick("deg", "c", "f"), number(&text("wind")).unwrap_or(0.0));
        let outside = number(&text("temp")).map(|n| if deg == "c" { n * 1.8 + 32.0 } else { n });
        let feels = outside.and_then(|t| tools::feels(t, wind, number(&text("humidity"))));
        let online = |id: &str| Evidence { online: Some(id.into()), ..Evidence::default() };
        let now = jiff::Timestamp::now();
        let today = web::local(now).date();
        let posted = g.posted();
        let spot = map::known(&loaded.site, posted.start.as_ref());
        let sun = spot.and_then(|at| tools::sun(today, at.lat, at.lon));
        let midnight = jiff::tz::TimeZone::UTC.to_timestamp(today.at(0, 0, 0, 0)).ok();
        let shown = |minutes: f64| {
            let at = midnight.map(|m| m + jiff::SignedDuration::from_secs((minutes * 60.0) as i64));
            at.map_or(String::new(), |at| web::clock(web::local(at).time(), lang))
        };
        let more = context! {
            f => context! {
                water, unit, cloudy, hours => text("hours"), wh => text("wh"), w => text("w"),
                temp => text("temp"), deg, wind => wind as u32, humidity => text("humidity"),
            },
            bleach => gallons.and_then(|n| tools::bleach(n, cloudy)).map(|b| {
                let spoons = b.quarter_teaspoons.map(|n| (quarters(n), word(if n > 4 { "teaspoons" } else { "teaspoon" })));
                context! { drops => b.drops, spoons => spoons.map(|(n, unit)| format!("{n} {unit}")) }
            }),
            food => number(&text("hours")).and_then(tools::food).map(Serde),
            battery => battery.map(round),
            winds => WINDS.map(|mph| (mph, loaded.site.word(lang, &format!("feels_wind_{mph}")).to_string())).to_vec(),
            feels => feels.map(|f| feels_shown(&loaded.site, f, lang)),
            feels_sources => loaded.evidence(&["nws-wind-chill", "nws-heat-index", "nws-wind"].map(online), lang),
            sunrise => sun.map(|s| shown(s.0)),
            sunset => sun.map(|s| shown(s.1)),
            sun => spot.is_some(),
            clock_checked => posted.clock.checked(),
            bleach_sources => vec![loaded.cited("water", &[1], &[1], lang)],
            food_sources => vec![loaded.cited("food", &[2], &[2], lang)],
        };
        g.page(lang, "tools", "tools.html", more)
    })
    .await
}

async fn about(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let sources: Vec<Value> = loaded
            .shelf
            .manifest
            .items
            .iter()
            .filter(|i| i.item.source_url.is_some() && Lang::from_code(&i.item.language).is_some())
            .map(|i| context! { title => i.item.title.get(lang), publisher => &i.item.publisher, url => &i.item.source_url })
            .collect();
        let collected = written_day(&loaded.site.content.library.collected, lang);
        let credits = if loaded.has_map() { web::credits(false) } else { Vec::new() };
        g.page(lang, "about", "about.html", context! { sources, collected, credits })
    })
    .await
}

async fn static_file(State(guest): App, Path((version, name)): Path<(String, String)>) -> Response {
    let found = web::static_file(&version, &name).filter(|_| web::for_guests(&name));
    found.unwrap_or_else(|| Failure::Missing(Lang::En).show(&guest))
}

async fn terms(State(guest): App, Path(name): Path<String>) -> Response {
    web::terms(&name).unwrap_or_else(|| Failure::Missing(Lang::En).show(&guest))
}

/// Sends a shared file as it is.
pub fn send(method: &Method, headers: &HeaderMap, path: PathBuf, item: &ShelfItem) -> Response {
    let about = Download {
        name: item.item.file.clone(),
        mime: web::mime(&item.item.file),
        length: item.item.bytes,
        tag: format!("{:08x}-{:x}", item.crc32, item.item.bytes),
        attach: item.item.kind == Kind::App,
    };
    web::download(method, headers, about, |range| vec![Piece::File(path, range)])
}

async fn file(
    State(guest): App,
    Path(key): Path<String>,
    peer: Option<axum::Extension<Peer>>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    let loaded = guest.loaded();
    if let Some((i, media)) = loaded.shelf.get(&key).and_then(|i| Some((i, media_of(i)?))) {
        let answer = || send(&method, &headers, loaded.shelf.path(i), i);
        let quiet = guest.posted().power.quiet;
        return web::play(&guest.seats, peer.map(|p| p.0), quiet, media, answer);
    }
    let item = loaded.shelf.get(&key).filter(|i| is_file(i.item.kind)).or_else(|| {
        loaded.shelf.manifest.items.iter().find(|i| i.item.kind == Kind::App && app_family(&i.item.key) == key)
    });
    match item {
        Some(i) => send(&method, &headers, loaded.shelf.path(i), i),
        None => Failure::Missing(guest.wanted(&headers)).show(&guest),
    }
}

/// The files in the pocket pack, best edition for the language.
fn pack_items(loaded: &Loaded, lang: Lang) -> Vec<&ShelfItem> {
    loaded.site.content.library.pack.iter().filter_map(|id| edition(&loaded.shelf, id, lang)).collect()
}

/// What a member of the pack is made of.
enum Packed {
    Page(String),
    File(PathBuf),
}

impl Guest {
    /// The radios that answer people, and the words that they know.
    fn asked(&self, site: &Site, lang: Lang) -> Value {
        let radios = self.posted().radios.into_iter().map(|r| {
            context! {
                name => &r.name,
                kind => r.firmware.name(),
                meshcore => r.firmware == Firmware::MeshCore,
                qr => r.card.as_ref().and_then(|c| qr::svg(c, &r.name)),
                link => r.card,
            }
        });
        let answers = &site.content.answers;
        let words = std::iter::once(&answers.notices).chain(&answers.answers).map(|a| a.words.get(lang)[0].clone());
        context! { radios => radios.collect::<Vec<_>>(), words => words.collect::<Vec<_>>() }
    }

    /// The page that opens the pack, and everything it links to.
    fn pack_members(&self, loaded: &Loaded, lang: Lang) -> Result<Vec<Member<Packed>>, Failure> {
        let items = pack_items(loaded, lang);
        let words = loaded.site.words(lang);
        let content = &loaded.site.content;
        let pages: Vec<Value> = content
            .pages
            .iter()
            .map(|p| {
                let sections: Vec<Value> = p
                    .sections
                    .iter()
                    .map(|s| {
                        let steps = if lang == Lang::En { &s.steps.en } else { &s.steps.es };
                        context! {
                            heading => s.heading.get(lang),
                            steps,
                            channels => channels(s),
                            sources => loaded.evidence(&s.sources, lang),
                        }
                    })
                    .collect();
                context! { title => p.title.get(lang), lead => p.lead.get(lang), sections }
            })
            .collect();
        let docs: Vec<Value> = items
            .iter()
            .map(|i| context! { title => i.item.title.get(lang), file => web::encode(&i.item.file), size => web::size(i.item.bytes) })
            .collect();
        let contacts = content.contacts.shown(self.posted().mode.hides_home()).contacts;
        let page = context! {
            lang => lang.code(),
            t => words,
            pages,
            docs,
            contacts => contacts.iter().map(|c| contact(c, lang)).collect::<Vec<_>>(),
            checked => written_day(&content.contacts.checked, lang),
            collected => written_day(&content.library.collected, lang),
            ..self.asked(&loaded.site, lang)
        };
        let start = loaded.site.render("pack.html", page).map_err(|e| Failure::Broken(lang, e))?;
        let name = if lang == Lang::En { "START.html" } else { "INICIO.html" };
        let folder = if lang == Lang::En { "documents" } else { "documentos" };
        let (bytes, crc32) = (start.len() as u64, crc32fast::hash(start.as_bytes()));
        let mut members = vec![Member { name: name.into(), bytes, crc32, body: Packed::Page(start) }];
        members.extend(items.into_iter().map(|i| Member {
            name: format!("{folder}/{}", i.item.file),
            bytes: i.item.bytes,
            crc32: i.crc32,
            body: Packed::File(loaded.shelf.path(i)),
        }));
        Ok(members)
    }
}

async fn save(State(guest): App, Path(code): Path<String>) -> Response {
    build(guest, code, |g, lang| {
        let loaded = g.loaded();
        let members = g.pack_members(&loaded, lang)?;
        let layout = Layout::new(&members).map_err(|e| Failure::Broken(lang, format!("{e:?}")))?;
        let docs: Vec<Card> = pack_items(&loaded, lang).into_iter().map(|i| card(i, lang)).collect();
        g.page(lang, "save", "save.html", context! { docs, pack_size => web::size(layout.length) })
    })
    .await
}

async fn pack(State(guest): App, Path(name): Path<String>, method: Method, headers: HeaderMap) -> Response {
    let code = name.strip_prefix("life-raft-").and_then(|n| n.strip_suffix(".zip")).unwrap_or("").to_string();
    build(guest, code, move |g, lang| {
        let loaded = g.loaded();
        let members = g.pack_members(&loaded, lang)?;
        let layout = Layout::new(&members).map_err(|e| Failure::Broken(lang, format!("{e:?}")))?;
        let about = Download {
            name,
            mime: "application/zip",
            length: layout.length,
            tag: format!("{}-{}-{:08x}", loaded.shelf.manifest.rev, lang.code(), members[0].crc32),
            attach: true,
        };
        Ok(web::download(&method, &headers, about, |range| {
            let piece = |part| match part {
                Part::Bytes(b) => Piece::Bytes(b),
                Part::Body(n, r) => match &members[n].body {
                    Packed::File(path) => Piece::File(path.clone(), r),
                    Packed::Page(text) => Piece::Bytes(text.as_bytes()[r.start as usize..r.end as usize].to_vec()),
                },
            };
            layout.slice(range).into_iter().map(piece).collect()
        }))
    })
    .await
}
