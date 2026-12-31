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
use liferaft_core::own::{About, Check, Coming, HEADROOM, PIECE, Refused, file_name};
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

// Display only. Bind the measurement to the actual owner directory, never
// the state volume that the upload guard may use as a fallback.
pub(super) fn available(folder: &std::path::Path) -> Option<u64> {
    use rustix::fs::{Mode, OFlags, fstatvfs, open};
    let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let dir = open(folder, flags, Mode::empty()).ok()?;
    let stat = fstatvfs(&dir).ok()?;
    stat.f_bavail.checked_mul(stat.f_frsize)
}

// The general size formatter rounds even zero up to 1 KB. Keep small
// amounts exact and make larger rounded figures explicit.
pub(super) fn space_label(bytes: u64) -> String {
    match bytes {
        1 => "1 byte".into(),
        0..=99_999 => format!("{bytes} bytes"),
        _ => format!("about {}", web::size(bytes)),
    }
}

#[cfg(test)]
#[test]
fn small_file_budgets_never_round_up_to_one_kilobyte() {
    for (free, expected) in [
        (0, "0 bytes"),
        (HEADROOM, "0 bytes"),
        (HEADROOM + 1, "1 byte"),
        (HEADROOM + 999, "999 bytes"),
        (HEADROOM + 2_000_000, "about 2.0 MB"),
    ] {
        assert_eq!(space_label(free.saturating_sub(HEADROOM)), expected);
    }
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
                size => web::size(i.bytes), bytes => i.bytes,
                href => match super::media::of(i) {
                    Some(_) => Some(format!("/media#{}", i.key)),
                    None => (i.kind != Kind::Archive).then(|| format!("/file/{}", i.key)),
                },
                shared => selection.contains(&i.key),
            }
        };
        let coming = |c: Coming| {
            context! { id => c.id, name => c.name, checksum => c.expected.is_some(), have => web::size(c.have), size => web::size(c.size) }
        };
        let own = hub.own().ok_or(Refused::Save)?;
        let free = available(own.folder());
        Ok(context! {
            files => library.catalog.iter().filter(|i| i.group == Group::Added).map(file).collect::<Vec<_>>(),
            coming => own.unfinished().into_iter().map(coming).collect::<Vec<_>>(),
            room => free.map(|n| space_label(n.saturating_sub(HEADROOM))),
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

fn expected(fields: &[(String, String)]) -> Result<Option<[u8; 32]>, Refused> {
    let mut values = fields.iter().filter(|(name, _)| name == "sha256").map(|(_, value)| value.as_str());
    let value = values.next().unwrap_or_default();
    if values.next().is_some() {
        return Err(Refused::Digest);
    }
    if value.is_empty() {
        return Ok(None);
    }
    if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(Refused::Digest);
    }
    liferaft_core::unhex(value).and_then(|v| v.try_into().ok()).map(Some).ok_or(Refused::Digest)
}

/// The library form has at most four distinct text fields and one final file.
/// Limit each text field as chunks arrive, before accumulating or decoding it.
/// Multipart framing and part headers are parsed separately by Axum.
async fn receive_library(
    mut form: Multipart,
    who: &super::SignedIn,
    to: &std::path::Path,
    room: u64,
) -> Result<Vec<(String, String)>, &'static str> {
    use tokio::io::AsyncWriteExt;

    let mut words: Vec<(String, String)> = Vec::new();
    while let Some(mut part) = form.next_field().await.map_err(|_| "upload")? {
        let name = part.name().ok_or("upload")?;
        if let Some(filename) = part.file_name() {
            if name != "file" || filename.is_empty() || filename.len() > 4096 {
                return Err("upload");
            }
            if !genuine(who, &words) {
                return Err("form");
            }
            expected(&words).map_err(|why| why.code())?;
            words.push((name.to_owned(), filename.to_owned()));
            let mut file = tokio::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(to)
                .await
                .map_err(|_| "save")?;
            let mut remaining = room;
            while let Some(chunk) = part.chunk().await.map_err(|_| "upload")? {
                remaining = remaining.checked_sub(chunk.len() as u64).ok_or("too-large")?;
                file.write_all(&chunk).await.map_err(|_| "save")?;
            }
            file.flush().await.map_err(|_| "save")?;
            drop(part);
            if form.next_field().await.map_err(|_| "upload")?.is_some() {
                return Err("upload");
            }
            return Ok(words);
        }
        if !matches!(name, "key" | "title" | "language" | "sha256") {
            return Err("upload");
        }
        let bad = if name == "sha256" { "own-digest" } else { "upload" };
        if words.len() >= 4 || words.iter().any(|(seen, _)| seen == name) {
            return Err(bad);
        }
        let limit = if name == "sha256" { 64 } else { 4096 };
        let name = name.to_owned();
        let mut text = Vec::new();
        while let Some(chunk) = part.chunk().await.map_err(|_| "upload")? {
            if chunk.len() > limit - text.len() {
                return Err(bad);
            }
            text.extend_from_slice(&chunk);
        }
        words.push((name, String::from_utf8(text).map_err(|_| bad)?));
    }
    Err("upload")
}

/// A whole file from a browser that doesn't run the script.
async fn whole(State(owner): App, axum::Extension(who): Who, form: Multipart) -> Response {
    let id = format!("whole-{}", liferaft_core::hex(&liferaft_core::random::<16>()));
    let start = with_hub(&owner, move |hub| {
        let folder = hub.own().ok_or(Refused::Save)?.waiting().map_err(|_| Refused::Save)?;
        Ok((folder.join(id), hub.room().saturating_sub(HEADROOM)))
    });
    let (to, room) = match start.await {
        Ok(x) => x,
        Err(why) => return back(Err(why), ""),
    };
    let words = match receive_library(form, &who, &to, room).await {
        Ok(words) => words,
        Err(why) => {
            let _ = tokio::fs::remove_file(&to).await;
            let why = if why == "too-large" { Refused::Room.code() } else { why };
            return web::redirect(&format!("/library/own?problem={why}"));
        }
    };
    let checksum = match expected(&words) {
        Ok(value) => value,
        Err(why) => {
            let _ = tokio::fs::remove_file(&to).await;
            return back(Err(why), "");
        }
    };
    let from = to.clone();
    let take = move |hub: &Hub| {
        let name = file_name(field(&words, "file"))?;
        if hub.has_file(&name) {
            return Err(Refused::Taken);
        }
        let about = About::new(field(&words, "title"), field(&words, "language"), &name, now());
        let check = checksum
            .map(|digest| Check::read(std::fs::File::open(&from).map_err(|_| Refused::Read)?, digest))
            .transpose()?;
        hub.change_own(|own| {
            if let Some(check) = check {
                check.confirm(&from)?;
            }
            own.check_address(&name)?;
            own.take(&from, &name, about)
        })
    };
    let done = with_hub(&owner, take).await;
    let _ = tokio::fs::remove_file(&to).await;
    back(done, if checksum.is_some() { "own-checked" } else { "own-added" })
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

pub(super) fn old_page() -> Response {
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
        let coming = hub.begin_own(get("name"), size, get("title"), get("language"), expected(&fields)?)?;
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
    let finish = move |hub: &Hub| {
        let pending = {
            let own = hub.own().ok_or(Refused::Save)?;
            let coming = own.complete(&id)?;
            if hub.has_file(&coming.name) {
                return Err(Refused::Taken);
            }
            if let Some(digest) = coming.expected {
                let path = own.waiting().map_err(|_| Refused::Save)?.join(&id);
                Some((std::fs::File::open(path).map_err(|_| Refused::Read)?, digest))
            } else {
                None
            }
        };
        // Large archives must not block unrelated owner actions while hashing.
        let check = pending.map(|(file, digest)| Check::read(file, digest)).transpose()?;
        let checked = check.is_some();
        let name = hub.change_own(|own| {
            own.check_address(&own.complete(&id)?.name)?;
            own.finish_checked(&id, check)
        })?;
        Ok(if checked { json!({ "name": name, "checked": true }) } else { json!({ "name": name }) })
    };
    tell(with_hub(&owner, finish).await)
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
