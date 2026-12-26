//! The logo where browsers and phones look for it, and what a phone needs to
//! keep one of the two sites on its home screen.
//!
//! The pictures are from the branding package of December 24, 2026 and stay
//! exactly as they are in there.

use crate::web;
use axum::Router;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::get;
use serde_json::{Value, json};

/// The ground of the logo, around it in a phone's browser too.
const TEAL: &str = "#083F42";
const GROUND: &str = "#F6F4EE";

/// Which site a phone keeps. They have different names, so that nobody takes
/// one for the other.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kept {
    Guests,
    Dashboard,
}

/// Browsers and phones ask for these by themselves, under names that never
/// change. They are the same for everybody, also before signing in.
pub fn routes<S: Clone + Send + Sync + 'static>(kept: Kept) -> Router<S> {
    let picture = |name: &'static str| get(async move || web::picture_for_browsers(name));
    Router::new()
        .route("/favicon.ico", picture("brand/favicon.ico"))
        .route("/apple-touch-icon.png", picture("brand/apple-touch-icon.png"))
        .route("/apple-touch-icon-precomposed.png", picture("brand/apple-touch-icon.png"))
        .route("/manifest.webmanifest", get(async move || served(&manifest(kept))))
}

fn served(manifest: &Value) -> Response {
    let mut r = web::json(StatusCode::OK, manifest);
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/manifest+json"));
    r
}

/// The pictures have an address that changes with them, so a phone never
/// shows an old one after an update.
fn manifest(kept: Kept) -> Value {
    let (name, short, display) = match kept {
        // The page has buttons of its own to go back, and phones only open a
        // site as an app if they trust its address.
        Kept::Guests => ("Life Raft guest page", "Life Raft", "browser"),
        Kept::Dashboard => ("Life Raft dashboard", "My Life Raft", "minimal-ui"),
    };
    let base = web::static_base();
    let picture = |purpose: &str, file: &str, side: u32| json!({ "src": format!("{base}/brand/{file}-{side}.png"), "sizes": format!("{side}x{side}"), "type": "image/png", "purpose": purpose });
    let mut icons: Vec<Value> = [("any", "icon"), ("maskable", "maskable")]
        .into_iter()
        .flat_map(|(purpose, file)| [192, 512].map(|side| picture(purpose, file, side)))
        .collect();
    icons.push(json!({ "src": format!("{base}/brand/monochrome.svg"), "sizes": "any", "type": "image/svg+xml", "purpose": "monochrome" }));
    json!({
        "id": "/",
        "name": name,
        "short_name": short,
        "lang": "en",
        "start_url": "/",
        "scope": "/",
        "display": display,
        "background_color": GROUND,
        "theme_color": TEAL,
        "icons": icons,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn built_in(name: &str) -> &'static [u8] {
        web::built_in(name).unwrap_or_else(|| panic!("{name} is missing"))
    }

    /// How wide and high a PNG says it is.
    fn sides(png: &[u8]) -> (u32, u32) {
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        let number = |at: usize| u32::from_be_bytes(png[at..at + 4].try_into().unwrap());
        (number(16), number(20))
    }

    #[test]
    fn a_phone_finds_every_picture_in_its_size() {
        let mut names = vec![];
        for kept in [Kept::Guests, Kept::Dashboard] {
            let m = manifest(kept);
            assert!(m["short_name"].as_str().unwrap().len() <= 12, "a phone cuts longer names");
            assert!((&m["start_url"], &m["scope"]) == (&json!("/"), &json!("/")) && m["theme_color"] == TEAL);
            names.push(m["name"].clone());
            let mut purposes = vec![];
            for icon in m["icons"].as_array().unwrap() {
                let name = icon["src"].as_str().unwrap().strip_prefix(&web::static_base()).unwrap();
                let bytes = built_in(name.trim_start_matches('/'));
                if icon["type"] == "image/png" {
                    let (wide, high) = sides(bytes);
                    assert_eq!(icon["sizes"], format!("{wide}x{high}"), "{name}");
                } else {
                    assert!(std::str::from_utf8(bytes).unwrap().starts_with("<svg "), "{name}");
                }
                purposes.push(icon["purpose"].as_str().unwrap().to_string());
            }
            assert_eq!(purposes, ["any", "any", "maskable", "maskable", "monochrome"]);
        }
        assert_ne!(names[0], names[1]);
        assert_eq!(sides(built_in("brand/apple-touch-icon.png")), (180, 180));
        let ico = built_in("brand/favicon.ico");
        assert_eq!((&ico[..6], ico[6], ico[22]), (&[0, 0, 1, 0, 4, 0][..], 16, 32), "four sizes in one file");
    }

    /// Nobody draws the logo again. A new one comes from a new package, with
    /// its own sums.
    #[test]
    fn the_logo_is_the_one_from_the_package() {
        let package = [
            ("icon.svg", "d91cb4bd76684924444bbe14ded07564af43472f60baffa98e31bde9c1310e03"),
            ("brand/apple-touch-icon.png", "8cd8b662a241e0ec8363ec1c0883d73172f20b161fbf01d7914d189aeaff0d01"),
            ("brand/favicon.ico", "3621d6cadb1bb076e96b93659321ed57294fdd03735874e86237ae4b27e38a31"),
            ("brand/icon-192.png", "ed3df62c42806dc61a211a9813853c8cef9f1e73ff0029e4dde5d1acaba2f5a1"),
            ("brand/icon-512.png", "590a3250baa3c40a8e6f3b3b1655e5eb3126b70120fe762d46fe326f0734077a"),
            ("brand/label-black.svg", "0c2eda94c70f7f570c9a12a9c9af13611f94b25635f9c8e1994beb880ec08196"),
            ("brand/label-color.svg", "65824e1c73bee2745edfda151db5b142ab13b89d2de73ad1af84b8aa22489495"),
            ("brand/logo-dark.svg", "fcf12b5f414601a6209fcd804ef4999e8e635b8ef2d460c8694ed484bf4a9559"),
            ("brand/logo-light.svg", "4ea37642ef218d3316fe150aaea5dd35b397a69fdad2a1772446e45d77152a41"),
            ("brand/maskable-192.png", "67c54c0f8a3fb6c09b34f83238ad5a1da41fa09a3b795a06bfc0db9c807e3e0b"),
            ("brand/maskable-512.png", "9ff316108cf567a88e73f04aa741232d690f44df462f9ae3bc7ffe6fe2f482ae"),
            ("brand/monochrome.svg", "fb976c61fd312573b4b29c95b71eb028991b38a829eefece613c5f03199a5306"),
        ];
        for (name, sum) in package {
            assert_eq!(liferaft_core::hex(&Sha256::digest(built_in(name))), sum, "{name}");
        }
        assert_eq!(web::names_in("brand").len() + 1, package.len(), "every picture is in the list above");
    }
}
