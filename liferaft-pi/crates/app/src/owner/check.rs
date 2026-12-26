//! The page that says whether the memory card still has every file right.

use super::{App, Fields, Owner, Posted, Who, genuine};
use crate::hub::Library;
use crate::web;
use axum::Router;
use axum::extract::{Form, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use liferaft_core::catalog::Item;
use liferaft_core::content::Content;
use liferaft_core::health::{Finding, Level};
use liferaft_core::lang::{Lang, doc_lang};
use minijinja::context;
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new().route("/library/check", get(page).post(start)).route("/library/check/noted", post(noted))
}

/// What a file is for its reader, instead of its name on the card. Also for a
/// document that is gone, because the program knows all of them.
fn title(content: &Content, library: &Library, name: &str) -> String {
    let (folder, file) = name.split_once('/').unwrap_or(("", name));
    let called = |i: &Item| match doc_lang(&i.language) {
        Some(l) => format!("{} ({})", i.title.en, l.native),
        None => i.title.en.clone(),
    };
    let stem = file.rsplit_once('.').map_or(file, |(stem, _)| stem);
    let gone = || {
        let (id, lang) = stem.rsplit_once('-')?;
        Some(format!("{} ({})", content.document(id)?.en, doc_lang(lang)?.native))
    };
    match folder {
        "text" => library.catalog.get(stem).map(|i| format!("{}, the text for the search", called(i))),
        "firmware" => Some(format!("Radio software, {file}")),
        _ => library.catalog.iter().find(|i| i.file == file).map(called).or_else(gone),
    }
    .unwrap_or_else(|| file.to_string())
}

fn count(many: usize, what: &str) -> String {
    format!("{many} {what}{}", if many == 1 { "" } else { "s" })
}

impl Owner {
    /// How the library is, in one line.
    pub(super) fn library_finding(&self) -> Finding {
        let ledger = self.hub.check.ledger();
        let (damaged, missing) = (ledger.damaged().count(), ledger.missing().count());
        let (level, text) = match (damaged, missing) {
            (0, 0) => {
                let read = ledger.complete_since().and_then(|t| jiff::Timestamp::from_second(t).ok());
                let text = match read {
                    Some(at) => format!(
                        "All {} files are as they should be. Last checked {}.",
                        ledger.size().0,
                        web::moment(at, Lang::En)
                    ),
                    None => "The hub hasn't read all files yet. It does that by itself.".into(),
                };
                (Level::Good, text)
            }
            (damaged, 0) => (Level::Bad, format!("{} damaged. The Library page says which.", count(damaged, "file"))),
            (0, missing) => (
                Level::Bad,
                format!("{} gone from the memory card. The Library page says which.", count(missing, "file")),
            ),
            (damaged, missing) => (
                Level::Bad,
                format!("{} damaged and {missing} gone. The Library page says which.", count(damaged, "file")),
            ),
        };
        Finding::new("Library", level, text)
    }
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let library = owner.hub.library();
    let check = &owner.hub.check;
    let progress = check.progress().map(|p| {
        let left = p.left().map(|left| match left.as_secs() {
            0..90 => "about a minute left".to_string(),
            seconds => format!("about {} minutes left", seconds.div_ceil(60)),
        });
        context! { percent => p.percent(), left }
    });
    let more = {
        let ledger = check.ledger();
        let site = owner.hub.site();
        let title = |name: &str| title(&site.content, &library, name);
        let names = |all: &mut dyn Iterator<Item = &str>| all.map(title).collect::<Vec<_>>();
        let on = |t: i64| {
            jiff::Timestamp::from_second(t).map_or(String::new(), |t| web::day(web::local(t).date(), Lang::En))
        };
        let (files, bytes) = ledger.size();
        context! {
            progress,
            waiting => check.wanted(),
            files,
            size => web::size(bytes),
            read => ledger.complete_since().and_then(|t| jiff::Timestamp::from_second(t).ok()).map(|t| web::moment(t, Lang::En)),
            damaged => names(&mut ledger.damaged()),
            missing => names(&mut ledger.missing()),
            mended => ledger.mended().iter().rev().map(|(n, t)| context! { title => title(n), day => on(*t) }).collect::<Vec<_>>(),
        }
    };
    owner.page(Some(&who), "library", "owner/check.html", Some(&q), more)
}

async fn start(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/library/check?problem=form");
    }
    owner.hub.check.ask();
    web::redirect("/library/check")
}

/// The owner knows about the files that are gone.
async fn noted(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/library/check?problem=form");
    }
    let hub = Arc::clone(&owner.hub);
    let _ = tokio::task::spawn_blocking(move || hub.check.forget_missing()).await;
    web::redirect("/library/check")
}
