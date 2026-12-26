//! The way in to the dashboard, and out again.
//!
//! A forgotten password has two ways back, and standing at the hub is none of
//! them: codes on paper that the owner made before, or a file from the owner's
//! own computer. Whoever stops using the dashboard is signed out after a while.

use super::{App, Fields, Owner, Posted, Who, field, genuine, token, with_cookie};
use crate::hub::IDLE;
use crate::web::{self, Peer};
use axum::Router;
use axum::extract::{Form, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::{get, post};
use liferaft_core::access::{CODES, Recovery, as_code};
use liferaft_core::control::{Answer, Ask, Happened, Rescue, Secret};
use liferaft_core::lang::Lang;
use liferaft_core::net;
use minijinja::context;
use serde_json::json;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// For browsers that aren't signed in.
pub fn open_routes() -> Router<Arc<Owner>> {
    Router::new().route("/signin", get(sign_in_page).post(sign_in))
}

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/signout", post(sign_out))
        .route("/awake", get(awake))
        .route("/again", get(again_page).post(again))
        .route("/settings/codes", get(codes_page).post(make_codes))
        .route("/settings/idle", post(change_idle))
        .route("/settings/others", post(sign_out_others))
}

/// A page of this dashboard to go on to. Anything else leads home, because it
/// comes out of an address that somebody else may have written.
pub(super) fn local(path: &str) -> &str {
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"/-_.~%?=&+#".contains(&b);
    let fits = path.starts_with('/') && !path.starts_with("//") && path.len() < 300 && path.bytes().all(plain);
    if fits { path } else { "/" }
}

/// What somebody typed turned out to be.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Found {
    Password,
    /// It only opens the page to choose a new password.
    Code,
}

impl Owner {
    /// Checks what somebody typed, no matter how fast others type. Codes only
    /// count for signing in. The words say why not.
    pub(super) async fn try_key(&self, from: IpAddr, typed: &str, codes: bool) -> Result<Found, String> {
        const NO: &str = "That password isn't right.";
        let (hub, typed) = (&self.hub, typed.to_string());
        let _turn = hub.password_check.acquire().await.map_err(|_| NO)?;
        let (proof, recovery, last) = {
            let mut inner = hub.lock();
            let now = Instant::now();
            if let Some(wait) = inner.limiter.wait(&from, now) {
                return Err(format!("Too many tries. Wait {wait} seconds."));
            }
            // Counted before the slow check, so tries sent together all count.
            inner.limiter.failed(from, now);
            let last = inner.limiter.wait(&from, now).is_some();
            (inner.saved.owner.clone(), inner.saved.recovery.clone(), last)
        };
        let line = hub.line.clone();
        let now = jiff::Timestamp::now().as_second();
        let looked = tokio::task::spawn_blocking(move || {
            if let Some(proof) = proof.filter(|p| p.matches(&typed, now)) {
                // The code from the first day works until there is a password.
                return (Some(if proof.temporary { Found::Code } else { Found::Password }), None);
            }
            if !codes || as_code(&typed).is_none() {
                return (None, None);
            }
            let paper = recovery.prove(&typed);
            // Only the device part knows about the file from the computer.
            let theirs = line.ask(Ask::UseCode { code: Secret(typed) }) == Answer::Done;
            (theirs.then_some(Found::Code), paper)
        });
        let (mut found, paper) = looked.await.unwrap_or_default();
        if let Some(paper) = paper.filter(|_| found.is_none()) {
            let spent = hub.change_access(|saved| (saved.recovery.spend(&paper), saved.recovery.left()));
            let (right, left) = spent.ok_or("The hub could not save. Its memory card may be full.")?;
            if right {
                found = Some(Found::Code);
                hub.line.ask_from_page(Ask::Happened { what: Happened::CodeUsed(left) }).await;
            }
        }
        match found {
            Some(found) => {
                hub.lock().limiter.clear(&from);
                Ok(found)
            }
            None => {
                if last {
                    hub.line.ask_from_page(Ask::Happened { what: Happened::Guessing }).await;
                }
                Err(NO.into())
            }
        }
    }

    /// Sends somebody to type the password once more, and then back.
    pub(super) fn again_first(to: &str) -> Response {
        web::redirect(&format!("/again?late=1&to={}", web::encode(to)))
    }
}

async fn door(owner: Arc<Owner>, to: String, q: Option<Fields>, problem: Option<String>) -> Response {
    // This page comes also when the device part is slow.
    let line = owner.hub.line.clone();
    let status = tokio::task::spawn_blocking(move || line.status_within(Duration::from_secs(2))).await.ok().flatten();
    let rescue = status.map_or(Rescue::None, |s| s.rescue);
    let more = context! {
        hint => &owner.preview,
        problems => problem.into_iter().collect::<Vec<_>>(),
        to => (to != "/").then_some(to),
        ready => rescue == Rescue::Ready,
        refused => rescue == Rescue::Refused,
    };
    owner.page(None, "", "owner/signin.html", q.as_ref(), more)
}

async fn sign_in_page(State(owner): App, Query(q): Query<Fields>) -> Response {
    let to = q.get("to").map_or("/", |to| local(to)).to_string();
    door(owner, to, Some(q), None).await
}

async fn sign_in(
    State(owner): App,
    axum::Extension(Peer(from)): axum::Extension<Peer>,
    Form(fields): Posted,
) -> Response {
    let to = local(field(&fields, "to")).to_string();
    let found = match owner.try_key(from, field(&fields, "password"), true).await {
        Ok(found) => found,
        Err(why) => return door(owner, to, None, Some(why)).await,
    };
    let token = owner.hub.lock().sessions.start(found == Found::Code, Instant::now());
    // A new hub asks where it is first. Nothing forces an answer.
    let setup = to == "/" && owner.hub.is_new_here() && !owner.hub.lock().saved.later;
    let to = match found {
        Found::Code => "/settings",
        Found::Password if setup => "/setup",
        Found::Password => &to,
    };
    with_cookie(web::redirect(to), &token, 12 * 3600)
}

async fn sign_out(State(owner): App, axum::Extension(who): Who, headers: HeaderMap, Form(fields): Posted) -> Response {
    if genuine(&who, &fields)
        && let Some(t) = token(&headers)
    {
        owner.hub.lock().sessions.end(&t);
    }
    with_cookie(web::redirect("/signin"), "", 0)
}

/// How many seconds are left. Asking counts as using the dashboard, unless the
/// page only asks for itself. The key is for a page that was open while
/// somebody signed in again.
async fn awake(axum::Extension(who): Who) -> Response {
    web::json(StatusCode::OK, &json!({ "left": who.left, "key": who.form_key }))
}

async fn again_page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let to = q.get("to").map_or("/", |to| local(to));
    if who.fresh {
        return web::redirect(to);
    }
    let more = context! { to, late => q.contains_key("late") };
    owner.page(Some(&who), "settings", "owner/again.html", None, more)
}

async fn again(
    State(owner): App,
    axum::Extension(who): Who,
    axum::Extension(Peer(from)): axum::Extension<Peer>,
    headers: HeaderMap,
    Form(fields): Posted,
) -> Response {
    let to = local(field(&fields, "to"));
    let refuse = |why: String| {
        let more = context! { to, late => false, problems => vec![why] };
        owner.page(Some(&who), "settings", "owner/again.html", None, more)
    };
    if !genuine(&who, &fields) {
        return refuse("That page was too old. Try again.".into());
    }
    match owner.try_key(from, field(&fields, "password"), false).await {
        Err(why) => refuse(why),
        Ok(_) => {
            if let Some(token) = token(&headers) {
                owner.hub.lock().sessions.prove(&token, Instant::now());
            }
            web::redirect(to)
        }
    }
}

fn codes_now(owner: &Owner) -> minijinja::Value {
    let recovery = owner.hub.lock().saved.recovery.clone();
    let made = jiff::Timestamp::from_second(recovery.made).ok().filter(|_| recovery.made > 0);
    context! {
        codes => Vec::<String>::new(),
        left => recovery.left(),
        made => made.map(|t| web::day(web::local(t).date(), Lang::En)),
        // So that a form which is sent twice doesn't make a second set.
        set => recovery.made,
        many => CODES,
        address => format!("http://{}/", net::SHORT_NAME),
    }
}

async fn codes_page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    owner.page(Some(&who), "settings", "owner/codes.html", Some(&q), codes_now(&owner))
}

/// Makes a new set and shows it this one time.
async fn make_codes(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/settings/codes?problem=form");
    }
    if !who.recent {
        return Owner::again_first("/settings/codes");
    }
    if field(&fields, "set") != owner.hub.lock().saved.recovery.made.to_string() {
        return web::redirect("/settings/codes?problem=codes-twice");
    }
    let Ok(_turn) = owner.hub.password_check.acquire().await else { return web::redirect("/settings/codes") };
    let hub = Arc::clone(&owner.hub);
    let made = tokio::task::spawn_blocking(move || {
        let (codes, set) = Recovery::new(jiff::Timestamp::now().as_second());
        hub.change_access(|saved| saved.recovery = set).map(|()| codes)
    });
    let Some(codes) = made.await.ok().flatten() else { return web::redirect("/settings/codes?problem=save") };
    owner.hub.line.ask_from_page(Ask::Happened { what: Happened::NewCodes }).await;
    let more = context! { codes, ..codes_now(&owner) };
    owner.page(Some(&who), "settings", "owner/codes.html", None, more)
}

async fn change_idle(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/settings?problem=form");
    }
    let minutes = field(&fields, "idle").parse().unwrap_or(IDLE[0]);
    if !who.recent && minutes > owner.hub.lock().saved.idle() {
        return Owner::again_first("/settings");
    }
    web::redirect(if owner.hub.set_idle(minutes) { "/settings?done=saved" } else { "/settings?problem=save" })
}

async fn sign_out_others(
    State(owner): App,
    axum::Extension(who): Who,
    headers: HeaderMap,
    Form(fields): Posted,
) -> Response {
    let Some(token) = token(&headers).filter(|_| genuine(&who, &fields)) else {
        return web::redirect("/settings?problem=form");
    };
    owner.hub.lock().sessions.end_others(&token);
    web::redirect("/settings?done=others")
}

#[test]
fn nobody_is_sent_to_another_website() {
    for good in
        ["/", "/settings", "/radios/at/1-1.1/software", "/messages/m43001234/c0", "/map?q=a+b&z=3", "/a%20b", "/a#b"]
    {
        assert_eq!(local(good), good);
    }
    for bad in [
        "",
        "settings",
        "//example.org",
        "https://example.org/",
        "/\\example.org",
        "/a b",
        "/a\r\nb: c",
        "/a\"b",
        "/<a>",
    ] {
        assert_eq!(local(bad), "/", "{bad:?}");
    }
    assert_eq!(local(&format!("/{}", "a".repeat(300))), "/");
}
