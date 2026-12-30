//! Music, audiobooks and videos: the ones in the library, and the ones on a
//! drive that is plugged into the hub. The drive is only read, and guests
//! never see it.

use super::{App, Fields, Owner, Who};
use crate::media::{self, Seats, Track};
use crate::web::{self, Download, Peer, Piece};
use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::Response;
use axum::routing::get;
use liferaft_core::catalog::{Item, Kind};
use liferaft_core::content::Group;
use liferaft_core::own::{HEADROOM, Media};
use minijinja::{Value, context};
use std::sync::{Arc, LazyLock};

/// Places for phones that play something on the private Wi-Fi.
static SEATS: LazyLock<Seats> = LazyLock::new(|| Seats::new(8, 3));

pub fn routes() -> Router<Arc<Owner>> {
    Router::new().route("/media", get(page)).route("/media/drive/{*at}", get(from_drive))
}

/// Something in the library that is played and not read.
pub fn of(i: &Item) -> Option<Media> {
    Media::of(&i.file).filter(|_| i.group == Group::Added && i.kind == Kind::Book)
}

/// Sends it, if there is a place for one more and enough power.
pub fn play(owner: &Owner, peer: Option<Peer>, media: Media, answer: impl FnOnce() -> Response) -> Response {
    web::play(&SEATS, peer, owner.hub.quiet(), media, answer)
}

/// An address for a file on the drive. The slashes between folders stay.
fn address(at: &str) -> String {
    format!("/media/drive/{}", at.split('/').map(web::encode).collect::<Vec<_>>().join("/"))
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let hub = Arc::clone(&owner.hub);
    let look = move || {
        let (library, selection) = (hub.library(), hub.lock().saved.selection.clone());
        let list = |kind: Media| -> Vec<Value> {
            let items = library.catalog.iter().filter(|i| of(i) == Some(kind));
            items
                .map(|i| {
                    context! {
                        id => &i.key, title => &i.title.en, size => web::size(i.bytes), format => i.extension().to_ascii_uppercase(),
                        src => format!("/file/{}", i.key), shared => selection.contains(&i.key),
                    }
                })
                .collect()
        };
        let drive = hub.places.extras.drive.as_deref().map(media::look).unwrap_or_default();
        let track = |t: &Track| {
            context! { title => &t.name, size => web::size(t.bytes), src => address(&t.at), video => t.media == Media::Video }
        };
        let folders: Vec<Value> = drive
            .folders
            .iter()
            .map(|(name, tracks)| context! { name, tracks => tracks.iter().map(track).collect::<Vec<_>>() })
            .collect();
        let total = library.catalog.iter().filter(|i| of(i).is_some()).try_fold(0u64, |n, i| n.checked_add(i.bytes));
        let free = hub.own().and_then(|own| super::own::available(own.folder()));
        context! {
            audio => list(Media::Audio), video => list(Media::Video), folders, more => drive.more,
            media_total => total.map(super::own::space_label),
            remaining => free.map(|n| super::own::space_label(n.saturating_sub(HEADROOM))),
            reserve => web::size(HEADROOM), at_reserve => free.is_some_and(|n| n <= HEADROOM),
        }
    };
    let empty = || context! { audio => (), video => (), folders => (), more => false };
    let found = tokio::task::spawn_blocking(look).await.unwrap_or_else(|_| empty());
    let quiet = owner.hub.quiet();
    let encrypted = owner.certificates.is_some();
    owner.page(Some(&who), "media", "owner/media.html", Some(&q), context! { quiet, encrypted, ..found })
}

async fn from_drive(
    State(owner): App,
    Path(at): Path<String>,
    peer: Option<axum::Extension<Peer>>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    let drive = owner.hub.places.extras.drive.clone();
    let find = move || drive.and_then(|d| media::find(&d, &at).ok());
    let Some((path, media, length)) = tokio::task::spawn_blocking(find).await.ok().flatten() else {
        return web::json(StatusCode::NOT_FOUND, &serde_json::json!({ "why": "gone" }));
    };
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let changed = path.metadata().and_then(|m| m.modified()).ok();
    let changed = changed.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    let about = Download {
        mime: web::mime(&name.to_ascii_lowercase()),
        name,
        length,
        tag: format!("{changed:x}-{length:x}"),
        attach: false,
    };
    let answer = || web::download(&method, &headers, about, |range| vec![Piece::File(path, range)]);
    play(&owner, peer.map(|p| p.0), media, answer)
}
