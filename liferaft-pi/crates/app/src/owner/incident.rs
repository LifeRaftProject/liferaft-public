//! The Incident Desk: what the household does, needs and knows while something
//! is wrong. Its notebook is opened in the owner's browser, by
//! `web/static/incident.js`. The hub only stores the sealed file, and adds what
//! it knows itself: its own condition, the supplies, and when the sun shines.

use super::checklists;
use super::messages::now;
use super::supplies::lasts;
use super::{App, Owner, Who, condition};
use crate::hub::NOTEBOOK;
use crate::map;
use crate::web;
use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::get;
use liferaft_core::access::same_secret;
use liferaft_core::control::{Answer, Ask};
use liferaft_core::keep::{self, Found};
use liferaft_core::notebook::{self, LARGEST};
use liferaft_core::places::Spot;
use liferaft_core::radios::{Answer as RadioAnswer, Ask as RadioAsk, Group};
use liferaft_core::roll::Member;
use liferaft_core::tools;
use liferaft_core::vault::{Refused, version};
use minijinja::context;
use minijinja::value::Serde;
use serde_json::{Value, json};
use std::io;
use std::sync::Arc;
use std::time::Duration;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/incident", get(page))
        .route("/incident/group", get(group_roll))
        .route("/incident/notebook", get(read).post(save).layer(DefaultBodyLimit::max(LARGEST)))
}

/// How the people in the group are, for the notebook on somebody's phone. It has
/// no word of what they wrote, and not which radio they have. Ages and no
/// times, because the clocks of the hub and the phone may differ.
fn answers(group: &Group, now: i64) -> Value {
    let one = |m: &Member| {
        let since = m.since.filter(|_| m.is.is_some());
        json!({
            "name": m.name,
            "stands": m.stands(),
            "marked": m.marked,
            "age": since.map(|at| (now - at).max(0)),
        })
    };
    json!({ "on": group.tally.on, "people": group.people.iter().map(|p| one(&p.member)).collect::<Vec<_>>() })
}

impl Owner {
    fn notebook(&self) -> io::Result<Found<Vec<u8>>> {
        keep::load(&self.hub.places.state.join(NOTEBOOK))
    }
}

/// Sunrise and sunset today, in minutes after midnight on the clock here.
fn sun(at: Spot) -> Option<(i32, i32)> {
    let today = web::local(jiff::Timestamp::now()).date();
    let (rise, set) = tools::sun(today, at.lat, at.lon)?;
    let midnight = jiff::tz::TimeZone::UTC.to_timestamp(today.at(0, 0, 0, 0)).ok()?;
    let here = |minutes: f64| {
        let at = web::local(midnight + jiff::SignedDuration::from_secs((minutes * 60.0) as i64)).time();
        i32::from(at.hour()) * 60 + i32::from(at.minute())
    };
    Some((here(rise), here(set)))
}

fn closed() -> Response {
    say(StatusCode::FORBIDDEN, "", vec![])
}

// Capture permission before extracting a potentially large request body.
struct Enabled(u64);

impl axum::extract::FromRequestParts<Arc<Owner>> for Enabled {
    type Rejection = Response;

    async fn from_request_parts(_: &mut axum::http::request::Parts, owner: &Arc<Owner>) -> Result<Self, Response> {
        owner.hub.incident.active().map(Self).ok_or_else(closed)
    }
}

async fn page(State(owner): App, axum::Extension(who): Who) -> Response {
    let Some(revision) = owner.hub.incident.active() else { return web::redirect("/hub#modules") };
    // This page comes also when the part for radios is slow.
    let radios = tokio::time::timeout(Duration::from_secs(2), owner.radios());
    let (answer, radios) = tokio::join!(owner.hub.line.ask_from_page(Ask::Status), radios);
    let status = if let Answer::Status(status) = answer { Some(status) } else { None };
    let radios = radios.ok().flatten();
    let unread = radios.as_ref().map_or(0, |view| view.unread);
    let Some(found) = owner.hub.incident.during(revision, || owner.notebook()) else {
        return web::redirect("/hub#modules");
    };
    let trouble = match found {
        Ok(Found::Newest(_) | Found::Nothing) => "",
        Ok(Found::Older(_)) => "older",
        Ok(Found::Damaged) => "damaged",
        Err(_) => "unreadable",
    };
    let site = owner.hub.site();
    let inventory = owner.hub.inventory.manual();
    let list = inventory.and_then(|rev| owner.hub.inventory.during(rev, || owner.hub.supplies()));
    let at = map::known(&site, owner.hub.lock().saved.start.as_ref());
    let more = context! {
        condition => status.as_ref().map(|s| Serde(condition(s))),
        clock_checked => status.as_ref().is_some_and(|s| s.clock.checked()),
        people => list.as_ref().map(|l| l.people),
        water => list.as_ref().and_then(|l| lasts(l.water(site.content.locale.units))),
        food => list.as_ref().and_then(|l| lasts(l.food())),
        sun => at.and_then(sun),
        guest_link => &owner.guest_link,
        lists => checklists::for_the_desk(&owner, &site.content),
        unread,
        circle => radios.map(|view| Serde(view.group)),
        trouble,
    };
    let response = owner.page(Some(&who), "incident", "owner/incident.html", None, more);
    if owner.hub.incident.active() == Some(revision) && owner.hub.inventory.manual() == inventory {
        response
    } else {
        web::redirect("/hub#modules")
    }
}

/// The phone puts these beside the people in its notebook. Nothing comes back:
/// the hub never learns who is in there.
async fn group_roll(State(owner): App, Enabled(revision): Enabled) -> Response {
    let result = tokio::time::timeout(Duration::from_secs(5), owner.radios.ask_from_page(RadioAsk::Group)).await;
    if owner.hub.incident.active() != Some(revision) {
        return closed();
    }
    match result {
        Ok(RadioAnswer::Group(group)) => web::json(StatusCode::OK, &answers(&group, now().as_second())),
        _ => web::json(StatusCode::SERVICE_UNAVAILABLE, &json!({})),
    }
}

fn say(status: StatusCode, version: &str, body: Vec<u8>) -> Response {
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = status;
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
    if let Ok(version) = HeaderValue::from_str(version) {
        r.headers_mut().insert("x-version", version);
    }
    r
}

fn text<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
}

/// Hands out the sealed notebook. An open page asks again and again whether
/// another phone has changed it, and says which copy it has.
async fn read(State(owner): App, Enabled(revision): Enabled, headers: HeaderMap) -> Response {
    owner.hub.incident.during(revision, || read_open(&owner, headers)).unwrap_or_else(closed)
}

fn read_open(owner: &Owner, headers: HeaderMap) -> Response {
    match owner.notebook().map(Found::into_option) {
        Ok(Some(bytes)) => {
            let now = version(&bytes);
            if text(&headers, "x-have") == now {
                return say(StatusCode::NO_CONTENT, &now, vec![]);
            }
            say(StatusCode::OK, &now, bytes)
        }
        Ok(None) => say(StatusCode::NOT_FOUND, "", vec![]),
        Err(_) => say(StatusCode::SERVICE_UNAVAILABLE, "", vec![]),
    }
}

/// Takes a new sealed notebook, if it was made from the one that is here.
async fn save(
    State(owner): App,
    axum::Extension(who): Who,
    Enabled(revision): Enabled,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !same_secret(text(&headers, "x-key"), &who.form_key) {
        return say(StatusCode::FORBIDDEN, "", vec![]);
    }
    // One save at a time, so that two of them can't both be the first.
    let _one = owner.hub.lock();
    owner.hub.incident.during(revision, || save_open(&owner, headers, body)).unwrap_or_else(closed)
}

fn save_open(owner: &Owner, headers: HeaderMap, body: Bytes) -> Response {
    let based_on = Some(text(&headers, "x-based-on")).filter(|v| !v.is_empty());
    // Nothing takes the place of a notebook that the card may read again later.
    let Ok(found) = owner.notebook() else { return say(StatusCode::SERVICE_UNAVAILABLE, "", vec![]) };
    let status = match notebook::may_replace(found.into_option().as_deref(), based_on, &body) {
        Ok(()) => match keep::save(&owner.hub.places.state.join(NOTEBOOK), &body, true) {
            Ok(()) => return say(StatusCode::OK, &version(&body), vec![]),
            Err(e) => {
                eprintln!("could not save the notebook: {e}");
                StatusCode::INSUFFICIENT_STORAGE
            }
        },
        Err(Refused::Changed) => StatusCode::CONFLICT,
        Err(Refused::TooLarge) => StatusCode::PAYLOAD_TOO_LARGE,
        Err(Refused::NotAVault) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
    };
    say(status, "", vec![])
}
