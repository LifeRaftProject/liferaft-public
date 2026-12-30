//! Owner-only plans. No change to the hub location, library or published shelf.
use super::{
    App, Form, Kind, Owner, Posted, Response, SignedIn, State, Value, Who, area, context, field, genuine, map_status,
    web,
};
use liferaft_core::{keep, places::Spot};
use serde::{Deserialize, Serialize};
use std::{io, path::Path, sync::Mutex};

#[path = "plan_files.rs"]
mod files;
#[path = "kit.rs"]
pub(super) mod kit;

const PATH: &str = "/setup/plans";
const LIMIT: usize = 24;
const CHANGE: &str = "Plans changed. Open the current list and try again.";
const FAILURE: &str = "Could not confirm the private plan file. Check storage and reopen plans before trying again.";
// The owner process is the only writer. Keep the check and replacement together.
static WRITER: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    #[serde(skip_serializing_if = "String::is_empty")]
    id: String,
    #[serde(skip_serializing_if = "zero")]
    generation: u64,
    // Reserved for a server-verified jurisdiction revision. No form supplies it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    jurisdiction: Option<String>,
    name: String,
    lat: i32,
    lon: i32,
    radius: u16,
    unit: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    link: Option<files::Link>,
}

impl Plan {
    fn point(&self) -> Option<Spot> {
        Spot::new(self.lat as f64 / 10000., self.lon as f64 / 10000.)
    }

    fn valid(&self) -> bool {
        self.point().is_some()
            && self.link.as_ref().is_none_or(files::Link::valid)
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
            id: String::new(),
            generation: 0,
            jurisdiction: None,
            link: None,
            name: field(fields, "name").trim().to_string(),
            lat: (at.lat * 10000.).round() as i32,
            lon: (at.lon * 10000.).round() as i32,
            radius: field(fields, "radius").parse().ok()?,
            unit: field(fields, "unit").to_owned(),
        };
        plan.valid().then_some(plan)
    }

    fn geometry(&self) -> (i32, i32, u16, &str) {
        (self.lat, self.lon, self.radius, &self.unit)
    }

    // Changing jurisdiction alone has the same invalidation rules as moving.
    fn revise(&mut self, old: &Self, jurisdiction: Option<String>) -> Result<(), &'static str> {
        self.id = old.id.clone();
        self.generation = old.generation;
        self.jurisdiction = jurisdiction;
        if self.geometry() == old.geometry() && self.jurisdiction == old.jurisdiction {
            self.link = old.link.clone();
        } else {
            if !old.id.is_empty() {
                self.generation = self.generation.checked_add(1).ok_or(FAILURE)?;
            }
            self.link = None;
        }
        Ok(())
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
        let link = self.link.as_ref().map(|l| {
            context! {file=>&l.file, bytes=>l.bytes,digest=>&l.digest,
            present=>maps.iter().any(|m|m.0==l.file && m.1==l.bytes && area::includes(m.2,self.point().unwrap()))}
        });
        let bbox = (w < e && s >= -85. && n <= 85.).then(|| format!("{w:.7},{s:.7},{e:.7},{n:.7}"));
        context! {link,bbox,name=>&self.name,center=>self.center(),radius=>self.radius,unit=>&self.unit,
        extent=>format!("South {s:.4}° · North {n:.4}° · West {w:.4}° · East {e:.4}°"),
        wraps=>w>e, clipped=>s < -85. || n>85., matches}
    }
}

#[derive(Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    #[serde(skip_serializing_if = "zero")]
    schema: u8,
    revision: u64,
    plans: Vec<Plan>,
}

fn distinct(plans: &[Plan], item: &Plan, skip: usize) -> bool {
    plans.iter().enumerate().all(|(i, p)| i == skip || p.name.to_lowercase() != item.name.to_lowercase())
}

fn token(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

impl List {
    fn valid(&self) -> bool {
        self.schema <= 1
            && self.plans.len() <= LIMIT
            && self.plans.iter().enumerate().all(|(i, p)| {
                p.valid()
                    && distinct(&self.plans, p, i)
                    && if self.schema == 0 {
                        p.id.is_empty() && p.generation == 0 && p.jurisdiction.is_none()
                    } else {
                        token(&p.id, 32)
                            && p.generation > 0
                            && p.jurisdiction.as_ref().is_none_or(|v| token(v, 64))
                            && !self.plans[..i].iter().any(|other| other.id == p.id)
                    }
            })
    }
}

// The original decoder rejects even empty identity fields. Legacy files have
// no schema key. New installations also keep that shape throughout the bridge.
fn zero<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LegacyPlan {
    name: String,
    lat: i32,
    lon: i32,
    radius: u16,
    unit: String,
    #[serde(default)]
    link: Option<files::Link>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LegacyList {
    revision: u64,
    plans: Vec<LegacyPlan>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Stored {
    Legacy(LegacyList),
    Identified(List),
}

impl Stored {
    fn decode(self) -> io::Result<List> {
        let list = match self {
            Self::Legacy(old) => List {
                schema: 0,
                revision: old.revision,
                plans: old
                    .plans
                    .into_iter()
                    .map(|p| Plan {
                        name: p.name,
                        lat: p.lat,
                        lon: p.lon,
                        radius: p.radius,
                        unit: p.unit,
                        link: p.link,
                        id: String::new(),
                        generation: 0,
                        jurisdiction: None,
                    })
                    .collect(),
            },
            Self::Identified(list) if list.schema == 1 => list,
            _ => return Err(io::Error::other("unsupported plan schema")),
        };
        if !list.valid() {
            return Err(io::Error::other("invalid plans"));
        }
        Ok(list)
    }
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
    keep::load_current_json::<Stored>(path)?.ok_or_else(|| io::Error::other("missing plans"))?.decode()
}

fn change(
    catalog: &liferaft_core::catalog::Catalog,
    path: &Path,
    fields: &[(String, String)],
    action: &str,
) -> Result<(List, Option<Plan>, usize), &'static str> {
    let mut guard = WRITER.lock().map_err(|_| FAILURE)?;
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
        "clone" if i < len => {
            if len == LIMIT {
                return Err("You have 24 plans. Remove one before adding another.");
            }
            let mut item = list.plans[i].clone();
            item.name.clear();
            item.id.clear();
            item.generation = 0;
            item.jurisdiction = None;
            item.link = None;
            return Ok((list, Some(item), len));
        }
        "prepare" | "edit" | "remove" if i < len => {
            let plan = list.plans[i].clone();
            return Ok((list, Some(plan), i));
        }
        "link" | "recheck" if i < len => {
            let plan = &list.plans[i];
            let (file, digest) = match (&plan.link, action) {
                (Some(link), "recheck") => (link.file.as_str(), link.digest.as_str()),
                (None, "link") => (field(fields, "file"), field(fields, "digest")),
                _ => return Err(CHANGE),
            };
            drop(guard);
            let verified = files::check(catalog, plan, file, digest)?;
            guard = WRITER.lock().map_err(|_| FAILURE)?;
            if load(path).map_err(|_| FAILURE)? != list {
                return Err(CHANGE);
            }
            if action == "recheck" {
                return Ok((list, None, len));
            }
            list.plans[i].link = Some(verified);
        }
        "unlink" if i < len && list.plans[i].link.is_some() => list.plans[i].link = None,
        "delete" if i < len => {
            list.plans.remove(i);
        }
        "preview" | "adjust" | "save" => {
            let mut plan = Plan::parse(fields).ok_or(
                "Enter a name, latitude from −85 to 85, longitude from −180 to 180 and a whole radius from 1 to 250.",
            )?;
            if !distinct(&list.plans, &plan, i) {
                return Err("That plan name is already used. Choose another name.");
            }
            if i == len && len == LIMIT {
                return Err("You have 24 plans. Remove one before adding another.");
            }
            if let Some(old) = list.plans.get(i) {
                let jurisdiction = if plan.geometry() == old.geometry() { old.jurisdiction.clone() } else { None };
                plan.revise(old, jurisdiction)?;
            }
            if action != "save" {
                return Ok((list, Some(plan), i));
            }
            if i == len {
                if list.schema == 1 {
                    plan.id = liferaft_core::hex(&liferaft_core::random::<16>());
                    plan.generation = 1;
                }
                list.plans.push(plan)
            } else {
                list.plans[i] = plan
            }
        }
        _ => return Err(CHANGE),
    }
    list.revision = list.revision.checked_add(1).ok_or(FAILURE)?;
    if !list.valid() || serde_json::to_vec_pretty(&list).map_err(|_| FAILURE)?.len() > 65536 - 128 {
        return Err(FAILURE);
    }
    keep::save_json(path, &list, true).map_err(|_| FAILURE)?;
    if load(path).map_err(|_| FAILURE)? != list {
        return Err(FAILURE);
    }
    drop(guard);
    let next = list.plans.len();
    Ok((list, None, next))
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
        || fields.iter().any(|(k, _)| matches!(k.as_str(), "id" | "generation" | "jurisdiction" | "schema"))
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
        let (list, item, slot) = change(&library.catalog, &path, &fields, &action)?;
        if matches!(action.as_str(), "save" | "delete" | "unlink") {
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
        let distinct: std::collections::BTreeMap<_, _> =
            list.plans.iter().filter_map(|p| p.link.as_ref()).map(|l| (&l.digest, l.bytes)).collect();
        let total = distinct.values().sum::<u64>();
        let count = distinct.len();
        let plans: Vec<_> = list.plans.iter().map(|p| p.view(&maps)).collect();
        Ok(Some(context! {plans, legacy=>list.schema==0, total,count, rev=>list.revision,slot,seed,
        checked=>matches!(action.as_str(),"link"|"recheck"),
        action=>if matches!(action.as_str(),"link"|"recheck"){"list"}else{action.as_str()},
        item=>item.map(|p|p.view(&maps))}))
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
            context! {can_lookup=>super::asks(owner),free,..more}
        }
        Err(problem) => context! {problem},
    };
    owner.page(Some(who), "settings", "owner/plans.html", None, more)
}

#[cfg(test)]
mod identity_tests {
    use super::*;

    #[test]
    fn plan_bridge_old_decoder_and_mixed_records() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("area-plans.json");
        let mut list = load(&path).unwrap();
        assert_eq!(list.schema, 0);
        let raw = serde_json::json!({"revision":1,"plans":[
            {"name":"Fixture","lat":1,"lon":2,"unit":"mi","radius":10}
        ]});
        list.revision = 1;
        list.plans.push(
            Plan::parse(&[
                ("name".into(), "Fixture".into()),
                ("center".into(), "0.0001,0.0002".into()),
                ("unit".into(), "mi".into()),
                ("radius".into(), "10".into()),
            ])
            .unwrap(),
        );
        keep::save_json(&path, &list, true).unwrap();
        let old: LegacyList = keep::load_current_json(&path).unwrap().unwrap();
        assert_eq!(old.revision, 1);
        assert_eq!(old.plans[0].name, "Fixture");
        assert_eq!(serde_json::to_value(&list).unwrap(), raw);
        for schema in [0, 1, 2] {
            let mut bad = raw.clone();
            bad["schema"] = schema.into();
            keep::save_json(&path, &bad, true).unwrap();
            assert!(load(&path).is_err());
        }
        for (field, value) in
            [("id", serde_json::json!("")), ("generation", 0.into()), ("jurisdiction", serde_json::Value::Null)]
        {
            let mut bad = raw.clone();
            bad["plans"][0][field] = value;
            keep::save_json(&path, &bad, true).unwrap();
            assert!(load(&path).is_err());
        }
    }

    #[test]
    fn plan_identity_scope_changes_and_invalid_records() {
        let mut old = Plan {
            id: "a".repeat(32),
            generation: 4,
            jurisdiction: Some("a".repeat(64)),
            name: "NYC fixture".into(),
            lat: 0,
            lon: 0,
            radius: 1,
            unit: "mi".into(),
            link: Some(files::Link { file: "fiction.pmtiles".into(), bytes: 1, digest: "a".repeat(64) }),
        };
        let mut item = old.clone();
        item.name = "Arlington fixture".into();
        item.revise(&old, old.jurisdiction.clone()).unwrap();
        assert_eq!(item.link, old.link);
        assert_eq!(item.generation, 4);
        item.revise(&old, Some("b".repeat(64))).unwrap();
        assert_eq!(item.id, old.id);
        assert_eq!(item.generation, 5);
        assert!(item.link.is_none());
        old.generation = u64::MAX;
        assert!(item.revise(&old, None).is_err());
        let mut list = List { schema: 1, revision: 8, plans: vec![old, item] };
        assert!(!list.valid());
        list.plans[1].id = "b".repeat(32);
        assert!(list.valid());
        list.plans[1].generation = 0;
        assert!(!list.valid());
        list.schema = 0;
        assert!(!list.valid());
    }
}
