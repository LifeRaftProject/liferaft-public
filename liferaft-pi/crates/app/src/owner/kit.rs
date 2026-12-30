//! Read-only checklist. Only the projection crosses the template boundary.
use super::{App, Form, Kind, Owner, Posted, Response, State, Who, area, context, files, genuine, load, web};
use liferaft_core::own::HEADROOM;
use serde::Serialize;
use std::{collections::BTreeMap, sync::Arc};

#[derive(Serialize)]
struct Snapshot {
    version: u8,
    #[serde(rename = "mapsIncluded")]
    maps_included: bool,
    storage: Storage,
    areas: Vec<Area>,
    resources: Vec<Resource>,
}

#[derive(Serialize)]
struct Storage {
    capacity: Option<u64>,
    free: Option<u64>,
    reserve: u64,
    other: Option<u64>,
}

impl Storage {
    fn from_report(report: Option<(u64, u64)>) -> Self {
        let (free, capacity) = report.filter(|(free, total)| *total > 0 && free <= total && *total < 1 << 53).unzip();
        Self { capacity, free, reserve: HEADROOM, other: None }
    }
}

#[derive(Serialize)]
struct Area {
    name: String,
    radius: u16,
    unit: String,
    resource: Option<String>,
}

#[derive(Serialize)]
struct Resource {
    id: String,
    title: String,
    provider: &'static str,
    goal: &'static str,
    // Existing logical file length is never an incremental storage charge.
    installed: u64,
    guest: &'static str,
    #[serde(rename = "indexNote")]
    index_note: Option<&'static str>,
    local: u64,
    network: u64,
    work: Option<u64>,
    retention: Option<u64>,
}

fn label(s: &str, limit: usize) -> bool {
    !s.trim().is_empty()
        && s.chars().count() <= limit
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}'))
}

const CHANGED: &str =
    "Check the linked files in Private map plans. A file or its saved details could not be confirmed.";
const UNAVAILABLE: &str = "Saved plans could not be read. Check storage and review Private map plans.";

fn project(owner: &Owner, maps: bool) -> Result<Snapshot, &'static str> {
    let (library, _, selected, pending) = owner.hub.share_snapshot();
    let guest = |key: &str| {
        if pending.contains(key) {
            "review"
        } else if selected.contains(key) {
            "selected"
        } else {
            "outside"
        }
    };
    let catalog = &library.catalog;
    let path = owner.hub.places.state.join("area-plans.json");
    let mut resources = Vec::new();
    let mut areas = Vec::new();
    if maps {
        let list = load(&path).map_err(|_| UNAVAILABLE)?;
        let mut checked = BTreeMap::new();
        let mut remaining = files::MAX;
        for plan in &list.plans {
            if !label(&plan.name, 80) {
                return Err(UNAVAILABLE);
            }
            let mut resource = None;
            if let Some(link) = &plan.link {
                if !checked.contains_key(&link.file) {
                    remaining = remaining.checked_sub(link.bytes).ok_or(
                        "Linked files exceed the 512 MiB check limit. Review them individually in Private map plans.",
                    )?;
                    let mut matches = catalog.iter().filter(|i| i.kind == Kind::Map && i.file == link.file);
                    let item = matches.next().ok_or(CHANGED)?;
                    if item.bytes != link.bytes || matches.next().is_some() {
                        return Err(CHANGED);
                    }
                    let index = owner.hub.places.text.join(format!("{}.txt", item.key));
                    let (reported, note) = super::map_status(&item.path, &index);
                    let (actual, bounds) = files::checked(catalog, &link.file, &link.digest)?;
                    if reported != Some(bounds) {
                        return Err(CHANGED);
                    }
                    let id = format!("map_{}", resources.len());
                    resources.push(Resource {
                        id: id.clone(),
                        title: format!("Local map {}", resources.len() + 1),
                        provider: "pmtiles",
                        goal: "maps",
                        installed: actual.bytes,
                        guest: guest(&item.key),
                        index_note: Some(note),
                        local: 0,
                        network: 0,
                        work: None,
                        retention: None,
                    });
                    checked.insert(link.file.clone(), (actual, bounds, id));
                }
                let (actual, bounds, id) = checked.get(&link.file).ok_or(CHANGED)?;
                if actual != link || !area::includes(*bounds, plan.point().ok_or(CHANGED)?) {
                    return Err(CHANGED);
                }
                resource = Some(id.clone());
            }
            areas.push(Area { name: plan.name.clone(), radius: plan.radius, unit: plan.unit.clone(), resource });
        }
        if load(&path).map_err(|_| UNAVAILABLE)? != list {
            return Err("Plans changed. Start again.");
        }
    }
    // Only local editions. File presence and length do not establish offline readability.
    for item in catalog.iter() {
        if resources.len() >= 96 {
            break;
        }
        let (provider, goal) = match item.kind {
            Kind::Archive => ("kiwix", "learn"),
            Kind::Book | Kind::Document
                if ["pdf", "epub"].contains(&item.extension().to_ascii_lowercase().as_str()) =>
            {
                ("local", "files")
            }
            _ => continue,
        };
        let title = &item.title.en;
        if label(title, 120)
            && (1..(1 << 53)).contains(&item.bytes)
            && item.path.symlink_metadata().is_ok_and(|m| m.is_file() && m.len() == item.bytes)
        {
            resources.push(Resource {
                id: format!("edition_{}", resources.len()),
                title: title.clone(),
                provider,
                goal,
                installed: item.bytes,
                guest: guest(&item.key),
                index_note: None,
                local: 0,
                network: 0,
                work: None,
                retention: None,
            });
        }
    }
    Ok(Snapshot { version: 2, maps_included: maps, storage: Storage::from_report(None), areas, resources })
}

fn intro(owner: &Owner, who: &super::SignedIn, problem: Option<&str>) -> Response {
    owner.page(Some(who), "library", "owner/kit-start.html", None, context! {problem})
}

pub(in super::super) async fn start(State(owner): App, axum::Extension(who): Who) -> Response {
    intro(&owner, &who, None)
}

pub(in super::super) async fn review(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) || fields.len() != 2 || !matches!(super::field(&fields, "include"), "all" | "books") {
        return web::redirect("/library/kit");
    }
    let maps = super::field(&fields, "include") == "all";
    let worker = Arc::clone(&owner);
    match tokio::task::spawn_blocking(move || project(&worker, maps)).await.unwrap_or(Err(UNAVAILABLE)) {
        Err(problem) => intro(&owner, &who, Some(problem)),
        Ok(mut kit) => {
            kit.storage = Storage::from_report(super::super::status(&owner).await.and_then(|s| s.health.storage));
            owner.page(Some(&who), "library", "owner/kit.html", None, context! {kit => minijinja::value::Serde(kit)})
        }
    }
}
