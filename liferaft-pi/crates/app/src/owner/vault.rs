//! The password vault. The hub only stores and hands out the sealed file. It
//! is opened in the owner's browser, by `web/static/vault.js`.

use super::{App, Owner, Who};
use crate::hub::VAULT;
use crate::web;
use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::get;
use liferaft_core::access::same_secret;
use liferaft_core::keep::{self, Found};
use liferaft_core::vault::{self, LARGEST, Refused};
use minijinja::context;
use std::io;
use std::path::PathBuf;
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/vault", get(page))
        .route("/vault/file", get(read).post(save).layer(DefaultBodyLimit::max(LARGEST)))
        .route("/vault/damaged", get(remains))
}

/// Compiling the key function in the browser needs one more permission than
/// other pages have.
const GUARD: &str = "default-src 'none'; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

impl Owner {
    /// The sealed file, as far as the card can read it.
    fn vault(&self) -> io::Result<Found<Vec<u8>>> {
        let found = keep::load(&self.hub.places.state.join(VAULT))?;
        let gone = matches!(found, Found::Nothing) && self.damaged_vault().is_some();
        Ok(if gone { Found::Damaged } else { found })
    }

    /// A damaged vault that was put aside. The newer copy comes first.
    fn damaged_vault(&self) -> Option<PathBuf> {
        ["vault.damaged", ".vault.kdbx.damaged"].map(|n| self.hub.places.state.join(n)).into_iter().find(|p| p.exists())
    }
}

async fn page(State(owner): App, axum::Extension(who): Who) -> Response {
    let found = owner.vault();
    let trouble = match &found {
        Ok(Found::Newest(_) | Found::Nothing) => "",
        Ok(Found::Older(_)) => "older",
        Ok(Found::Damaged) => "damaged",
        Err(_) => "unreadable",
    };
    let sealed = found.ok().and_then(Found::into_option);
    let more = context! {
        version => sealed.as_deref().map(vault::version),
        size => sealed.as_ref().map(|b| web::size(b.len() as u64)),
        trouble,
    };
    let mut r = owner.page(Some(&who), "vault", "owner/vault.html", None, more);
    r.headers_mut().insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(GUARD));
    r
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

async fn read(State(owner): App) -> Response {
    match owner.vault().map(Found::into_option) {
        Ok(Some(bytes)) => say(StatusCode::OK, &vault::version(&bytes), bytes),
        Ok(None) => say(StatusCode::NOT_FOUND, "", vec![]),
        Err(_) => say(StatusCode::SERVICE_UNAVAILABLE, "", vec![]),
    }
}

/// What is left of a damaged vault, in case a program can still read some of it.
async fn remains(State(owner): App) -> Response {
    let Some(mut bytes) = owner.damaged_vault().and_then(|p| std::fs::read(p).ok()) else {
        return say(StatusCode::NOT_FOUND, "", vec![]);
    };
    // The hub's own line in front doesn't belong to it.
    if let Some(end) = bytes.iter().take(200).position(|b| *b == b'\n').filter(|_| bytes.starts_with(b"liferaft-")) {
        bytes.drain(..=end);
    }
    say(StatusCode::OK, "", bytes)
}

/// Takes a new sealed file, if it was made from the one that is here.
async fn save(State(owner): App, axum::Extension(who): Who, headers: HeaderMap, body: Bytes) -> Response {
    let text = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("");
    if !same_secret(text("x-key"), &who.form_key) {
        return say(StatusCode::FORBIDDEN, "", vec![]);
    }
    let based_on = Some(text("x-based-on")).filter(|v| !v.is_empty());
    // One save at a time, so that two of them can't both be the first.
    let _one = owner.hub.lock();
    // Nothing takes the place of a vault that the card may read again later.
    let Ok(found) = owner.vault() else { return say(StatusCode::SERVICE_UNAVAILABLE, "", vec![]) };
    let status = match vault::may_replace(found.into_option().as_deref(), based_on, &body) {
        Ok(()) => match keep::save(&owner.hub.places.state.join(VAULT), &body, true) {
            Ok(()) => return say(StatusCode::OK, &vault::version(&body), vec![]),
            Err(e) => {
                eprintln!("could not save the vault: {e}");
                StatusCode::INSUFFICIENT_STORAGE
            }
        },
        Err(Refused::Changed) => StatusCode::CONFLICT,
        Err(Refused::TooLarge) => StatusCode::PAYLOAD_TOO_LARGE,
        Err(Refused::NotAVault) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
    };
    say(status, "", vec![])
}
