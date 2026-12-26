//! What happened to the hub, and a file for whoever helps with a problem.

use super::{App, Fields, Owner, Who, condition};
use crate::web;
use axum::Router;
use axum::extract::{Query, State};
use axum::http::{HeaderValue, header};
use axum::response::Response;
use axum::routing::get;
use jiff::Timestamp;
use liferaft_core::control::{Answer, Ask, Status, Updates};
use liferaft_core::lang::Lang;
use liferaft_core::logbook::Entry;
use liferaft_core::radios::View;
use minijinja::context;
use minijinja::value::Value;
use std::collections::BTreeMap;
use std::fmt::Write;
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new().route("/hub/log", get(page)).route("/hub/report", get(report))
}

fn when(seconds: i64) -> String {
    Timestamp::from_second(seconds).map_or_else(|_| String::new(), |t| web::moment(t, Lang::En))
}

/// One line on the page. The newest is on top there.
fn shown(entry: &Entry) -> Value {
    context! {
        at => when(entry.at),
        sure => entry.sure,
        bad => entry.bad,
        text => &entry.text,
        times => entry.times,
        last => when(entry.last),
        seen => entry.seen().map(when),
        detail => if entry.seen().is_some() { "" } else { &entry.detail[..] },
    }
}

impl Owner {
    async fn logbook(&self) -> Option<Vec<Entry>> {
        let answer = self.hub.line.ask_from_page(Ask::Logbook).await;
        if let Answer::Logbook { entries } = answer { Some(entries) } else { None }
    }

    /// The newest lines of the logbook, for another page.
    pub(super) async fn lately(&self, most: usize) -> Vec<Value> {
        self.logbook().await.unwrap_or_default().iter().rev().take(most).map(shown).collect()
    }
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let entries = owner.logbook().await;
    let more = context! {
        there => entries.is_some(),
        entries => entries.unwrap_or_default().iter().rev().map(shown).collect::<Vec<_>>(),
    };
    owner.page(Some(&who), "hub", "owner/log.html", Some(&q), more)
}

/// The networks without anybody's password.
fn networks(status: &Status) -> String {
    let net = &status.network;
    let mut out = format!("private Wi-Fi: {}\n", if net.owner { "on" } else { "off" });
    match &net.guest {
        None => out.push_str("guest Wi-Fi: off\n"),
        Some(guest) => {
            let crowd = guest.crowd.map(|c| {
                let most = c.most.map_or(String::new(), |m| format!(" of about {m}"));
                format!(", {}{most} phones", c.now)
            });
            let lock = if guest.open { "open" } else { "with a password" };
            let _ = writeln!(out, "guest Wi-Fi: on, {lock}{}", crowd.unwrap_or_default());
        }
    }
    if let Some(trouble) = &net.trouble {
        let _ = writeln!(out, "trouble: {trouble}");
    }
    out
}

/// Which version runs, and what became of the last update.
fn updates(of: Option<&Updates>) -> String {
    let Some(of) = of else { return "not on this device\n".into() };
    let mut out = match &of.running {
        None => "running: the version on the card\n".into(),
        Some(version) => format!("running: {version}{}\n", if of.on_trial { ", on trial" } else { "" }),
    };
    for (what, version) in [("waiting", &of.waiting), ("taken back", &of.failed), ("left out", &of.asleep)] {
        if let Some(version) = version {
            let _ = writeln!(out, "{what}: {version}");
        }
    }
    out
}

fn radios(view: Option<&View>) -> String {
    let Some(view) = view else { return "the part for radios didn't answer\n".into() };
    let mut out = String::new();
    // Their names were given by people, so they stay here.
    for r in &view.radios {
        let runs = r.running.as_ref().map(|r| format!(", {:?} {}", r.firmware, r.version)).unwrap_or_default();
        let board = r.board.as_ref().map(|b| format!(", {b}")).unwrap_or_default();
        let snag = super::steps::snag(r, Timestamp::from_second(view.now).unwrap_or_default());
        let snag = snag.map(|s| format!(", step {} {}", s.step(), s.code())).unwrap_or_default();
        let _ = writeln!(out, "{}: {}{board}{runs}, {:?}, messages {:?}{snag}", r.at, r.usb, r.state, r.link);
    }
    if let Some(job) = &view.job {
        let _ = writeln!(out, "work: {:?} {:?} {:?}", job.work, job.step, job.end);
    }
    if out.is_empty() { "none\n".into() } else { out }
}

fn history(entries: &[Entry]) -> String {
    let mut out = String::new();
    for e in entries {
        let clock = if e.sure { "" } else { " (by a clock that nobody had checked)" };
        let _ = write!(out, "{}{clock}: {}", when(e.at), e.text);
        if let Some(seen) = e.seen() {
            let _ = write!(out, " It was on at least until {}.", when(seen));
        }
        if e.times > 1 {
            let _ = write!(out, " {} times, the last time {}.", e.times, when(e.last));
        }
        if !e.detail.is_empty() && e.seen().is_none() {
            let _ = write!(out, "\n    {}", e.detail);
        }
        out.push('\n');
    }
    out
}

async fn report(State(owner): App, axum::Extension(_): Who) -> Response {
    let line = &owner.hub.line;
    let (status, entries, view, facts) = tokio::join!(
        line.ask_from_page(Ask::Status),
        owner.logbook(),
        tokio::time::timeout(std::time::Duration::from_secs(5), owner.radios()),
        line.ask_from_page(Ask::Facts),
    );
    let now = Timestamp::now();
    let mut text = format!(
        "Life Raft problem report, {}\nVersion {}, guides and numbers {}\n\nThis file is for whoever helps you with a problem. Passwords, messages, the names of your radios and what people read are not in it.\n",
        when(now.as_second()),
        env!("CARGO_PKG_VERSION"),
        owner.hub.site().content_version(),
    );
    let mut part = |title: &str, words: &str| {
        let _ = write!(text, "\n== {title}\n{words}");
    };
    match &status {
        Answer::Status(status) => {
            let all = condition(status).into_iter().chain([owner.library_finding()]);
            let lines = all.map(|f| format!("{}: {}\n", f.what, f.text));
            let mode = format!("Mode: {}\n", status.modes.now.name());
            part("Condition", &(lines.collect::<String>() + &mode));
            let notes = owner.hub.lock().notes.clone();
            let notes = notes.iter().chain(&status.notes).map(|n| format!("{n}\n")).collect::<String>();
            part("Notes", if notes.is_empty() { "none\n" } else { &notes });
            part("Wi-Fi", &networks(status));
            part("Updates", &updates(status.updates.as_ref()));
        }
        _ => part("Condition", "The part for Wi-Fi and power didn't answer.\n"),
    }
    let mut kinds = BTreeMap::new();
    owner.hub.library().catalog.iter().for_each(|i| *kinds.entry(format!("{:?}", i.kind)).or_insert(0) += 1);
    part("Library", &kinds.iter().map(|(kind, n)| format!("{kind}: {n}\n")).collect::<String>());
    part("Radios", &radios(view.ok().flatten().as_ref()));
    part("What happened, the oldest first", &history(&entries.unwrap_or_default()));
    if let Answer::Facts { text: facts } = facts {
        text += &facts;
    }

    let name = format!("life-raft-report-{}.txt", web::local(now).date());
    let mut r = Response::new(text.into());
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/plain; charset=utf-8"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(value) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
        h.insert(header::CONTENT_DISPOSITION, value);
    }
    r
}
