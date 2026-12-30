//! The device itself: power, updates, backup and the maintenance door.

use super::{App, Fields, Owner, Posted, Who, after, condition, field, genuine};
use crate::web::{self, Peer};
use axum::Router;
use axum::extract::{DefaultBodyLimit, Form, Multipart, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::{get, post};
use liferaft_core::backup;
use liferaft_core::control::{Answer, Ask, Power};
use liferaft_core::health::{self, Saver};
use liferaft_core::lang::Lang;
use liferaft_core::net::Zone;
use liferaft_core::spare::{Drive, End, Holds, Making, Order, Step, Trouble, View, printed};
use minijinja::context;
use minijinja::value::{Serde, Value};
use std::sync::Arc;

/// Larger than any update, and smaller than what is free on a new card.
const LARGEST_UPDATE: u64 = 1_500_000_000;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/hub", get(page))
        .route("/hub/modules/incident", post(incident_choice).layer(DefaultBodyLimit::max(1024)))
        .route("/hub/status", get(status))
        .route("/hub/saver", post(saver))
        .route("/hub/power", post(power))
        .route("/hub/update", post(take_update).layer(DefaultBodyLimit::disable()))
        .route("/hub/update/noted", post(noted))
        .route("/hub/update/back", post(go_back))
        .route("/hub/door", post(door))
        .route("/hub/backup", post(save_backup))
        .route("/hub/restore", post(restore).layer(DefaultBodyLimit::disable()))
        .route("/hub/spare", get(spare_page).post(make_spare))
        .route("/hub/spare/stop", post(stop_spare))
}

async fn incident_choice(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    use crate::hub::incident_module::Failure;
    if !genuine(&who, &fields) {
        return web::html(StatusCode::FORBIDDEN, "Reopen Hub and try again.".into());
    }
    let value = field(&fields, "incident_revision");
    let enabled = match field(&fields, "enabled") {
        "on" => true,
        "off" => false,
        _ => return web::redirect("/hub?problem=form"),
    };
    let Some(revision) = value.parse::<u64>().ok().filter(|v| v.to_string() == value && fields.len() == 3) else {
        return web::redirect("/hub?problem=form");
    };
    match owner.hub.incident.change(revision, enabled) {
        Ok(()) => web::redirect("/hub#modules"),
        Err(Failure::Stale) => web::html(StatusCode::CONFLICT, "The choice changed. Reopen Hub to review it.".into()),
        Err(Failure::Storage) => web::html(
            StatusCode::SERVICE_UNAVAILABLE,
            "Incident Desk: Closed for this session. The saved choice is unverified and may return to On after restart. Check storage before restarting.".into(),
        ),
    }
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let answer = owner.hub.line.ask_from_page(Ask::Status).await;
    let status = if let Answer::Status(status) = answer { Some(status) } else { None };
    let spares = owner.spares().await.unwrap_or_default();
    let more = context! {
        lately => owner.lately(4).await,
        spare => spare_summary(&spares),
        there => status.is_some(),
        condition => status.as_ref().map(|s| {
            Serde(condition(s).into_iter().chain([owner.library_finding()]).collect::<Vec<_>>())
        }),
        saver => status.as_ref().map(|s| Serde(s.saver)),
        saving => status.as_ref().is_some_and(|s| s.saving),
        battery => status.as_ref().is_some_and(|s| s.health.battery.is_some()),
        updates => status.as_ref().and_then(|s| s.updates.as_ref()).map(Serde),
        changes => web::changes(env!("CARGO_PKG_VERSION")),
        door => status.as_ref().is_some_and(|s| s.maintenance),
        doorstep => status.as_ref().map(|s| s.doorstep.clone()).unwrap_or_default(),
        version => env!("CARGO_PKG_VERSION"),
        credits => web::credits(true),
    };
    owner.page(Some(&who), "hub", "owner/hub.html", Some(&q), more)
}

/// How the hub is, for a program of the owner's such as the installer. It signs
/// in like a browser, and learns nothing that isn't on the Hub page as well.
/// What stands here keeps its name and its meaning as long as `format` is 1.
async fn status(State(owner): App, axum::Extension(who): Who) -> Response {
    let answer = owner.hub.line.ask_from_page(Ask::Status).await;
    let status = if let Answer::Status(status) = answer { Some(status) } else { None };
    let updates = status.as_ref().and_then(|s| s.updates.as_ref()).map(|u| {
        serde_json::json!({
            "running": u.running, "on_trial": u.on_trial, "waiting": u.waiting, "failed": u.failed, "asleep": u.asleep,
        })
    });
    let checks: Vec<_> = status.iter().flat_map(|s| condition(s)).chain([owner.library_finding()]).collect();
    let answer = serde_json::json!({
        "format": 1,
        "product": "life-raft-pi",
        "version": env!("CARGO_PKG_VERSION"),
        // For the field "key" that every form needs.
        "key": who.form_key,
        // Whether the hub wants the password once more before it changes much.
        "password_again": !who.recent,
        // Everything from here on is unknown while the part for the device is
        // silent. It starts again by itself.
        "there": status.is_some(),
        // Only a hub that was started from a Life Raft card takes updates.
        "updates": updates,
        "enough_power": status.as_ref().map(|s| health::lasts(&s.health)),
        "checks": checks,
    });
    web::json(StatusCode::OK, &answer)
}

// ----------------------------------------------------------- the spare card

fn on_day(seconds: i64) -> String {
    jiff::Timestamp::from_second(seconds).map_or_else(|_| String::new(), |t| web::day(web::local(t).date(), Lang::En))
}

fn spare_summary(view: &View) -> Value {
    let end = view.making.as_ref().and_then(|m| m.end.as_ref());
    let incomplete = matches!(end, Some(End::Good { unread }) if !unread.is_empty());
    context! { busy => view.is_busy(), last => view.last.map(on_day), incomplete }
}

/// Says how it is going, or how it went.
fn making(making: &Making) -> Value {
    let (title, text) = match (&making.end, making.step) {
        (None, Step::Preparing) => ("Getting the card ready", "This takes a minute at most."),
        (None, Step::System) => ("Copying the system", "Leave the card where it is."),
        (None, Step::Library) => {
            ("Copying the guides and your settings", "This is the long part. Leave the card where it is.")
        }
        (None, Step::Checking) => {
            ("Reading everything again", "The hub makes sure that the card keeps what was written to it.")
        }
        (None, Step::Finishing) => ("Finishing", "Only a moment longer."),
        (Some(End::Good { unread }), _) if unread.is_empty() => (
            "The spare card is ready.",
            "Copy checks passed. Label the card with today’s date and keep it private. Check the files you need before relying on it.",
        ),
        (Some(End::Good { .. }), _) => (
            "The spare card is incomplete.",
            "The hub could not read the files below. Keep the original card. Check your other copies for missing files before switching cards.",
        ),
        (Some(End::Stopped), _) => ("Stopped.", "The card isn't a spare yet. You can start again at any time."),
        (Some(End::Failed { why }), _) => (
            "The spare card isn't ready.",
            match why {
                Trouble::Gone => {
                    "The card was taken out, or its reader lost the connection. Plug it in and start again."
                }
                Trouble::InUse => "Something else is using that card. Restart the hub and try again.",
                Trouble::TooSmall => "Not everything fits on that card. Use a larger one.",
                Trouble::Broken => "The card didn't keep what was written to it, so don't rely on it. Use another one.",
                Trouble::Source => "The card in the hub could not be read where it matters. Save a backup today.",
                Trouble::Unusual => "This hub wasn't started from a usual Life Raft card, so it can't copy it.",
                Trouble::Crashed => "The copying stopped halfway. Start again.",
            },
        ),
    };
    let unread = if let Some(End::Good { unread }) = &making.end { &unread[..] } else { &[] };
    context! {
        title,
        text,
        unread_count => unread.len(),
        unread => unread.iter().take(50).cloned().collect::<Vec<_>>(),
        good => making.end.as_ref().map(|e| matches!(e, End::Good { unread } if unread.is_empty())),
        end => making.end.is_some(),
        name => format!("{}, {}", making.name, printed(making.size)),
        percent => (making.total > 0).then(|| (making.done.min(making.total) * 100) / making.total),
        left => making.left().map(|s| if s < 90 { "about a minute left".into() } else { format!("about {} minutes left", s.div_ceil(60)) }),
    }
}

impl Owner {
    async fn spares(&self) -> Option<View> {
        let answer = self.hub.line.ask_from_page(Ask::Spares).await;
        if let Answer::Spares(view) = answer { Some(view) } else { None }
    }
}

async fn spare_page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let view = owner.spares().await;
    let there = view.is_some();
    let view = view.unwrap_or_default();
    let drive = |d: &Drive| {
        context! {
            at => &d.at,
            name => &d.name,
            bytes => d.size,
            size => printed(d.size),
            locked => d.holds == Holds::Locked,
            empty => d.holds == Holds::Nothing,
            small => d.size < view.needs,
            typed => d.typed(),
            made => if let Holds::Spare { made } = d.holds { made.map(on_day) } else { None },
        }
    };
    // Cards are sold by names like "32 GB", which have a little less in them.
    let needs = view.needs.div_ceil(1_000_000_000);
    let more = context! {
        there,
        drives => view.drives.iter().map(drive).collect::<Vec<_>>(),
        needs => format!("{needs} GB"),
        making => view.making.as_ref().map(making),
    };
    owner.page(Some(&who), "hub", "owner/spare.html", Some(&q), more)
}

async fn make_spare(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/hub/spare?problem=form");
    }
    // A spare card opens everything that this one does.
    if !who.recent {
        return Owner::again_first("/hub/spare");
    }
    let order = Order { at: field(&fields, "at").into(), size: field(&fields, "bytes").parse().unwrap_or(0) };
    let ask = Ask::MakeSpare { order, typed: field(&fields, "typed").into() };
    match owner.hub.line.ask_from_page(ask).await {
        Answer::No { why } => web::redirect(&format!("/hub/spare?problem={}", why.code())),
        _ => web::redirect("/hub/spare"),
    }
}

async fn stop_spare(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/hub/spare?problem=form");
    }
    match owner.hub.line.ask_from_page(Ask::StopSpare).await {
        Answer::No { why } => web::redirect(&format!("/hub/spare?problem={}", why.code())),
        _ => web::redirect("/hub/spare"),
    }
}

async fn saver(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let saver = match field(&fields, "saver") {
        "on" => Saver::On,
        "off" => Saver::Off,
        _ => Saver::Auto,
    };
    if !genuine(&who, &fields) {
        return web::redirect("/hub?problem=form");
    }
    after("/hub", &owner.hub.line.ask_from_page(Ask::SavePower { saver }).await, "saver")
}

impl Owner {
    /// Starts the hub again or switches it off, after the phone has loaded
    /// the page that says so.
    fn leave(&self, who: &liferaft_core::access::SignedIn, to: Power, what: &str) -> Response {
        let line = self.hub.line.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            line.ask_from_page(Ask::Power { to }).await;
        });
        self.page(Some(who), "hub", "owner/leaving.html", None, context! { what, private_ssid => Zone::Owner.ssid() })
    }
}

async fn power(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/hub?problem=form");
    }
    match (field(&fields, "to"), field(&fields, "sure")) {
        ("restart", _) => owner.leave(&who, Power::Restart, "restart"),
        ("off", "1") => owner.leave(&who, Power::Off, "off"),
        _ => web::redirect("/hub?problem=yes"),
    }
}

/// Checked by the device part, which knows the key of the owner's computer.
async fn take_update(State(owner): App, axum::Extension(who): Who, form: Multipart) -> Response {
    if !who.recent {
        return Owner::again_first("/hub");
    }
    let file = owner.hub.places.state.join("incoming.update");
    let got = web::receive(form, |words| genuine(&who, words), &file, LARGEST_UPDATE).await;
    let answer = match got {
        Ok(_) => after("/hub", &owner.hub.line.ask_from_page(Ask::TakeUpdate).await, "update"),
        Err(why) => web::redirect(&format!("/hub?problem={why}")),
    };
    let _ = tokio::fs::remove_file(&file).await;
    answer
}

async fn noted(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/hub?problem=form");
    }
    after("/hub", &owner.hub.line.ask_from_page(Ask::FailureSeen).await, "noted")
}

async fn go_back(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/hub?problem=form");
    }
    if !who.recent {
        return Owner::again_first("/hub");
    }
    after("/hub", &owner.hub.line.ask_from_page(Ask::GoBack).await, "back")
}

async fn door(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/hub?problem=form");
    }
    let key = Some(field(&fields, "public")).filter(|k| !k.trim().is_empty()).map(str::to_string);
    if key.is_some() && !who.recent {
        return Owner::again_first("/hub");
    }
    let done = if key.is_some() { "door-open" } else { "door-closed" };
    after("/hub", &owner.hub.line.ask_from_page(Ask::Maintenance { key }).await, done)
}

/// One encrypted file, opened by the dashboard password of today.
async fn save_backup(
    State(owner): App,
    axum::Extension(who): Who,
    axum::Extension(Peer(from)): axum::Extension<Peer>,
    Form(fields): Posted,
) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/hub?problem=form");
    }
    let password = field(&fields, "password").to_string();
    if owner.try_key(from, &password, false).await.is_err() {
        return web::redirect("/hub?problem=wrong");
    }
    let hub = Arc::clone(&owner.hub);
    let Ok(_turn) = owner.hub.password_check.acquire().await else { return web::redirect("/hub") };
    let made = tokio::task::spawn_blocking(move || hub.pack().and_then(|parts| backup::seal(&parts, &password)));
    let Ok(Some(file)) = made.await else { return web::redirect("/hub?problem=silent") };
    let today = web::local(jiff::Timestamp::now()).date();
    let mut r = Response::new(file.into());
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(name) = HeaderValue::from_str(&format!("attachment; filename=\"life-raft-{today}.backup\"")) {
        h.insert(header::CONTENT_DISPOSITION, name);
    }
    r
}

async fn restore(State(owner): App, axum::Extension(who): Who, form: Multipart) -> Response {
    // Somebody with a code has no password yet, and a backup brings one.
    if !who.recent && !who.must_change {
        return Owner::again_first("/hub");
    }
    let hub = Arc::clone(&owner.hub);
    let file = hub.places.state.join("incoming.backup");
    let got = web::receive(form, |words| genuine(&who, words), &file, backup::LARGEST as u64).await;
    let Ok(_turn) = hub.password_check.acquire().await else { return web::redirect("/hub") };
    let done = match got {
        Err(why) => Err(why),
        Ok(fields) => {
            let (hub, file, password) = (Arc::clone(&hub), file.clone(), field(&fields, "password").to_string());
            let work = move || {
                let file = std::fs::read(file).map_err(|_| "save")?;
                let parts = backup::unseal(&file, &password).map_err(|why| match why {
                    backup::Refused::NotABackup => "not-a-backup",
                    backup::Refused::Closed => "closed",
                })?;
                hub.unpack(parts)
            };
            tokio::task::spawn_blocking(work).await.unwrap_or(Err("save"))
        }
    };
    let _ = tokio::fs::remove_file(&file).await;
    match done {
        Ok(()) => owner.leave(&who, Power::Restart, "restored"),
        Err(why) => web::redirect(&format!("/hub?problem={why}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base(site: &web::Site) -> Value {
        context! {
            there => true, fresh => true, key => "fixture", tab => "hub", must_change => false,
            t => site.words(Lang::En), signed_in_for => 120, preview => false, done => false, problems => false, static => web::static_base()
        }
    }

    #[test]
    fn incomplete_spare_warns_before_switching_cards() {
        let site = web::Site::load(None).unwrap();
        let mut copy = Making::begin("Test card", 100);
        let mut files = vec!["library/maps/<bay>.pmtiles".to_owned()];
        files.extend((1..52).map(|i| format!("library/books/book-{i}.pdf")));
        copy.end = Some(End::Good { unread: files });
        let render = |copy: &Making| {
            site.render(
                "owner/spare.html",
                context! { making => making(copy), drives => Vec::<String>::new(), needs => "1 GB", ..base(&site) },
            )
            .unwrap()
        };
        let page = render(&copy);
        assert!(page.contains("The spare card is incomplete."));
        assert!(page.contains("Showing 50 of 52") && !page.contains("book-51.pdf"));
        assert!(page.contains("&lt;bay&gt;") && !page.contains("Use the spare from now on"));
        copy.end = Some(End::Good { unread: vec![] });
        let page = render(&copy);
        assert!(page.contains("The spare card is ready.") && !page.contains("Showing 50"));
    }

    #[test]
    fn rollback_guidance_separates_software_from_owner_data() {
        let site = web::Site::load(None).unwrap();
        let updates =
            context! { failed => "2.0.2", running => "2.0.1", asleep => false, waiting => false, on_trial => false };
        let mut view = View::pretend();
        let mut copy = Making::begin("Test card", 100);
        copy.end = Some(End::Good { unread: vec!["library/maps/bay.pmtiles".into()] });
        view.making = Some(copy);
        let page = site
            .render(
                "owner/hub.html",
                context! {
                    updates, spare => spare_summary(&view), condition => Vec::<String>::new(), saving => false,
                    saver => "auto", battery => false, changes => false, lately => false, door => false,
                    credits => Vec::<String>::new(), ..base(&site)
                },
            )
            .unwrap();
        assert!(page.contains("Review missing files") && !page.contains("Last verified spare"));
        assert!(page.contains("Running update <b>2.0.1") && page.contains("<b>Automatic rollback:</b>"));
        assert!(page.contains("Rollback cannot recover settings or library files."));
        assert!(page.contains("Keep separate copies of maps, books and uploaded media."));
    }
}
