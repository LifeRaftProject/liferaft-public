//! The first questions to a new owner: where the hub is, and how people there
//! read the time, measure things and call for help. Nothing is guessed from
//! anything but the owner's own answers, and all of it can be changed later.

use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::web;
use axum::Router;
use axum::extract::{Form, Query, State};
use axum::http::{HeaderMap, header};
use axum::response::Response;
use axum::routing::{get, post};
use liferaft_core::access::SignedIn;
use liferaft_core::bands::{BANDS, Band};
use liferaft_core::catalog::Kind;
use liferaft_core::content::Group;
use liferaft_core::control::{Answer, Ask, Status};
use liferaft_core::lang::Lang;
use liferaft_core::locale::{Country, Locale, Numbers, Units, dial};
use liferaft_core::mode::{Choice, Mode};
use liferaft_core::net::MINUTES;
use liferaft_core::shelf::Selection;
use minijinja::value::Serde;
use minijinja::{Value, context};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::Arc;

#[path = "area.rs"]
mod area;
#[path = "plans.rs"]
mod plans;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/library/kit", get(plans::kit::start).post(plans::kit::review))
        .route("/setup", get(first).post(second))
        .route("/setup/save", post(save))
        .route("/setup/plans", get(plans::index).post(plans::update))
        .route("/library/prepare", get(prepare))
        .route("/setup/later", post(later))
        .layer(axum::Extension(area::Latest::default()))
}

/// The preparation guide only links to existing owner actions. Never use
/// query text as a path, a provider URL or a request to change the library.
async fn prepare(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let source = match q.get("source").map(String::as_str) {
        Some("maps") => "maps",
        Some("kiwix") => "kiwix",
        Some("books") => "books",
        Some("notes") => "notes",
        Some("kolibri") => "kolibri",
        _ => "",
    };
    let worker = Arc::clone(&owner);
    let rows = tokio::task::spawn_blocking(move || {
        let library = worker.hub.library();
        let selection = worker.hub.lock().saved.selection.clone();
        let text = &worker.hub.places.text;
        library.catalog.iter().filter_map(|item| {
            let note = match (source, &item.kind) {
                ("maps", Kind::Map) => map_status(&item.path, &text.join(format!("{}.txt", item.key))).1,
                ("kiwix", Kind::Archive) => "",
                _ => return None,
            };
            Some(context! { file => &item.file, size => web::size(item.bytes), selected => selection.contains(&item.key), note })
        }).collect::<Vec<_>>()
    }).await;
    let Ok(rows) = rows else { return web::redirect("/library") };
    owner.page(Some(&who), "library", "owner/prepare.html", None, context! {source, rows})
}

/// The five numbers, by the names of their fields.
const NUMBERS: [(&str, &str); 5] = [
    ("emergency", "All emergencies"),
    ("ambulance", "Ambulance"),
    ("fire", "Fire"),
    ("police", "Police"),
    ("poison", "Poison center"),
];
/// The longest that the owner's own words for the place can be.
const WORDS: usize = 80;

/// What the owner has answered, or is offered to answer.
struct Said {
    language: Lang,
    country: Country,
    /// Where it is, in the owner's words.
    words: String,
    area: Option<area::Choice>,
    zone: String,
    twelve_hours: bool,
    units: Units,
    /// As typed, in the order of [`NUMBERS`].
    numbers: [String; 5],
    packs: Vec<String>,
    /// What guests see. Only the maps among it count here.
    maps: Selection,
    // Retain the original revision even when a validation error redisplays edited maps.
    rev: String,
    band: String,
    open: bool,
    minutes: u32,
    welcome: bool,
}

fn review_mark(selection: &Selection, area: Option<&area::Choice>) -> String {
    let mut mark = super::selection_mark(selection);
    if let Some(choice) = area {
        mark.push('.');
        mark.push_str(&choice.reference);
    }
    mark
}

/// Only a hub whose texts aren't about one place asks.
fn asks(owner: &Owner) -> bool {
    owner.hub.site().content.region.usual.is_none()
}

async fn status(owner: &Owner) -> Option<Status> {
    match owner.hub.line.ask_from_page(Ask::Status).await {
        Answer::Status(status) => Some(*status),
        _ => None,
    }
}

fn words_of(fields: &[(String, String)]) -> String {
    field(fields, "words").trim().chars().take(WORDS).collect()
}

/// The first page: language, country and the owner's words for the place.
async fn first(State(owner): App, axum::Extension(who): Who, headers: HeaderMap, Query(q): Query<Fields>) -> Response {
    if !asks(&owner) {
        return web::redirect("/settings");
    }
    let (locale, words) = {
        let saved = &owner.hub.lock().saved;
        (saved.locale.clone(), saved.region.clone())
    };
    let phone = headers.get(header::ACCEPT_LANGUAGE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let language = locale.as_ref().map_or_else(|| Lang::negotiate(phone, Lang::En), |l| l.language);
    let countries: Vec<Value> = Country::all().map(|c| context! { code => c.code, name => c.name }).collect();
    let more = context! {
        step => 1,
        area_changed => q.get("problem").is_some_and(|p| p == "area"),
        countries,
        words,
        language => language.code(),
        country => locale.map(|l| l.country),
    };
    owner.page(Some(&who), "settings", "owner/setup.html", Some(&q), more)
}

/// The second page, with what is usual in the chosen country to look over.
async fn second(
    axum::Extension(latest): axum::Extension<area::Latest>,
    State(owner): App,
    axum::Extension(who): Who,
    Form(fields): Posted,
) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/setup?problem=form");
    }
    if !asks(&owner) {
        return web::redirect("/settings");
    }
    let Some(country) = Country::get(field(&fields, "country")) else {
        return web::redirect("/setup?problem=country");
    };
    let raw = field(&fields, "lookup");
    if raw.chars().count() > 120 || raw.chars().any(char::is_control) {
        return web::redirect("/setup?problem=form");
    }
    let lookup = raw.trim();
    let prefix = field(&fields, "prefix") == "1";
    if prefix || !lookup.is_empty() {
        let language = Lang::from_code(field(&fields, "language")).unwrap_or_default();
        return area::review(&latest, &owner, &who, country, language, lookup, prefix).await;
    }
    let Ok(area) = area::confirm(&latest, &owner, &who, country, &fields).await else {
        return web::redirect("/setup?problem=area");
    };
    if area.is_none() {
        latest.begin(&who);
    }
    let status = status(&owner).await;
    let (locale, maps, open) = {
        let saved = &owner.hub.lock().saved;
        (saved.locale.clone(), saved.selection.clone(), saved.open_guests)
    };
    // Going over it again keeps what was said. A new country brings its own.
    let l = locale.filter(|l| l.country == country.code).unwrap_or_else(|| Locale::usual(&country));
    let status = status.as_ref();
    let said = Said {
        language: Lang::from_code(field(&fields, "language")).unwrap_or_default(),
        country,
        words: words_of(&fields),
        zone: l.zone,
        twelve_hours: l.twelve_hours,
        units: l.units,
        numbers: l.numbers.all().map(|(_, number)| number.to_string()),
        packs: l.packs,
        rev: review_mark(&maps, area.as_ref()),
        area,
        maps,
        band: l.band,
        open,
        minutes: status.map_or_else(|| Mode::Normal.usual(), |s| s.modes.choice(Mode::Normal)).minutes,
        welcome: status.is_some_and(|s| s.welcome),
    };
    details(&owner, &who, &said, vec![]).await
}

/// Only inspect paths from the owner's catalog. A readable archive does
/// not establish coverage, nor does a matching name prove the index is current.
fn map_status(path: &Path, index: &Path) -> (Option<[f64; 4]>, &'static str) {
    use std::io::ErrorKind::NotFound;
    let map = match path.symlink_metadata() {
        Err(e) if e.kind() == NotFound => return (None, "Map file missing. Restore the local copy."),
        Ok(m) if m.is_file() => m,
        _ => return (None, "Cannot open this map. Check the format and copy the complete file again."),
    };
    let Ok(archive) = liferaft_core::tiles::Map::open(path) else {
        return (None, "Cannot open this map. Check the format and copy the complete file again.");
    };
    let bounds = Some(archive.bounds);
    let unreadable = "Cannot read the place index. Rebuild it on your computer.";
    let list = match index.symlink_metadata() {
        Err(e) if e.kind() == NotFound => return (bounds, "Place index missing. Build it to search by name."),
        Ok(m) if m.is_file() => m,
        _ => return (bounds, unreadable),
    };
    let older = matches!((list.modified(), map.modified()), (Ok(t), Ok(m)) if t < m);
    let note = match std::fs::File::open(index).and_then(|f| liferaft_core::places::list_has_rows(&f)) {
        Err(_) => unreadable,
        Ok(false) => "No places indexed. Check the map layers and zoom levels.",
        Ok(true) if older => "Place index is older than the map. Rebuild it before searching.",
        Ok(true) => "Place index detected. Test a local name.",
    };
    (bounds, note)
}

async fn details(owner: &Owner, who: &SignedIn, said: &Said, problems: Vec<String>) -> Response {
    let site = owner.hub.site();
    let zone = |z: &str| context! { code => z, name => z.replace('_', " ") };
    let near: Vec<Value> = said.country.zones().map(zone).collect();
    let elsewhere: BTreeSet<&str> = Country::all()
        .flat_map(|c| c.zones().collect::<Vec<_>>())
        .filter(|z| said.country.zones().all(|near| near != *z))
        .collect();
    let elsewhere: Vec<Value> = elsewhere.into_iter().map(zone).collect();
    let usual: Vec<&Band> = Band::usual(said.country.code).collect();
    let band = |b: &Band| context! { name => b.name, title => b.title };
    let other_bands: Vec<Value> = BANDS.iter().filter(|b| !usual.contains(b)).map(band).collect();
    let usual_bands: Vec<Value> = usual.into_iter().map(band).collect();
    let packs: Vec<Value> = site
        .content
        .packs
        .iter()
        .filter_map(|code| Country::get(code))
        .map(|c| context! { code => c.code, name => c.name, on => said.packs.iter().any(|p| p == c.code) })
        .collect();
    let library = owner.hub.library();
    // Only street maps are editable here. Count the other files from saved
    // choices even when redisplaying a form with a validation error.
    let (selected, pending) = {
        let inner = owner.hub.lock();
        (inner.saved.selection.clone(), inner.saved.pending_selection.clone())
    };
    let mut groups = Vec::new();
    let (mut total, mut shared, mut bytes) = (0, 0, 0);
    let (mut reading, mut archives, mut apps, mut media) = (0, 0, 0, 0);
    for group in Group::ALL {
        let (mut count, mut on, mut size) = (0, 0, 0);
        for i in library.catalog.iter().filter(|i| i.group == group) {
            match i.kind {
                Kind::Book if super::media::of(i).is_some() => media += 1,
                Kind::Document | Kind::Book => reading += 1,
                Kind::Archive => archives += 1,
                Kind::App => apps += 1,
                Kind::Map => continue,
            }
            count += 1;
            on += usize::from(selected.contains(&i.key));
            size += i.bytes;
        }
        if count > 0 {
            groups.push(context! { name => super::group_name(group), count, on, size => web::size(size) });
            total += count;
            shared += on;
            bytes += size;
        }
    }
    let snapshot = Arc::clone(&library);
    let text = owner.hub.places.text.clone();
    let checks = tokio::task::spawn_blocking(move || {
        snapshot
            .catalog
            .iter()
            .filter(|i| i.kind == Kind::Map)
            .map(|i| (i.key.clone(), map_status(&i.path, &text.join(format!("{}.txt", i.key)))))
            .collect::<BTreeMap<_, _>>()
    })
    .await
    .unwrap_or_default();
    let maps: Vec<Value> = library
        .catalog
        .iter()
        .filter(|i| i.kind == Kind::Map)
        .map(|i| {
            let (title, size) = (i.title.get(Lang::En), web::size(i.bytes));
            context! {
                key => i.key.as_str(), title => (title != i.id).then_some(title), size, file => i.file.as_str(),
                suggested => checks.get(&i.key).and_then(|c| c.0).is_some_and(|bounds|
                    said.area.as_ref().is_some_and(|choice| area::includes(bounds, choice.point))),
                note => checks.get(&i.key).map_or("Map check unavailable. Try again.", |c| c.1),
                on => said.maps.contains(&i.key), review => pending.contains(&i.key),
            }
        })
        .collect();
    let numbers: Vec<Value> = NUMBERS
        .iter()
        .zip(&said.numbers)
        .map(|((name, label), typed)| context! { name => *name, label => *label, typed => typed.as_str() })
        .collect();
    let more = context! {
        step => 2,
        rev => &said.rev,
        language => said.language.code(),
        country => said.country.code,
        country_name => said.country.name,
        words => said.words.as_str(),
        area => said.area.as_ref().map(|a| context! {
            reference => &a.reference, source => a.source.as_ref().map(|s| s.view()), coarse => a.coarse, point => format!("{:.4}, {:.4}", a.point.lat, a.point.lon),
        }),
        zone => said.zone.as_str(),
        near,
        elsewhere,
        twelve_hours => said.twelve_hours,
        us_units => said.units == Units::Us,
        numbers,
        packs,
        local_pack => site.content.packs.contains(said.country.code),
        maps,
        preview_map => checks.values().any(|c| c.0.is_some()),
        groups,
        total,
        shared,
        size => web::size(bytes),
        reading,
        archives,
        apps,
        media,
        check => Serde(owner.library_finding()),
        chosen_band => said.band.as_str(),
        usual_bands,
        other_bands,
        open => said.open,
        times => MINUTES,
        chosen => said.minutes,
        welcome => said.welcome,
        problems,
    };
    owner.page(Some(who), "settings", "owner/setup.html", None, more)
}

/// The answers as the second page sends them.
fn typed(country: Country, area: Option<area::Choice>, fields: &[(String, String)]) -> Said {
    let all = |name: &'static str| fields.iter().filter(move |(k, _)| k == name).map(|(_, v)| v.clone());
    Said {
        language: Lang::from_code(field(fields, "language")).unwrap_or_default(),
        country,
        words: words_of(fields),
        area,
        zone: field(fields, "zone").to_string(),
        twelve_hours: field(fields, "clock") == "12",
        units: if field(fields, "units") == "us" { Units::Us } else { Units::Metric },
        numbers: NUMBERS.map(|(name, _)| field(fields, name).trim().to_string()),
        packs: all("pack").collect(),
        maps: all("map").collect(),
        rev: field(fields, "rev").to_string(),
        band: field(fields, "band").to_string(),
        open: field(fields, "mode") == "open",
        minutes: field(fields, "minutes").parse().unwrap_or(0),
        welcome: field(fields, "welcome") == "1",
    }
}

/// What the hub keeps of it, or what is wrong with it.
fn locale(said: &Said) -> Result<Locale, Vec<String>> {
    let mut wrong = Vec::new();
    let mut good = <[String; 5]>::default();
    for ((number, typed), (_, label)) in good.iter_mut().zip(&said.numbers).zip(NUMBERS) {
        match dial(typed) {
            Some(dialed) => *number = dialed,
            None if typed.is_empty() => {}
            None => wrong.push(format!(
                "{label}: \u{201c}{typed}\u{201d} isn't a phone number. Use digits, with spaces or hyphens."
            )),
        }
    }
    if !wrong.is_empty() {
        return Err(wrong);
    }
    let [emergency, ambulance, fire, police, poison] = good;
    let locale = Locale {
        language: said.language,
        country: said.country.code.into(),
        zone: said.zone.clone(),
        twelve_hours: said.twelve_hours,
        units: said.units,
        numbers: Numbers { emergency, ambulance, fire, police, poison },
        packs: said.packs.clone(),
        band: said.band.clone(),
    };
    Ok(locale.checked())
}

async fn save(
    axum::Extension(latest): axum::Extension<area::Latest>,
    State(owner): App,
    axum::Extension(who): Who,
    Form(fields): Posted,
) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/setup?problem=form");
    }
    if !asks(&owner) {
        return web::redirect("/settings");
    }
    let Some(country) = Country::get(field(&fields, "country")) else {
        return web::redirect("/setup?problem=country");
    };
    let Ok(area) = area::confirm(&latest, &owner, &who, country, &fields).await else {
        return web::redirect("/setup?problem=area");
    };
    let said = typed(country, area, &fields);
    let locale = match locale(&said) {
        Ok(locale) => locale,
        Err(wrong) => return details(&owner, &who, &said, wrong).await,
    };
    let first = owner.hub.is_new_here();
    let hub = Arc::clone(&owner.hub);
    let kept = tokio::task::spawn_blocking(move || {
        hub.save_setup(
            |selection| review_mark(selection, said.area.as_ref()) == said.rev,
            said.maps,
            |saved| {
                saved.locale = Some(locale);
                saved.region = said.words;
                saved.later = false;
                saved.open_guests = said.open;
            },
        )
    });
    let shared = match kept.await {
        Ok(Ok(shared)) => shared,
        Ok(Err("changed")) => return web::redirect("/setup?problem=changed"),
        _ => return web::redirect("/setup?problem=save"),
    };
    let media = status(&owner).await.is_some_and(|s| s.modes.choice(Mode::Normal).media);
    let choice = Choice { minutes: said.minutes, media };
    let mut refused = None;
    for ask in [Ask::TuneMode { mode: Mode::Normal, choice }, Ask::Welcome { on: said.welcome }] {
        if let Answer::No { why } = owner.hub.line.ask_from_page(ask).await {
            refused = Some(why.code());
        }
    }
    let hub = Arc::clone(&owner.hub);
    let _ = tokio::task::spawn_blocking(move || hub.tick()).await;
    match (refused, shared) {
        (Some(why), _) => web::redirect(&format!("/settings?problem={why}")),
        (None, false) => web::redirect("/settings?problem=share"),
        (None, true) if field(&fields, "next") == "share" => web::redirect("/share?done=setup"),
        (None, true) => web::redirect(if first { "/?done=setup" } else { "/settings?done=setup" }),
    }
}

/// The questions can wait. The page about the hub keeps asking.
async fn later(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/setup?problem=form");
    }
    let _ = owner.hub.change_access(|saved| saved.later = true);
    web::redirect("/")
}
