//! The page about Life Raft Command, a server that the owner may run at home.

use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::web;
use axum::Router;
use axum::extract::{Form, Query, State};
use axum::response::Response;
use axum::routing::get;
use liferaft_core::control::Secret;
use liferaft_core::link::{LinkAnswer, LinkAsk};
use minijinja::context;
use std::sync::Arc;

const PAGE: &str = "/hub/command";

pub fn routes() -> Router<Arc<Owner>> {
    Router::new().route(PAGE, get(page).post(change))
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let view = if let LinkAnswer::View(v) = owner.link.ask_from_page(LinkAsk::View).await { Some(v) } else { None };
    let more = context! {
        there => view.is_some(),
        stage => view.as_ref().map(|v| v.stage.clone()),
        address => view.as_ref().map(|v| v.address.clone()),
        // In groups of four, as Command shows it.
        number => view.as_ref().map(|v| {
            v.number.as_bytes().chunks(4).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join(" ")
        }),
        may_restart => view.as_ref().is_some_and(|v| v.may_restart),
        heard => view.as_ref().and_then(|v| v.heard).map(|s| match s {
            0..90 => "a moment ago".to_string(),
            90..5400 => format!("{} minutes ago", (s + 30) / 60),
            _ => format!("{} hours ago", (s + 1800) / 3600),
        }),
        trouble => view.as_ref().and_then(|v| v.trouble).and_then(|t| super::said_about(t.code())),
    };
    owner.page(Some(&who), "hub", "owner/command.html", Some(&q), more)
}

async fn change(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let to = |what: &str| web::redirect(&format!("{PAGE}?{what}"));
    if !genuine(&who, &fields) {
        return to("problem=form");
    }
    let (ask, done) = match field(&fields, "do") {
        "join" => {
            let text = |name: &str| field(&fields, name).to_string();
            (LinkAsk::Join { address: text("address"), code: Secret(text("code")) }, "command-joining")
        }
        "leave" => (LinkAsk::Leave, "command-left"),
        "restarts" => (LinkAsk::Restarts { on: field(&fields, "on") == "1" }, "saved"),
        "now" => (LinkAsk::Now, "command-asked"),
        _ => return to("problem=form"),
    };
    // Whatever lets Command do more needs the password. Less doesn't.
    if matches!(ask, LinkAsk::Join { .. } | LinkAsk::Restarts { on: true }) && !who.recent {
        return Owner::again_first(PAGE);
    }
    match owner.link.ask_from_page(ask).await {
        LinkAnswer::No { why } => to(&format!("problem={}", why.code())),
        LinkAnswer::Silent => to("problem=silent"),
        _ => to(&format!("done={done}")),
    }
}
