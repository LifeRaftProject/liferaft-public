//! The household's checklists, on the dashboard and in the Incident Desk.

use super::*;

#[tokio::test]
async fn every_checklist_opens_and_leads_somewhere() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let index = text(raft.see("/checklists", &cookie).await).await;
    let lists = &SITE.content.checklists.lists;
    assert_eq!(lists.len(), 11);
    for list in lists {
        let path = format!("/checklists/{}", list.id);
        assert!(links(&index).contains(&path) && words(&index).contains(&list.title), "{path}");
        let html = text(raft.see(&path, &cookie).await).await;
        let page = words(&html);
        assert!(!page.contains("undefined") && !page.contains("none"), "{path}");
        for step in list.steps() {
            // Once to tick, and once more on paper.
            assert_eq!(page.matches(&step.text).count(), 2, "{path}: {}", step.text);
            assert!(html.contains(&format!("value=\"{}\"", step.id)), "{path}: {}", step.id);
        }
        for link in links(&html) {
            let to = link.split('#').next().unwrap();
            if let Some(guide) = to.strip_prefix("http://192.168.51.1:8090") {
                assert_eq!(raft.get(guide).await.status(), StatusCode::OK, "{path} leads to {link}");
            } else if to.starts_with('/') && !to.starts_with("/static/") && !to.starts_with("/file/") {
                assert_eq!(raft.see(to, &cookie).await.status(), StatusCode::OK, "{path} leads to {link}");
            }
        }
        // Each source says which steps rest on it.
        let sources = html.split("id=\"sources\"").nth(1).unwrap().split("</details>").next().unwrap();
        assert!(sources.contains(": step"), "{path}");
    }
    assert_eq!(location(&raft.see("/checklists/zombies", &cookie).await), "/checklists");
}

#[tokio::test]
async fn times_and_boxes_stand_on_the_paper_too() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let html = text(raft.see("/checklists/power-outage", &cookie).await).await;
    let paper = html.split("only-paper list-paper").nth(1).unwrap().split("</section>").next().unwrap();
    let steps = SITE.content.checklists.get("power-outage").unwrap().steps().count();
    assert_eq!(paper.matches("class=\"tick\"").count(), steps);
    assert!(paper.contains("After 4 hours."), "{paper}");
    assert!(words(paper).contains("What officials tell you at the moment always comes first."));
}

#[tokio::test]
async fn the_incident_desk_gets_the_same_lists() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    enable_incident(&raft, &cookie, &key).await;
    let html = text(raft.see("/incident", &cookie).await).await;
    let data = html.split("id=\"lists\">").nth(1).unwrap().split("</script>").next().unwrap();
    let lists: serde_json::Value = serde_json::from_str(data).unwrap();
    let lists = lists.as_array().unwrap();
    assert_eq!(lists.len(), SITE.content.checklists.lists.len());
    for (sent, list) in lists.iter().zip(&SITE.content.checklists.lists) {
        assert_eq!(sent["id"], list.id);
        assert_eq!(sent["title"], list.title);
        let parts = sent["parts"].as_array().unwrap();
        assert_eq!(parts.iter().map(|p| p["code"].as_str().unwrap()).collect::<Vec<_>>(), ["now", "next", "later"]);
        let ids = parts.iter().flat_map(|p| p["steps"].as_array().unwrap()).map(|s| s["id"].as_str().unwrap());
        assert!(ids.eq(list.steps().map(|s| s.id.as_str())), "{}", list.id);
    }
}

#[tokio::test]
async fn checklists_are_only_for_the_household() {
    let raft = raft(1);
    for path in ["/checklists", "/checklists/pets"] {
        assert!(closed(&raft.see(path, "").await), "{path}");
        assert_ne!(raft.get(path).await.status(), StatusCode::OK, "{path}");
    }
    let guests = raft.page("/en/").await + &raft.page("/en/save").await;
    assert!(!guests.contains("checklists"));
}
