//! Music and videos, from the owner's upload to a guest's phone.

use super::*;

#[tokio::test]
async fn music_is_private_until_it_is_shared() {
    let raft = raft(2);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", &key[..]);
    let song: Vec<u8> = b"ID3\x04".iter().copied().chain((0..9000u32).map(|n| n as u8)).collect();
    let fields = [k, ("title", "Rainy <day>"), ("language", "en")];
    let r = raft.upload_named("/library/own", &cookie, &fields, ("Rainy day.mp3", &song)).await;
    assert_eq!(location(&r), "/library/own?done=own-added");
    let r = raft.upload_named("/library/own", &cookie, &[k], ("Film.mp4", b"\0\0\0\x20ftypisom and so on")).await;
    assert_eq!(location(&r), "/library/own?done=own-added");

    let page = text(raft.see("/media", &cookie).await).await;
    assert!(page.contains("src=\"/file/media-rainy-day\"") && page.contains("Rainy &lt;day&gt;"), "{page}");
    assert!(page.contains("<video") && words(&page).contains("private"), "{page}");
    assert!(text(raft.see("/library?q=rainy", &cookie).await).await.contains("/media#media-rainy-day"));
    assert!(closed(&raft.see("/media", "").await));

    // Guests know nothing of it yet.
    assert!(!raft.page("/en/").await.contains("/en/media"));
    assert_eq!(raft.get("/file/media-rainy-day").await.status(), 404);
    assert!(raft.page("/en/media").await.contains("Nothing to play is shared"));

    raft.share_also("media-rainy-day", &cookie, &key).await;
    let home = raft.page("/es/").await;
    assert!(home.contains("href=\"/es/media\"") && !home.contains("href=\"/es/books\""), "music isn't a book");
    let page = raft.page("/es/media").await;
    assert!(page.contains("<audio") && !page.contains("<video"));
    assert_eq!(location(&raft.get("/en/doc/media-rainy-day").await), "/en/media#media-rainy-day");
    assert!(!raft.page("/en/books").await.contains("Rainy"));

    // A phone can jump to any place in it.
    let ask = Request::get("/file/media-rainy-day").header("host", "192.168.50.1").header("range", "bytes=100-199");
    let r = raft.ask(ask.body(Body::empty()).unwrap()).await;
    assert_eq!(
        (r.status(), &r.headers()[header::CONTENT_TYPE]),
        (StatusCode::PARTIAL_CONTENT, &"audio/mpeg".parse().unwrap())
    );
    assert_eq!(r.into_body().collect().await.unwrap().to_bytes(), song[100..200]);
    let policy = raft.get("/en/media").await.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().to_string();
    assert!(policy.contains("media-src 'self'") && !policy.contains("unsafe"), "{policy}");

    // Short of power, only the guides go on.
    raft.send("/hub/saver", &cookie, &[k, ("saver", "on")]).await;
    raft.later(5);
    for r in [raft.get("/file/media-rainy-day").await, raft.see("/file/media-film", &cookie).await] {
        assert_eq!(r.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert!(text(r).await.contains("power"));
    }
    assert!(raft.page("/en/media").await.contains("saving power"));
    assert_eq!(raft.get("/file/water-en").await.status(), 200);

    let r = raft.send("/library/own/remove", &cookie, &[k, ("file", "Rainy day.mp3"), ("sure", "1")]).await;
    assert_eq!(location(&r), "/library/own?done=own-removed");
    assert_eq!(raft.get("/file/media-rainy-day").await.status(), 404);
}

#[tokio::test]
async fn only_so_many_phones_play_a_video_at_once() {
    let raft = raft(2);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let mut film = vec![7; 3 << 20];
    film[4..8].copy_from_slice(b"ftyp");
    raft.upload_named("/library/own", &cookie, &[("key", &key)], ("Film.mp4", &film)).await;
    raft.share_also("media-film", &cookie, &key).await;
    let watch = async |n: u8| {
        let app = raft.guest.clone().layer(axum::Extension(Peer([192, 168, 50, n].into())));
        let ask = Request::get("/file/media-film").header("host", "192.168.50.1").body(Body::empty()).unwrap();
        app.oneshot(ask).await.unwrap()
    };
    let (one, two) = (watch(11).await, watch(12).await);
    assert_eq!(
        (one.status(), two.status(), watch(11).await.status()),
        (StatusCode::OK, StatusCode::OK, StatusCode::OK)
    );
    assert_eq!(watch(13).await.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(raft.get("/file/water-en").await.status(), 200, "the guides have no such limit");
    drop(one);
    assert_eq!(watch(13).await.status(), StatusCode::OK);
}

#[tokio::test]
async fn lesson_inventory_survives_paused_playback_without_offering_a_player() {
    let raft = raft(1);
    assert!(closed(&raft.see("/media", "").await));
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let view = async || {
        let response = raft.see("/media", &cookie).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        text(response).await
    };
    let empty = view().await;
    assert!(empty.contains("There is nothing to play yet") && empty.contains("Check a lesson offline"));
    let file = b"\0\0\0\x20ftypisom fictional";
    for (name, title) in [("shapes.mp4", "Shapes <unit>"), ("counting.m4a", "Counting")] {
        let added = raft.upload_named("/library/own", &cookie, &[k, ("title", title)], (name, file)).await;
        assert_eq!(location(&added), "/library/own?done=own-added");
    }
    raft.share_also("media-counting", &cookie, &key).await;
    let shelf = raft.dir.path().join("share/current/shelf.json");
    let snapshot = || (raft.hub.lock().saved.selection.clone(), std::fs::read(&shelf).unwrap());
    let before = snapshot();
    let page = view().await;
    assert!(page.contains("<video controls") && page.contains("<audio controls"));
    assert!(page.contains("Playback on a learner’s device is unverified"));
    assert!(page.contains("/library/prepare?source=kolibri") && page.contains("cannot run interactive courses"));
    assert!(page.contains("permission to share") && page.contains("href=\"/share\""));
    assert_eq!(snapshot(), before);
    raft.send("/hub/saver", &cookie, &[k, ("saver", "on")]).await;
    raft.later(5);
    let paused = view().await;
    assert!(paused.contains("Wait until playback is available"));
    assert!(!paused.contains("<video") && !paused.contains("<audio") && !paused.contains("src=\"/file/"));
    assert!(!paused.contains("There is nothing to play yet"));
    for html in [&page, &paused] {
        assert!(html.contains("id=\"media-shapes\"") && html.contains("Shapes &lt;unit&gt;"));
        let size = crate::web::size(file.len() as u64);
        assert!(html.contains(&format!("MP4 · {size} · private")));
        assert!(html.contains(&format!("M4A · {size} · selected for guests")));
    }
    assert_eq!(raft.see("/file/media-shapes", &cookie).await.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(raft.get("/file/media-shapes").await.status(), StatusCode::NOT_FOUND);
    let guest = raft.page("/en/media").await;
    assert!(!guest.contains("Shapes") && !guest.contains("Check a lesson offline"));
    assert_eq!(snapshot(), before);
}

#[tokio::test]
async fn owner_sees_scanned_media_separately_from_new_file_space() {
    use liferaft_core::own::About;
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let page = async || {
        let response = raft.see("/media", &cookie).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        text(response).await
    };
    assert!(page().await.contains("Library media · 0 bytes"));
    let folder = raft.dir.path().join("own");
    std::fs::create_dir_all(&folder).unwrap();
    raft.hub
        .change_own(|own| {
            for (name, count) in [("Unit.mp4", 2400), ("Story.mp3", 1100), ("Text.pdf", 600)] {
                std::fs::write(folder.join(name), vec![0; count]).unwrap();
                own.describe(name, About::new(name, "en", name, 1))?;
            }
            Ok(())
        })
        .unwrap();
    let html = page().await;
    assert!(html.contains("Library media · 3500 bytes"));
    assert!(html.contains("excluding USB") && html.contains("href=\"/library/own\""));
    let free = raft.hub.room();
    assert!(html.contains("Room for new files") && html.contains("after the 1.0 GB reserve"));
    if free <= liferaft_core::own::HEADROOM {
        assert!(html.contains("Room for new files · 0 bytes") && html.contains("Review saved files"));
    }
    assert_eq!(html.contains("Add a file to the memory card"), free > liferaft_core::own::HEADROOM);
    let guest = raft.page("/en/media").await;
    assert!(!guest.contains("Room for new files") && !guest.contains("Unit.mp4"));
}

#[tokio::test]
async fn missing_media_directory_never_borrows_state_space() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let page = async || text(raft.see("/media", &cookie).await).await;
    let folder = raft.dir.path().join("own");
    std::fs::create_dir_all(&folder).unwrap();
    let parked = raft.dir.path().join("parked");
    let before = page().await;
    std::fs::rename(&folder, &parked).unwrap();
    let fallback = raft.hub.room();
    let missing = page().await;
    assert!(!folder.exists());
    std::fs::write(&folder, b"fixture").unwrap();
    let wrong_kind = text(raft.see("/library/own", &cookie).await).await;
    std::fs::rename(&folder, raft.dir.path().join("inert")).unwrap();
    std::fs::rename(&parked, &folder).unwrap();
    let restored = page().await;
    assert!(missing.contains("No free space confirmed"), "state fallback: {fallback} bytes");
    assert!(!missing.contains("Room for new files") && !missing.contains("Add a file to the memory card"));
    assert!(missing.contains("Check file storage"));
    assert!(wrong_kind.contains("No free space confirmed") && !wrong_kind.contains("Room for new files"));
    assert!(text(raft.see("/library/own", &cookie).await).await.contains("Room for new files"));
    for html in [before, restored] {
        assert!(html.contains("Room for new files"));
        assert_eq!(html.contains("Add a file to the memory card"), fallback > liferaft_core::own::HEADROOM);
    }
}
