//! Checklists for the household: what can't wait, what can, and who says so.
//!
//! These pages are the same for everybody and hold nothing personal, so they
//! open and print without the passphrase of the Incident Desk. Who does what,
//! notes and lists of one's own stay in the sealed notebook there.

use super::{App, Owner, Who};
use crate::web;
use axum::Router;
use axum::extract::{Path, State};
use axum::response::Response;
use axum::routing::get;
use liferaft_core::checklists::{Checklist, Kind, Origin, Step};
use liferaft_core::content::Content;
use liferaft_core::lang::Lang;
use minijinja::{Value, context};
use std::collections::BTreeMap;
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new().route("/checklists", get(all)).route("/checklists/{id}", get(one))
}

/// The three parts of a list. The desk's script uses the same codes and names.
const PARTS: [(&str, &str); 3] = [("now", "Do now"), ("next", "Do next"), ("later", "Later")];

/// What the pages are called that a step can lead to.
const PLACES: [(&str, &str); 8] = [
    ("/", "Home"),
    ("/hub", "Hub"),
    ("/map", "Street map"),
    ("/messages", "Messages"),
    ("/messages/group", "Your group"),
    ("/mode", "Mode"),
    ("/notices", "Notices"),
    ("/supplies", "Supplies"),
];

/// A time that somebody can keep in mind.
fn span(minutes: u32) -> String {
    match minutes {
        n if n.is_multiple_of(60) => format!("{} hour{}", n / 60, if n == 60 { "" } else { "s" }),
        n => format!("{n} minutes"),
    }
}

fn step(owner: &Owner, content: &Content, step: &Step) -> Value {
    let to = step.to.as_deref().unwrap_or("");
    let to = if matches!(to, "/supplies" | "desk/supplies") && owner.hub.inventory.manual().is_none() {
        ""
    } else {
        to
    };
    let (href, place) = match to.split_once('/') {
        None => (String::new(), String::new()),
        Some(("guide", id)) => (
            format!("{}en/guide/{id}", owner.guest_link),
            content.page(id).map_or_else(String::new, |p| format!("Guide: {}", p.title.en)),
        ),
        Some(("list", id)) => (
            format!("/checklists/{id}"),
            content.checklists.get(id).map_or_else(String::new, |l| format!("List: {}", l.title)),
        ),
        Some(("desk", _)) if owner.hub.incident.active().is_none() => (String::new(), String::new()),
        Some(("desk", tab)) => (format!("/incident#{tab}"), "Incident Desk".to_owned()),
        Some(_) => {
            let name = PLACES.iter().find(|(path, _)| *path == to).map_or("Open", |(_, name)| name);
            (to.to_owned(), name.to_owned())
        }
    };
    context! {
        id => &step.id,
        text => &step.text,
        within => step.by.map(span),
        after => step.at.map(span),
        by => step.by,
        at => step.at,
        to,
        href,
        place,
    }
}

/// The three parts of a list, with its steps numbered through.
fn parts(owner: &Owner, content: &Content, list: &Checklist) -> Vec<Value> {
    let mut number = 0;
    let one = |(code, name): (&str, &str)| {
        let steps = list.parts().into_iter().find(|(c, _)| *c == code).map_or(&[][..], |(_, steps)| steps);
        let steps: Vec<Value> = steps
            .iter()
            .map(|s| {
                number += 1;
                context! { number, ..step(owner, content, s) }
            })
            .collect();
        context! { code, name, steps }
    };
    PARTS.map(one).into()
}

/// Every source of a list, with the numbers of the steps that rest on it.
fn sources(content: &Content, list: &Checklist) -> Vec<Value> {
    // Title and address, in the order in which they come up.
    let mut found: Vec<(String, String)> = Vec::new();
    let mut steps: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (i, step) in list.steps().enumerate() {
        for origin in step.origins() {
            let these: Vec<(String, String)> = match origin {
                Origin::Pages(id, pages) => {
                    let title = content.document(id).map_or(id, |d| &d.en);
                    pages.iter().map(|p| (format!("{title}, page {p}"), format!("/file/{id}-en#page={p}"))).collect()
                }
                // Its address would lead nowhere without internet.
                Origin::Online(id) => {
                    let title = content.online.iter().find(|o| o.id == id).map_or(id, |o| &o.title.en);
                    vec![(title.to_owned(), String::new())]
                }
                Origin::Manual => vec![("The manual of your device".into(), String::new())],
            };
            for source in these {
                let at = found.iter().position(|f| *f == source).unwrap_or_else(|| {
                    found.push(source);
                    found.len() - 1
                });
                steps.entry(at).or_default().push(i + 1);
            }
        }
    }
    let one = |(at, (title, href)): (usize, (String, String))| {
        context! { title, href, steps => steps.remove(&at).unwrap_or_default() }
    };
    found.into_iter().enumerate().map(one).collect()
}

/// The day the steps were compared with their sources, as people write it.
fn checked(content: &Content) -> String {
    let day = &content.checklists.checked;
    day.parse().map_or_else(|_| day.clone(), |d| web::day(d, Lang::En))
}

/// All lists for the script of the Incident Desk.
pub fn for_the_desk(owner: &Owner, content: &Content) -> Vec<Value> {
    let lists = content.checklists.lists.iter();
    lists
        .map(|l| {
            let kind = match l.kind {
                Kind::During => "during",
                Kind::Before => "before",
                Kind::After => "after",
            };
            context! { id => &l.id, title => &l.title, lead => &l.lead, kind, incident => &l.incident, parts => parts(owner, content, l) }
        })
        .collect()
}

async fn all(State(owner): App, axum::Extension(who): Who) -> Response {
    let site = owner.hub.site();
    let lists = &site.content.checklists.lists;
    let group = |kind: Kind, name: &str| {
        let lists: Vec<Value> = lists
            .iter()
            .filter(|l| l.kind == kind)
            .map(|l| context! { id => &l.id, icon => &l.icon, title => &l.title, lead => &l.lead, count => l.steps().count() })
            .collect();
        context! { name, lists }
    };
    let groups = [
        group(Kind::During, "When something happens"),
        group(Kind::Before, "Getting ready"),
        group(Kind::After, "Afterwards"),
    ];
    let more = context! { groups => Vec::from(groups), checked => checked(&site.content) };
    owner.page(Some(&who), "checklists", "owner/checklists.html", None, more)
}

async fn one(State(owner): App, axum::Extension(who): Who, Path(id): Path<String>) -> Response {
    let site = owner.hub.site();
    let content = &site.content;
    let Some(list) = content.checklists.get(&id) else {
        return web::redirect("/checklists");
    };
    let more = context! {
        id => &list.id,
        title => &list.title,
        lead => &list.lead,
        icon_name => &list.icon,
        parts => parts(&owner, content, list),
        total => list.steps().count(),
        sources => sources(content, list),
        checked => checked(content),
        printed => web::moment(jiff::Timestamp::now(), Lang::En),
    };
    owner.page(Some(&who), "checklists", "owner/checklist.html", None, more)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_said_in_plain_words() {
        assert_eq!(span(15), "15 minutes");
        assert_eq!(span(60), "1 hour");
        assert_eq!(span(90), "90 minutes");
        assert_eq!(span(240), "4 hours");
    }

    #[test]
    fn every_place_has_a_name() {
        let content = crate::web::content(None).unwrap();
        for list in &content.checklists.lists {
            for to in list.steps().filter_map(|s| s.to.as_deref()).filter(|to| to.starts_with('/')) {
                assert!(PLACES.iter().any(|(path, _)| *path == to), "{}: {to}", list.id);
            }
        }
    }
}
