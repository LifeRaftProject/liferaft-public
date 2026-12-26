//! Files that the owner adds to the library, from the dashboard.
//!
//! With its script, the page sends a file in pieces and goes on where it
//! stopped when the Wi-Fi breaks off. Without it, the browser sends the file
//! in one go.

use super::{App, Fields, Owner, PROBLEMS, Posted, Who, field, genuine};
use crate::hub::Hub;
use crate::web;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Form, Multipart, Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::{get, post};
use liferaft_core::access::same_secret;
use liferaft_core::catalog::{Item, Kind};
use liferaft_core::content::Group;
use liferaft_core::lang::{DOC_LANGS, doc_lang};
use liferaft_core::own::{About, Coming, HEADROOM, PIECE, Refused, file_name};
use minijinja::{Value, context};
use serde_json::json;
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/library/own", get(page).post(whole).layer(DefaultBodyLimit::disable()))
        .route("/library/own/begin", post(begin))
        .route("/library/own/part/{id}/{at}", post(part).layer(DefaultBodyLimit::max(PIECE)))
        .route("/library/own/end/{id}", post(end))
        .route("/library/own/stop", post(stop))
        .route("/library/own/name", post(name))
        .route("/library/own/remove", post(remove))
}

/// Work with the memory card, which can take a while.
async fn with_hub<T: Send + 'static>(
    owner: &Owner,
    work: impl FnOnce(&Hub) -> Result<T, Refused> + Send + 'static,
) -> Result<T, Refused> {
    let hub = Arc::clone(&owner.hub);
    tokio::task::spawn_blocking(move || work(&hub)).await.unwrap_or(Err(Refused::Save))
}

fn now() -> i64 {
    jiff::Timestamp::now().as_second()
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let look = |hub: &Hub| {
        let (library, selection) = (hub.library(), hub.lock().saved.selection.clone());
        let file = |i: &Item| {
            context! {
                file => &i.file,
                title => &i.title.en,
                language => &i.language,
                native => doc_lang(&i.language).map_or("", |l| l.native),
                kind => i.extension().to_ascii_uppercase(),
                size => web::size(i.bytes),
                href => match super::media::of(i) {
                    Some(_) => Some(format!("/media#{}", i.key)),
                    None => (i.kind != Kind::Archive).then(|| format!("/file/{}", i.key)),
                },
                shared => selection.contains(&i.key),
            }
        };
        let coming = |c: Coming| {
            context! { id => c.id, name => c.name, have => web::size(c.have), size => web::size(c.size) }
        };
        let own = hub.own().ok_or(Refused::Save)?;
        Ok(context! {
            files => library.catalog.iter().filter(|i| i.group == Group::Added).map(file).collect::<Vec<_>>(),
            coming => own.unfinished().into_iter().map(coming).collect::<Vec<_>>(),
            room => web::size(hub.room().saturating_sub(HEADROOM)),
        })
    };
    let there = with_hub(&owner, look).await;
    let languages: Vec<Value> = DOC_LANGS.iter().map(|l| context! { code => l.code, native => l.native }).collect();
    let more = context! { there => there.is_ok(), languages, piece => PIECE, ..there.unwrap_or_default() };
    owner.page(Some(&who), "library", "owner/own.html", Some(&q), more)
}

fn back(done: Result<(), Refused>, word: &str) -> Response {
    web::redirect(&match done {
        Ok(()) => format!("/library/own?done={word}"),
        Err(why) => format!("/library/own?problem={}", why.code()),
    })
}

/// A whole file from a browser that doesn't run the script.
async fn whole(State(owner): App, axum::Extension(who): Who, form: Multipart) -> Response {
    let id = format!("whole-{:08x}", crc32fast::hash(format!("{:?}", std::time::Instant::now()).as_bytes()));
    let start = with_hub(&owner, move |hub| {
        let folder = hub.own().ok_or(Refused::Save)?.waiting().map_err(|_| Refused::Save)?;
        Ok((folder.join(id), hub.room().saturating_sub(HEADROOM)))
    });
    let (to, room) = match start.await {
        Ok(x) => x,
        Err(why) => return back(Err(why), ""),
    };
    let words = match web::receive(form, |words| genuine(&who, words), &to, room).await {
        Ok(words) => words,
        Err(why) => {
            let _ = tokio::fs::remove_file(&to).await;
            let why = if why == "too-large" { Refused::Room.code() } else { why };
            return web::redirect(&format!("/library/own?problem={why}"));
        }
    };
    let from = to.clone();
    let take = move |hub: &Hub| {
        let name = file_name(field(&words, "file"))?;
        if hub.has_file(&name) {
            return Err(Refused::Taken);
        }
        let about = About::new(field(&words, "title"), field(&words, "language"), &name, now());
        hub.change_own(|own| own.take(&from, &name, about))
    };
    let done = with_hub(&owner, take).await;
    let _ = tokio::fs::remove_file(&to).await;
    back(done, "own-added")
}

/// An answer to the script on the page.
fn tell(answer: Result<serde_json::Value, Refused>) -> Response {
    let (status, value) = match answer {
        Ok(value) => (StatusCode::OK, value),
        // The script goes on from there.
        Err(Refused::Order(have)) => (StatusCode::CONFLICT, json!({ "have": have })),
        Err(why) => {
            let words = PROBLEMS.iter().find(|(code, _)| *code == why.code()).map_or("", |(_, words)| words);
            (StatusCode::BAD_REQUEST, json!({ "problem": words }))
        }
    };
    web::json(status, &value)
}

fn old_page() -> Response {
    let mut r = tell(Ok(json!({ "problem": "That page was too old. Open it again, then choose the file once more." })));
    *r.status_mut() = StatusCode::FORBIDDEN;
    r
}

async fn begin(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return old_page();
    }
    let begin = move |hub: &Hub| {
        let get = |name| field(&fields, name);
        let size = get("size").parse().map_err(|_| Refused::Content)?;
        let coming = hub.begin_own(get("name"), size, get("title"), get("language"))?;
        Ok(json!({ "id": coming.id, "have": coming.have }))
    };
    tell(with_hub(&owner, begin).await)
}

async fn part(
    State(owner): App,
    axum::Extension(who): Who,
    Path((id, at)): Path<(String, u64)>,
    headers: HeaderMap,
    piece: Bytes,
) -> Response {
    let key = headers.get("x-key").and_then(|v| v.to_str().ok()).unwrap_or("");
    if !same_secret(key, &who.form_key) {
        return old_page();
    }
    let add = move |hub: &Hub| {
        let have = hub.own().ok_or(Refused::Save)?.add(&id, at, &piece)?;
        Ok(json!({ "have": have }))
    };
    tell(with_hub(&owner, add).await)
}

async fn end(State(owner): App, axum::Extension(who): Who, Path(id): Path<String>, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return old_page();
    }
    tell(with_hub(&owner, move |hub| hub.change_own(|own| own.finish(&id))).await.map(|name| json!({ "name": name })))
}

async fn stop(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/library/own?problem=form");
    }
    let forget = move |hub: &Hub| {
        hub.own().ok_or(Refused::Save)?.give_up(field(&fields, "id"));
        Ok(())
    };
    back(with_hub(&owner, forget).await, "own-stopped")
}

async fn name(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/library/own?problem=form");
    }
    let change = move |hub: &Hub| {
        let file = field(&fields, "file");
        let about = About::new(field(&fields, "title"), field(&fields, "language"), file, now());
        hub.describe_own(file, about)
    };
    back(with_hub(&owner, change).await, "saved")
}

async fn remove(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/library/own?problem=form");
    }
    if field(&fields, "sure") != "1" {
        return web::redirect("/library/own?problem=yes");
    }
    back(with_hub(&owner, move |hub| hub.remove_own(field(&fields, "file"))).await, "own-removed")
}
