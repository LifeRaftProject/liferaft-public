//! What the hub is for right now: the six modes, what each of them changes,
//! and the steps that fit it.

use super::{App, Fields, Owner, Posted, Who, after, field, genuine};
use crate::web;
use axum::Router;
use axum::extract::{Form, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use jiff::Timestamp;
use liferaft_core::control::{Answer, Ask, Status};
use liferaft_core::health::Level;
use liferaft_core::lang::Lang;
use liferaft_core::mode::{Choice, Mode, Modes};
use liferaft_core::net::MINUTES;
use liferaft_core::radios::View;
use minijinja::{Value, context};
use std::sync::Arc;
use std::time::Duration;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/mode", get(page).post(change))
        .route("/mode/choice", post(tune))
        .route("/mode/connectivity", post(connectivity))
        .route("/mode/briefing", post(briefing))
        .route("/mode/news", post(news))
}

fn shown(mode: Mode, modes: &Modes) -> Value {
    let choice = modes.choice(mode);
    context! {
        code => mode.code(),
        name => mode.name(),
        when => mode.when(),
        does => mode.does(choice),
        minutes => choice.minutes,
        media => choice.media,
        saves => mode.saves(),
        on => mode == modes.now,
    }
}

/// Where to go on: a picture, a page, its name and what it is good for.
type Way = (&'static str, &'static str, &'static str, &'static str);

/// What fits a mode. In [`Mode::Recovery`] it is a list of what is still
/// different, and in [`Mode::Normal`] there is nothing to do.
fn ways(mode: Mode) -> &'static [Way] {
    match mode {
        Mode::Normal | Mode::Recovery => &[],
        Mode::Outage => &[
            ("check", "/checklists/power-outage", "Checklist: power outage", "What to do first, and what can wait"),
            (
                "check",
                "/checklists/internet-outage",
                "Checklist: no phone or internet",
                "How to hear news and reach people",
            ),
            ("notice", "/notices", "Tell the neighbors", "Ready-made notices in English and Spanish"),
            ("incident", "/incident", "Incident Desk", "Who is where, and how long the battery and the water last"),
        ],
        Mode::Emergency => &[
            ("incident", "/incident", "Incident Desk", "Who is safe, who does what, and what happened when"),
            ("check", "/checklists", "Checklists", "Leaving, staying inside, storms, water and more"),
            ("meet", "/messages/group", "Is everyone OK?", "Ask your group by radio"),
            ("notice", "/notices", "Post a notice", "It comes first on the guest page"),
            ("maps", "/map", "Street map", "Hospitals, fire stations and water nearby"),
        ],
        Mode::PowerSaver => &[
            (
                "check",
                "/checklists/battery-charging",
                "Checklist: charging the battery",
                "What to charge first, and how to do it safely",
            ),
            (
                "incident",
                "/incident",
                "How long the battery lasts",
                "The Incident Desk works it out from what you connect",
            ),
            ("hub", "/hub#power", "Switch the hub off", "The best way to save power while nobody needs it"),
        ],
        Mode::Travel => &[
            ("share", "/share", "Look at what guests see", "Your own files don't have to come along"),
            ("notice", "/notices", "Take down old notices", "Guests see them wherever you are"),
            ("check", "/checklists/vehicle", "Checklist: the car", "What belongs in it before a trip"),
            ("save", "/hub#backup", "Save a backup", "Leave it at home, in case something happens to the hub"),
        ],
    }
}

fn way((icon, href, title, note): Way) -> Value {
    context! { icon, href, title, note }
}

/// One thing that is different from every day, or could be.
struct Left {
    /// Whether it is as usual again. Some things only a person can know.
    good: Option<bool>,
    what: &'static str,
    text: String,
    href: &'static str,
}

impl From<Left> for Value {
    fn from(left: Left) -> Value {
        let Left { good, what, text, href } = left;
        context! { good, what, text, href }
    }
}

fn many(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

/// The way back to every day. The hub looks after what it can see, and names
/// the rest.
fn back_to_normal(owner: &Owner, status: &Status, view: Option<&View>) -> Vec<Left> {
    let now = Timestamp::now();
    let notices = owner.hub.lock().saved.board.showing(now).len();
    let left = |good: bool, what, text: String, href| Left { good: Some(good), what, text, href };
    let mut list = Vec::new();

    if let Some(view) = view {
        let g = view.group;
        if g.people > 0 {
            let text = match (g.help, g.on) {
                (0, false) => "Nobody has asked for help, and the hub isn't asking anybody.".into(),
                (0, true) => "The hub is still asking the people in your group.".into(),
                (n, _) => format!(
                    "{} asked for help, and nobody has marked them as OK.",
                    many(n, "person").replace("persons", "people")
                ),
            };
            list.push(left(g.help == 0 && !g.on, "Your group", text, "/messages/group"));
        }
        if !view.radios.is_empty() {
            let text = match view.unread {
                0 => "You have seen all messages.".into(),
                n => format!("{} that you haven't seen.", many(n, "message")),
            };
            list.push(left(view.unread == 0, "Radio messages", text, "/messages"));
        }
    }
    let guests = status.network.guest.is_some();
    let text = if guests { "It is still on." } else { "It is off." };
    list.push(left(!guests, "Guest Wi-Fi", text.into(), "/"));
    let text = match notices {
        0 => "No notice is up.".into(),
        n => format!(
            "{} still up. Take down what is over.",
            if n == 1 { "1 notice is".into() } else { format!("{n} notices are") }
        ),
    };
    list.push(left(notices == 0, "Notices for guests", text, "/notices"));
    let checked = status.clock.checked();
    let text = if checked { "It is right." } else { "Nobody has checked it since the power was off." };
    list.push(left(checked, "The hub's clock", text.into(), "/"));
    let findings = status.health.findings();
    let worst = findings.iter().max_by_key(|f| f.level).filter(|f| f.level != Level::Good);
    let text = worst.map_or("Power, heat and the memory card are fine.".into(), |f| format!("{}: {}", f.what, f.text));
    list.push(left(worst.is_none(), "The hub itself", text, "/hub"));
    if let Some(updates) = &status.updates {
        let text = match (&updates.failed, &updates.waiting) {
            (Some(v), _) => Some(format!("Version {v} didn't start well, so the hub went back to the one before.")),
            (_, Some(v)) => Some(format!("Version {v} is on the hub and starts with the next restart.")),
            _ => None,
        };
        list.extend(text.map(|text| left(false, "An update waits for you", text, "/hub")));
    }

    let yours = |what, text: &str, href| Left { good: None, what, text: text.into(), href };
    list.extend([
        yours(
            "Checklist: back to normal",
            "Before you use water, food, power and gas as usual again.",
            "/checklists/back-to-normal",
        ),
        yours(
            "What stands on paper",
            "Copy notes from the time without the hub into the Incident Desk or the vault.",
            "/incident",
        ),
        yours("The incident", "End it in the Incident Desk. Everything about it stays there.", "/incident"),
        yours("Supplies", "Write down what you have used, and what to buy.", "/supplies"),
        yours("A backup", "Save one with everything that is new.", "/hub#backup"),
    ]);
    list
}

/// What Home and the page about modes say about the present one.
pub(super) fn present(owner: &Owner, status: &Status, view: Option<&View>) -> Value {
    let now = status.modes.now;
    let desk = owner.hub.incident.active().is_some();
    let left = if now == Mode::Recovery { back_to_normal(owner, status, view) } else { vec![] };
    let inventory = owner.hub.inventory.manual().is_some();
    let left: Vec<_> = left.into_iter().filter(|l| inventory || l.href != "/supplies").collect();
    let open = left.iter().filter(|l| l.good == Some(false)).count();
    let since = Some(status.modes.since).filter(|s| *s > 0).and_then(|s| Timestamp::from_second(s).ok());
    context! {
        connection => crate::connectivity::view(&owner.hub.places.share),
        since => since.map(|t| web::moment(t, Lang::En)),
        hint => status.hint.map(|m| context! { code => m.code(), name => m.name() }),
        ways => ways(now).iter().filter(|w| desk || w.1 != "/incident").copied().map(way).collect::<Vec<_>>(),
        open,
        left => left.into_iter().filter(|l| desk || l.href != "/incident").map(Value::from).collect::<Vec<_>>(),
        ..shown(now, &status.modes)
    }
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let radios = tokio::time::timeout(Duration::from_secs(2), owner.radios());
    let (answer, radios) = tokio::join!(owner.hub.line.ask_from_page(Ask::Status), radios);
    let status = if let Answer::Status(status) = answer { Some(status) } else { None };
    let view = radios.ok().flatten();
    let more = context! {
        there => status.is_some(),
        mode => status.as_ref().map(|s| present(&owner, s, view.as_ref())),
        modes => status.as_ref().map(|s| Mode::ALL.iter().map(|m| shown(*m, &s.modes)).collect::<Vec<_>>()),
        minutes => MINUTES,
        connection => crate::connectivity::view(&owner.hub.places.share),
        briefing => crate::briefing::view(&owner.hub.places.share),
        news => crate::news::view(&owner.hub.places.share, false),
        result => q.get("result"),
    };
    owner.page(Some(&who), "mode", "owner/mode.html", Some(&q), more)
}

async fn change(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let Some(mode) = Mode::from_code(field(&fields, "mode")).filter(|_| genuine(&who, &fields)) else {
        return web::redirect("/mode?problem=form");
    };
    let answer = owner.hub.line.ask_from_page(Ask::SetMode { mode }).await;
    if matches!(answer, Answer::No { .. }) {
        return after("/mode", &answer, "");
    }
    // Guests get it at once, and not with the next look at the device.
    let hub = Arc::clone(&owner.hub);
    let _ = tokio::task::spawn_blocking(move || hub.tick()).await;
    web::redirect(if mode == Mode::Normal { "/?done=normal" } else { "/?done=mode" })
}

async fn tune(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let mode = Mode::from_code(field(&fields, "mode")).filter(|_| genuine(&who, &fields));
    let (Some(mode), Ok(minutes)) = (mode, field(&fields, "minutes").parse()) else {
        return web::redirect("/mode?problem=form");
    };
    let choice = Choice { minutes, media: field(&fields, "media") == "1" };
    let answer = owner.hub.line.ask_from_page(Ask::TuneMode { mode, choice }).await;
    let hub = Arc::clone(&owner.hub);
    let _ = tokio::task::spawn_blocking(move || hub.tick()).await;
    after("/mode", &answer, "saved")
}

fn receipt(saved: bool) -> Response {
    web::redirect(if saved { "/mode?result=saved" } else { "/mode?result=failed" })
}

async fn connectivity(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/mode?problem=form");
    }
    let enabled = match field(&fields, "enabled") {
        "1" if !owner.hub.state_unreadable() => true,
        "0" => false,
        _ => return receipt(false),
    };
    let save = move || crate::connectivity::enable(&owner.hub.places.share, field(&fields, "revision"), enabled);
    receipt(tokio::task::spawn_blocking(save).await.unwrap_or(false))
}

async fn briefing(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/mode?problem=form");
    }
    if owner.hub.state_unreadable()
        || liferaft_core::shelf::state_reads_restricted(&owner.hub.places.share)
        || field(&fields, "confirm") != "1"
    {
        return receipt(false);
    }
    let value = |name| field(&fields, name).trim();
    let records = match value("action") {
        "clear" => "[]".to_owned(),
        "replace" if value("records").strip_prefix('[').is_some_and(|tail| tail.trim_start().starts_with('{')) => {
            value("records").to_owned()
        }
        "single" => serde_json::json!([{
            "source": value("source"), "kind": value("kind"), "title": value("title"),
            "id": format!("manual-{}", Timestamp::now().as_second()),
            "published": value("published"), "expires": value("expires")
        }])
        .to_string(),
        _ => return receipt(false),
    };
    let save = move || crate::briefing::replace(&owner.hub.places.share, field(&fields, "revision"), &records);
    receipt(tokio::task::spawn_blocking(save).await.unwrap_or(false))
}

async fn news(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/mode?problem=form");
    }
    let enabled = match field(&fields, "enabled") {
        "1" if !owner.hub.state_unreadable() => true,
        "0" => false,
        _ => return receipt(false),
    };
    let save = move || {
        crate::news::enable(&owner.hub.places.share, field(&fields, "source"), field(&fields, "revision"), enabled)
    };
    receipt(tokio::task::spawn_blocking(save).await.unwrap_or(false))
}
