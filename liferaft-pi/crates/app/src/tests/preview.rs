//! Run preview shelf preparation without starting a listener.
use super::*;
use crate::{Args, parts};

fn open(raft: &Raft, name: &str, options: &[&str]) -> Hub {
    let at = |path: &str| raft.dir.path().join(path);
    let state = at(name);
    let share = state.join("share");
    std::fs::create_dir_all(&share).unwrap();
    let folders = Folders {
        documents: at("docs"),
        books: None,
        archives: None,
        maps: Some(at("maps")),
        apps: Some(at("apps")),
        own: Some(state.join("own")),
    };
    let texts = Texts::by(&share, town).unwrap();
    let places = Places { state, share, text: at("text"), extras: Extras::default() };
    let args = Args::from(options.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    parts::preview_hub(&args, texts, folders, places, raft.hub.line.clone()).unwrap()
}

fn shelf_keys(hub: &Hub) -> shelf::Selection {
    // Require an actual current manifest, not an empty fallback on an error.
    let store = Store::new(&hub.places.share, shelf::Place::Point);
    store.current().unwrap().manifest.items.into_iter().map(|i| i.item.key).collect()
}

async fn guest_status(hub: &Hub, path: &str) -> StatusCode {
    let share = &hub.places.share;
    let guest = Guest::new(Texts::by(share, town).unwrap(), share.clone(), "localhost:8090".into());
    let side = Side { names: vec!["localhost".into()], home: "http://localhost:8090/".into(), books: None };
    let request = Request::get(path).header("host", "localhost:8090").body(Body::empty()).unwrap();
    guest::router(Arc::new(guest), Arc::new(side)).oneshot(request).await.unwrap().status()
}

#[tokio::test]
async fn first_preview_is_private_and_preserves_later_choices() {
    let raft = raft(1);
    let card = shelf_keys(&raft.hub);
    assert!(card.contains("water-en") && card.contains("map-ohio-region"));
    assert!(!card.contains("cert-en"));
    let hub = open(&raft, "preview", &[]);
    for key in ["water-en", "cert-en", "map-ohio-region", &curated_key(&raft)] {
        assert!(hub.library().catalog.get(key).is_some());
    }
    assert!(shelf_keys(&hub).is_empty());
    assert!(hub.lock().saved.selection.is_empty());
    for path in ["/file/water-en", "/file/cert-en", "/file/app-meshtastic", "/en/doc/water-en"] {
        assert_eq!(guest_status(&hub, path).await, StatusCode::NOT_FOUND, "{path}");
    }
    assert_eq!(guest_status(&hub, "/en/map").await, StatusCode::SEE_OTHER);
    assert_eq!(guest_status(&hub, "/en/").await, StatusCode::OK);
    let chosen: shelf::Selection = ["cert-en".to_owned()].into();
    hub.publish(chosen.clone()).unwrap();
    drop(hub);
    let again = open(&raft, "preview", &[]);
    assert_eq!(shelf_keys(&again), chosen);
    assert_eq!(again.lock().saved.selection, chosen);
    assert_eq!(guest_status(&again, "/file/cert-en").await, StatusCode::OK);
    assert_eq!(guest_status(&again, "/file/water-en").await, StatusCode::NOT_FOUND);
    again.publish(Default::default()).unwrap();
    drop(again);
    assert!(shelf_keys(&open(&raft, "preview", &[])).is_empty());
    assert_eq!(shelf_keys(&raft.hub), card);
}

#[test]
fn explicit_preview_opt_in_survives_reopening() {
    let raft = raft(1);
    let hub = open(&raft, "opt-in", &["--radios", "1", "--share-all"]);
    let all: shelf::Selection = hub.library().catalog.iter().map(|i| i.key.clone()).collect();
    assert!(all.contains("cert-en") && all.contains(&curated_key(&raft)));
    assert_eq!(shelf_keys(&hub), all);
    drop(hub);
    assert_eq!(shelf_keys(&open(&raft, "opt-in", &[])), all);
    assert!(shelf_keys(&open(&raft, "value", &["--books", "--share-all"])).is_empty());
    assert!(shelf_keys(&open(&raft, "unknown", &["--unknown", "--books", "--share-all"])).is_empty());
}

#[test]
fn ambiguous_preview_arguments_never_opt_in() {
    let raft = raft(1);
    // Args::value looks up option names anywhere, even inside another option's value.
    let cases: [(&str, &[&str]); 4] = [
        ("documents", &["--books", "--documents", "--share-all", "--text", "text", "--state", "state"]),
        ("radios", &["--radios", "--books", "--share-all"]),
        ("books", &["--books", "--share-all"]),
        ("trailing", &["--share-all", "--books", "--unknown"]),
    ];
    let private = cases.map(|(name, options)| shelf_keys(&open(&raft, name, options)).is_empty());
    assert_eq!(private, [true; 4]);

    let explicit = open(&raft, "explicit", &["--books", "./--name", "--share-all"]);
    assert!(shelf_keys(&explicit).contains("cert-en"));
}
