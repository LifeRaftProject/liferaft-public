//! What the owner keeps at home. It is on the dashboard only, and in the
//! backup. Guests and the problem report never get it.

use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::web;
use axum::Router;
use axum::extract::{DefaultBodyLimit, Form, Query, State};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::{get, post};
use jiff::civil::Date;
use liferaft_core::access::SignedIn;
use liferaft_core::lang::Lang;
use liferaft_core::supplies::{Draft, Item, Kind, Lasts, Problem, Supplies, amount};
use minijinja::{Value, context};
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/hub/modules/supplies", post(select_source).layer(DefaultBodyLimit::max(1024)))
        .route("/supplies", get(page).post(add))
        .route("/supplies/people", post(people))
        .route("/supplies/looked", post(looked))
        .route("/supplies/change", post(change))
        .route("/supplies/count", post(count))
        .route("/supplies/remove", post(remove))
}

fn revision(fields: &[(String, String)]) -> Option<u64> {
    let mut values = fields.iter().filter(|(name, _)| name == "inventory_revision");
    let raw = values.next()?.1.as_str();
    raw.parse::<u64>().ok().filter(|n| n.to_string() == raw && values.next().is_none())
}

async fn select_source(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    use crate::hub::supply_module::{Failure, Source};
    if !genuine(&who, &fields) {
        return web::html(StatusCode::FORBIDDEN, "Reopen Hub and try again.".into());
    }
    let source = match field(&fields, "source") {
        "manual" => Source::Manual,
        "external" => Source::External,
        "disabled" => Source::Disabled,
        _ => return web::redirect("/hub?problem=form"),
    };
    let Some(rev) = revision(&fields).filter(|_| fields.len() == 3) else {
        return web::redirect("/hub?problem=form");
    };
    match owner.hub.inventory.change(rev, source) {
        Ok(()) => web::redirect("/hub#inventory"),
        Err(Failure::Stale) => web::html(StatusCode::CONFLICT, "Reopen Hub to review the current inventory source.".into()),
        Err(Failure::Storage) => web::html(
            StatusCode::SERVICE_UNAVAILABLE,
            "Inventory closed. The choice could not be confirmed. Check storage and verify after restart.".into(),
        ),
    }
}

fn today() -> Date {
    web::local(jiff::Timestamp::now()).date()
}

fn say(problem: Problem) -> &'static str {
    match problem {
        Problem::Name => "Write down what it is.",
        Problem::Amount => "Write how many as a number, such as 12 or 2.5.",
        Problem::Until => "That isn't a date. Pick one, or leave it empty.",
        Problem::Full => "The list is full. Take something off first.",
        Problem::Gone => "That isn't on the list any more.",
    }
}

/// How long one kind lasts, and how much that is.
pub(super) fn lasts(lasts: Option<Lasts>) -> Option<Value> {
    lasts.map(|l| context! { days => l.days, total => amount(l.total), uncounted => l.uncounted })
}

fn draft(fields: &[(String, String)]) -> Draft {
    let get = |name| field(fields, name).to_string();
    Draft {
        name: get("name"),
        kind: get("kind"),
        amount: get("amount"),
        unit: get("unit"),
        place: get("place"),
        until: get("until"),
    }
}

impl Owner {
    /// A word for the first page, when something wants a look. Without the
    /// right date there is nothing to say.
    pub(super) fn supplies_to_look_at(&self) -> Option<Value> {
        if !self.hub.lock().clock.checked() {
            return None;
        }
        let revision = self.hub.inventory.manual()?;
        let list = self.hub.inventory.during(revision, || self.hub.supplies())?;
        let today = today();
        let dates = list.dates(today);
        let (past, soon, look) = (dates.past.len(), dates.soon.len(), list.wants_a_look(today));
        (past + soon > 0 || look).then(|| context! { past, soon, look })
    }

    fn supplies_page(
        &self,
        who: &SignedIn,
        q: Option<&Fields>,
        f: Option<Draft>,
        problem: Option<Problem>,
    ) -> Response {
        let Some(rev) = self.hub.inventory.manual() else { return web::redirect("/hub#inventory") };
        let Some(list) = self.hub.inventory.during(rev, || self.hub.supplies()) else {
            return web::redirect("/hub#inventory");
        };
        let today = today();
        let site = self.hub.site();
        let content = &site.content.supplies;
        let checked = self.hub.lock().clock.checked();
        let dates = list.dates(today);
        let item = |i: &Item| {
            context! {
                id => i.id,
                name => &i.name,
                kind => i.kind.code(),
                amount => amount(i.amount),
                unit => &i.unit,
                place => &i.place,
                until => i.until.map(|d| web::day(d, Lang::En)),
                day => i.until.map(|d| d.to_string()),
                past => dates.past.iter().any(|p| p.id == i.id),
                soon => dates.soon.iter().any(|p| p.id == i.id),
            }
        };
        let groups: Vec<Value> = Kind::ALL
            .into_iter()
            .map(|kind| (kind, list.of(kind)))
            .filter(|(_, items)| !items.is_empty())
            .map(|(kind, items)| context! { name => kind.name(), items => items.into_iter().map(item).collect::<Vec<_>>() })
            .collect();
        let kinds: Vec<Value> = Kind::ALL.iter().map(|k| context! { code => k.code(), name => k.name() }).collect();
        // One of the things that people should have, picked from the list below.
        let picked = q.and_then(|q| content.list.get(q.get("add")?.parse::<usize>().ok()?));
        let f = f.or_else(|| {
            picked.map(|a| Draft {
                name: a.name.clone(),
                kind: a.kind.code().into(),
                unit: a.unit.clone(),
                ..Draft::default()
            })
        });
        // A page of a document, if the source is one that is on the hub.
        let guide = content.source.document.as_ref().map(|id| format!("{id}-en"));
        let guide = guide.filter(|key| self.hub.library().catalog.get(key).is_some());
        let page = content.source.en.first().copied().unwrap_or(1);
        let more = context! {
            people => list.people,
            advice => context! {
                title => &content.title,
                water => &content.water,
                days => &content.days,
                home => &content.home,
                dates => &content.dates,
            },
            water => lasts(list.water(site.content.locale.units)),
            food => lasts(list.food()),
            groups,
            past => dates.past.len(),
            soon => dates.soon.len(),
            kinds,
            places => list.places().into_iter().map(String::from).collect::<Vec<_>>(),
            missing => list.missing(&content.list).into_iter().map(|(n, a)| context! { n, name => &a.name }).collect::<Vec<_>>(),
            looked => list.looked.map(|d| web::day(d, Lang::En)),
            look => list.wants_a_look(today),
            checked,
            today => web::day(today, Lang::En),
            guide => guide.map(|key| format!("/file/{key}#page={page}")),
            typed => f.is_some(),
            f => f.map(|f| context! { name => f.name, kind => f.kind, amount => f.amount, unit => f.unit, place => f.place, until => f.until }),
            stopped => problem.map(say),
        };
        let page = self.page(Some(who), "supplies", "owner/supplies.html", q, more);
        if self.hub.inventory.manual() == Some(rev) { page } else { web::redirect("/hub#inventory") }
    }
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    owner.supplies_page(&who, Some(&q), None, None)
}

/// Saves a change, and shows the list again, at the thing that was changed. What
/// somebody typed stays there if it can't be saved.
fn save(
    owner: &Owner,
    who: &SignedIn,
    fields: &[(String, String)],
    typed: Option<Draft>,
    at: Option<u32>,
    change: impl FnOnce(&mut Supplies) -> Result<(), Problem>,
) -> Response {
    let Some(rev) = revision(fields) else { return web::redirect(OLD_PAGE) };
    let Some(result) = owner.hub.inventory.during(rev, || owner.hub.change_supplies(change)) else {
        return web::html(StatusCode::CONFLICT, "Inventory is unavailable or changed. Review Hub → Modules.".into());
    };
    match result {
        Ok(Ok(())) => {
            let at = at.map(|id| format!("#i{id}")).unwrap_or_default();
            web::redirect(&format!("/supplies?done=saved{at}"))
        }
        Ok(Err(problem)) => owner.supplies_page(who, None, typed, Some(problem)),
        Err(e) => {
            eprintln!("could not save the supplies: {e}");
            web::redirect("/supplies?problem=save")
        }
    }
}

const OLD_PAGE: &str = "/supplies?problem=form";

async fn add(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect(OLD_PAGE);
    }
    let draft = draft(&fields);
    save(&owner, &who, &fields, Some(draft.clone()), None, |s| s.add(&draft))
}

fn id(fields: &[(String, String)]) -> u32 {
    field(fields, "id").parse().unwrap_or(u32::MAX)
}

async fn change(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect(OLD_PAGE);
    }
    let id = id(&fields);
    save(&owner, &who, &fields, None, Some(id), |s| s.change(id, &draft(&fields)))
}

async fn count(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect(OLD_PAGE);
    }
    let (id, by) = (id(&fields), if field(&fields, "by") == "-1" { -1.0 } else { 1.0 });
    save(&owner, &who, &fields, None, Some(id), |s| s.count(id, by))
}

async fn remove(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect(OLD_PAGE);
    }
    save(&owner, &who, &fields, None, None, |s| s.remove(id(&fields)))
}

async fn people(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect(OLD_PAGE);
    }
    save(&owner, &who, &fields, None, None, |s| {
        s.people = field(&fields, "people").trim().parse().unwrap_or(0).min(999);
        Ok(())
    })
}

async fn looked(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect(OLD_PAGE);
    }
    save(&owner, &who, &fields, None, None, |s| {
        s.looked = Some(today());
        Ok(())
    })
}
