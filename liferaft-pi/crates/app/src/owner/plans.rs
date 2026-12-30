//! Owner-only plans. No change to the hub location, library or published shelf.
use super::{
    App, Form, Kind, Owner, Posted, Response, SignedIn, State, Value, Who, area, context, field, genuine, map_status,
    web,
};
use liferaft_core::{keep, places::Spot};
use serde::{Deserialize, Serialize};
use std::{io, path::Path, sync::Mutex};

const PATH: &str = "/setup/plans";
const LIMIT: usize = 24;
const CHANGE: &str = "Plans changed. Open the current list and try again.";
const FAILURE: &str = "Could not confirm the private plan file. Check storage and reopen plans before trying again.";
// The owner process is the only writer. Keep the check and replacement together.
static WRITER: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    name: String,
    lat: i32,
    lon: i32,
    radius: u16,
    unit: String,
}

impl Plan {
    fn point(&self) -> Option<Spot> {
        Spot::new(self.lat as f64 / 10000., self.lon as f64 / 10000.)
    }

    fn valid(&self) -> bool {
        self.point().is_some()
            && !self.name.is_empty()
            && self.name.trim() == self.name
            && self.name.chars().count() <= 80
            && !self.name.chars().any(char::is_control)
            && matches!(self.unit.as_str(), "mi" | "km")
            && (1..=250).contains(&self.radius)
    }

    fn parse(fields: &[(String, String)]) -> Option<Self> {
        let at = Spot::read(field(fields, "center"))?;
        let plan = Self {
            name: field(fields, "name").trim().to_string(),
            lat: (at.lat * 10000.).round() as i32,
            lon: (at.lon * 10000.).round() as i32,
            radius: field(fields, "radius").parse().ok()?,
            unit: field(fields, "unit").to_owned(),
        };
        plan.valid().then_some(plan)
    }

    fn center(&self) -> String {
        format!("{:.4}, {:.4}", self.lat as f64 / 10000., self.lon as f64 / 10000.)
    }

    // Spherical envelope of a circle. The latitude and radius caps exclude the poles.
    fn bounds(&self) -> [f64; 4] {
        let p = self.point().unwrap();
        let km = self.radius as f64 * if self.unit == "mi" { 1.609344 } else { 1. };
        let delta = km / 6371.;
        let x = (delta.sin() / p.lat.to_radians().cos()).asin().to_degrees();
        let wrap = |v: f64| (v + 180.).rem_euclid(360.) - 180.;
        [wrap(p.lon - x), p.lat - delta.to_degrees(), wrap(p.lon + x), p.lat + delta.to_degrees()]
    }

    fn view(&self, maps: &[(String, u64, [f64; 4], &str)]) -> Value {
        let [w, s, e, n] = self.bounds();
        let matches: Vec<_> = maps
            .iter()
            .filter(|m| area::includes(m.2, self.point().unwrap()))
            .map(|(file, size, _, note)| context! {file, size=>web::size(*size), note=>*note})
            .collect();
        context! {name=>&self.name,center=>self.center(),radius=>self.radius,unit=>&self.unit,
        extent=>format!("South {s:.4}° · North {n:.4}° · West {w:.4}° · East {e:.4}°"),
        wraps=>w>e, clipped=>s < -85. || n>85., matches}
    }
}

#[derive(Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    revision: u64,
    plans: Vec<Plan>,
}

fn distinct(plans: &[Plan], item: &Plan, skip: usize) -> bool {
    plans.iter().enumerate().all(|(i, p)| i == skip || p.name.to_lowercase() != item.name.to_lowercase())
}

fn load(path: &Path) -> io::Result<List> {
    match path.symlink_metadata() {
        Ok(meta) if !meta.is_file() || meta.len() > 65536 => return Err(io::Error::other("invalid plan file")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            for suffix in ["before", "keep", "new"] {
                if path
                    .with_file_name(format!(".area-plans.json.{suffix}"))
                    .symlink_metadata()
                    .is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
                {
                    continue;
                }
                return Err(io::Error::other("incomplete plan storage"));
            }
            return Ok(List::default());
        }
        Err(e) => return Err(e),
        _ => (),
    }
    let list: List = keep::load_current_json(path)?.ok_or_else(|| io::Error::other("missing plans"))?;
    if list.plans.len() > LIMIT || !list.plans.iter().enumerate().all(|(i, p)| p.valid() && distinct(&list.plans, p, i))
    {
        return Err(io::Error::other("invalid plans"));
    }
    Ok(list)
}

fn change(path: &Path, fields: &[(String, String)], action: &str) -> Result<(List, Option<Plan>, usize), &'static str> {
    let _guard = WRITER.lock().map_err(|_| FAILURE)?;
    let mut list = load(path).map_err(|_| FAILURE)?;
    let len = list.plans.len();
    if matches!(action, "list" | "center") {
        return Ok((list, None, len));
    }
    if field(fields, "rev").parse().ok() != Some(list.revision) {
        return Err(CHANGE);
    }
    let i = field(fields, "slot").parse::<usize>().map_err(|_| CHANGE)?;
    if i > len {
        return Err(CHANGE);
    }
    match action {
        "edit" | "remove" if i < len => {
            let plan = list.plans[i].clone();
            return Ok((list, Some(plan), i));
        }
        "delete" if i < len => {
            list.plans.remove(i);
        }
        "preview" | "adjust" | "save" => {
            let plan = Plan::parse(fields).ok_or(
                "Enter a name, latitude from −85 to 85, longitude from −180 to 180 and a whole radius from 1 to 250.",
            )?;
            if !distinct(&list.plans, &plan, i) {
                return Err("That plan name is already used. Choose another name.");
            }
            if i == len && len == LIMIT {
                return Err("You have 24 plans. Remove one before adding another.");
            }
            if action != "save" {
                return Ok((list, Some(plan), i));
            }
            if i == len { list.plans.push(plan) } else { list.plans[i] = plan }
        }
        _ => return Err(CHANGE),
    }
    list.revision = list.revision.checked_add(1).ok_or(FAILURE)?;
    keep::save_json(path, &list, true).map_err(|_| FAILURE)?;
    if load(path).map_err(|_| FAILURE)? != list {
        return Err(FAILURE);
    }
    Ok((list, None, i))
}

pub(super) async fn index(State(owner): App, axum::Extension(who): Who) -> Response {
    show(&owner, &who, vec![], "list".into(), None).await
}

pub(super) async fn update(
    axum::Extension(latest): axum::Extension<area::Latest>,
    State(owner): App,
    axum::Extension(who): Who,
    Form(fields): Posted,
) -> Response {
    if !genuine(&who, &fields)
        || fields.len() > 10
        || fields.iter().enumerate().any(|(i, (k, v))| v.len() > 400 || fields[..i].iter().any(|(other, _)| other == k))
    {
        return web::redirect("/setup?problem=form");
    }
    let action = field(&fields, "action").to_owned();
    let mut seed = None;
    if action == "center" {
        let point = if let Some(country) = super::Country::get(field(&fields, "country")) {
            area::confirm(&latest, &owner, &who, country, &fields).await.ok().flatten().map(|c| c.point)
        } else {
            Spot::read(field(&fields, "center"))
        };
        let Some(p) = point else { return web::redirect("/setup?problem=area") };
        seed = Some(format!("{:.4}, {:.4}", p.lat, p.lon));
    }
    show(&owner, &who, fields, action, seed).await
}

async fn show(
    owner: &Owner,
    who: &SignedIn,
    fields: Vec<(String, String)>,
    action: String,
    seed: Option<String>,
) -> Response {
    let path = owner.hub.places.state.join("area-plans.json");
    let library = owner.hub.library();
    let text = owner.hub.places.text.clone();
    let result = tokio::task::spawn_blocking(move || {
        let (list, item, slot) = change(&path, &fields, &action)?;
        if matches!(action.as_str(), "save" | "delete") {
            return Ok(None);
        }
        let maps: Vec<_> = library
            .catalog
            .iter()
            .filter(|i| i.kind == Kind::Map)
            .filter_map(|i| {
                let (bounds, note) = map_status(&i.path, &text.join(format!("{}.txt", i.key)));
                Some((i.file.clone(), i.path.metadata().ok()?.len(), bounds?, note))
            })
            .collect();
        let plans: Vec<_> = list.plans.iter().map(|p| p.view(&maps)).collect();
        Ok(Some(context! {plans, rev=>list.revision,slot,seed,action,item=>item.map(|p|p.view(&maps))}))
    })
    .await
    .unwrap_or(Err(FAILURE));
    let more = match result {
        Ok(None) => return web::redirect(PATH),
        Ok(Some(more)) => {
            let free = super::status(owner)
                .await
                .and_then(|s| s.health.storage)
                .filter(|(free, total)| *total > 0 && free <= total)
                .map(|(free, _)| web::size(free));
            context! {free,..more}
        }
        Err(problem) => context! {problem},
    };
    owner.page(Some(who), "settings", "owner/plans.html", None, more)
}
