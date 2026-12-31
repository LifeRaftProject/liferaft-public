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

#[tokio::test]
async fn free_books_are_private_and_reject_unknown_downloads_before_network_access() {
    let raft = raft(1);
    let path = "/library/free-books";
    assert!(closed(&raft.see(path, "").await));
    assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let page = text(raft.see("/library/prepare?source=books", &cookie).await).await;
    let asset = format!("{}/free-books.js", crate::web::static_base());
    assert!(page.contains(&asset) && page.contains("Check sizes and space"));
    assert_eq!(raft.get(&asset).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.see(&asset, &cookie).await.status(), StatusCode::OK);
    let get = raft.see(path, &cookie).await;
    assert_eq!(get.headers()[header::CACHE_CONTROL], "no-store");
    let catalog: serde_json::Value = serde_json::from_str(&text(get).await).unwrap();
    let books = catalog["books"].as_array().unwrap();
    assert!(books.iter().any(|b| b["source"] == "Standard Ebooks"));
    assert!(books.iter().any(|b| b["source"] == "Project Gutenberg"));
    assert!(catalog["available"].is_u64());
    assert_eq!(catalog["reserve"], liferaft_core::own::HEADROOM);
    let check = "/library/free-books/check";
    assert_eq!(raft.send("/library/free-books/index", &cookie, &[]).await.status(), StatusCode::FORBIDDEN);
    let save = "/library/free-books/save";
    for route in [check, save] {
        assert_eq!(raft.send(route, &cookie, &[]).await.status(), StatusCode::FORBIDDEN);
        for (id, format) in [("unknown", "epub"), ("pg-84", "invalid"), ("se-pride", "images")] {
            let r = raft.send(route, &cookie, &[("key", &key), ("id", id), ("format", format)]).await;
            assert_eq!(r.status(), StatusCode::BAD_REQUEST);
            assert!(text(r).await.contains("Choose a listed"));
        }
    }
    let mut fields =
        vec![("key", key.as_str()), ("id", "pg-84"), ("format", "epub"), ("bytes", "42"), ("remaining", "42")];
    assert!(text(raft.send(save, &cookie, &fields).await).await.contains("Confirm local rights"));
    fields[4] = ("remaining", "18446744073709551615");
    fields.push(("rights", "yes"));
    assert!(text(raft.send(save, &cookie, &fields).await).await.contains("storage"));
    assert!(!raft.hub.has_file("pg-84-epub.epub"));
}

#[tokio::test]
async fn free_books_recognize_an_owner_supplied_epub_without_selecting_it_for_guests() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let before = raft.hub.lock().saved.selection.clone();
    let name = "se-garden-epub.epub";
    let fields = [("key", key.as_str()), ("title", "Test garden"), ("language", "en")];
    let upload = raft
        .upload_named(
            "/library/own",
            &cookie,
            &fields,
            (name, b"PK\x03\x04fixture application/epub+zip META-INF/container.xml"),
        )
        .await;
    assert_eq!(location(&upload), "/library/own?done=own-added");
    let json = text(raft.see("/library/free-books", &cookie).await).await;
    let catalog: serde_json::Value = serde_json::from_str(&json).unwrap();
    let book = catalog["books"].as_array().unwrap().iter().find(|book| book["id"] == "se-garden").unwrap();
    assert_eq!(book["formats"][0]["exists"], true);
    assert_eq!(book["formats"][0]["name"], name);
    assert_eq!(raft.hub.lock().saved.selection, before);
    assert!(!raft.page("/en/books").await.contains("Test garden"));
}
