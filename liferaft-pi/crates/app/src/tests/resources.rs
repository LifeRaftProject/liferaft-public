use super::*;

#[tokio::test]
async fn prepare_resources_is_private_and_follows_local_changes() {
    let raft = raft(1);
    let path = "/library/prepare";
    assert!(closed(&raft.see(path, "").await));
    assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    assert!(links(&text(raft.see("/library", &cookie).await).await).contains(&path.to_string()));
    let selection = raft.hub.lock().saved.selection.clone();
    let shelf = raft.dir.path().join("share/current/shelf.json");
    let before = std::fs::read(&shelf).unwrap();
    let response = raft.see(path, &cookie).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let menu = text(response).await;
    for choice in ["maps", "kiwix", "kolibri", "notes"] {
        assert!(links(&menu).contains(&format!("{path}?source={choice}")));
        let page = text(raft.see(&format!("{path}?source={choice}"), &cookie).await).await;
        assert!(page.contains("Updates are manual"));
        assert!(!page.contains("href=\"http"));
        match choice {
            "maps" => assert!(page.contains("Place index detected") && page.contains("/setup/plans")),
            "kiwix" => assert!(page.contains("No ZIM archives") && page.contains("/library/own")),
            "kolibri" => assert!(page.contains("Open Kolibri separately")),
            _ => assert!(page.contains("Export a PDF")),
        }
    }
    let mut zim = vec![7; 9000];
    zim[..4].copy_from_slice(b"ZIM\x04");
    zim[72..80].copy_from_slice(&(9000u64 - 16).to_le_bytes());
    let response = raft.upload_named("/library/own", &cookie, &[("key", &key)], ("atlas.zim", &zim)).await;
    assert_eq!(location(&response), "/library/own?done=own-added");
    let page = text(raft.see("/library/prepare?source=kiwix", &cookie).await).await;
    assert!(page.contains("atlas.zim") && page.contains("Outside guest selection"));
    assert!(!raft.page("/en/books").await.contains("atlas"));
    std::fs::remove_file(raft.dir.path().join("text/map-ohio-region.txt")).unwrap();
    let page = text(raft.see("/library/prepare?source=maps", &cookie).await).await;
    assert!(page.contains("Place index missing") && !page.contains("Place index detected"));
    assert_eq!(raft.hub.lock().saved.selection, selection);
    assert_eq!(std::fs::read(shelf).unwrap(), before);
}

#[tokio::test]
async fn book_picker_is_an_owner_only_local_preview_with_no_change_to_sharing() {
    let raft = raft(1);
    let path = "/library/prepare?source=books";
    assert!(closed(&raft.see(path, "").await));
    assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let saved = raft.hub.lock().saved.selection.clone();
    let shelf = raft.dir.path().join("share/current/shelf.json");
    let before = std::fs::read(&shelf).unwrap();
    let menu = text(raft.see("/library/prepare", &cookie).await).await;
    assert!(links(&menu).contains(&path.to_string()));
    let response = raft.see(path, &cookie).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let page = text(response).await;
    assert!(page.contains("node liferaft-depot/preview-books.js --topic education --language en &lt; pg_catalog.csv"));
    assert!(page.contains("12 MiB compressed, 48 MiB unpacked and 150,000 records"));
    assert!(page.contains("CSV rights and formats are unknown") && page.contains("Shell history can retain"));
    assert!(page.contains("All words must match within each field"));
    let asset = format!("{}/book-picker.js", crate::web::static_base());
    assert!(page.contains(&asset) && page.contains("Nothing is imported or shared"));
    assert_eq!(raft.get(&asset).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.see(&asset, &cookie).await.status(), StatusCode::OK);
    for label in ["Title or author", "Subject or shelf", "Language code", "Listed format", "Stop if unclear"] {
        assert!(page.contains(label));
    }
    for link in ["/library/own", "/share", "/library/prepare?source=kiwix", "/library/prepare?source=kolibri"] {
        assert!(links(&page).contains(&link.to_string()));
    }
    assert!(!page.contains("href=\"http") && !page.contains("src=\"http"));
    assert_eq!(raft.hub.lock().saved.selection, saved);
    assert_eq!(std::fs::read(shelf).unwrap(), before);
}
