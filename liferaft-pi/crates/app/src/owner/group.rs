//! Whether everybody is OK: the people whom the hub asks over LoRa, and what
//! they say.

use super::messages::{ago, brief, fate, now, station};
use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::web;
use axum::Router;
use axum::extract::{Form, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use jiff::Timestamp;
use liferaft_core::access::SignedIn;
use liferaft_core::chat::{Care, Person, State as Sent};
use liferaft_core::lang::Lang;
use liferaft_core::radios::{Answer, Ask, Group, InGroup, Link, No, Station};
use liferaft_core::roll::{Key, Stands};
use minijinja::{Value, context};
use std::sync::Arc;

const PAGE: &str = "/messages/group";

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route(PAGE, get(page))
        .route("/messages/group/ask", post(ask))
        .route("/messages/group/stop", post(stop))
        .route("/messages/group/tell", post(tell))
        .route("/messages/group/add", post(add))
        .route("/messages/group/safe", post(safe))
        .route("/messages/group/remove", post(remove))
}

/// Seconds as people say them.
pub(super) fn about(seconds: u64) -> String {
    match seconds.div_ceil(60) {
        0 | 1 => "a minute".into(),
        minutes @ ..60 => format!("{minutes} minutes"),
        minutes if minutes < 90 => "an hour".into(),
        minutes => format!("{} hours", (minutes + 30) / 60),
    }
}

/// What the hub does about somebody who hasn't answered.
fn going_on(p: &InGroup, radio: Option<&Station>, now: Timestamp) -> String {
    let asked = p.member.asked.clone().unwrap_or_default();
    let open = radio.is_some_and(|s| s.link == Link::Open);
    let mut said = Vec::new();
    if let Some(at) = asked.at.filter(|_| asked.arrived > 0) {
        said.push(match asked.arrived {
            1 => format!("The question arrived {}.", ago(at, now)),
            n => format!("The question arrived {n} times, the last time {}.", ago(at, now)),
        });
    }
    match asked.missed {
        0 => {}
        1 => said.push("One try didn't reach them.".into()),
        n => said.push(format!("{n} tries didn't reach them.")),
    }
    match p.next {
        _ if p.going => said.push("The question is on its way.".into()),
        Some(_) if !open => {
            let name = radio.map_or("the radio", |s| s.name.as_str());
            said.push(format!("The hub asks as soon as it is connected to {name}."));
        }
        Some(0) => said.push("They are asked next.".into()),
        Some(s) => said.push(format!("The hub asks again in about {}.", about(s))),
        None if asked.arrived > 0 => said.push("The hub doesn't ask again by itself.".into()),
        None => {}
    }
    said.join(" ")
}

fn shown(p: &InGroup, stations: &[Station], now: Timestamp) -> Value {
    let m = &p.member;
    let radio = stations.iter().find(|s| s.id == m.radio);
    let stands = m.stands();
    let (word, level) = match stands {
        Stands::Trouble => ("Needs help", "bad"),
        Stands::Unclear => ("Wrote something else", "look"),
        Stands::Silent => ("No answer yet", ""),
        Stands::Unreached => ("Not reached yet", "look"),
        Stands::Unasked => ("Not asked yet", ""),
        Stands::Way => ("On the way", "good"),
        Stands::Well => ("OK", "good"),
    };
    let open = !matches!(stands, Stands::Trouble | Stands::Way | Stands::Well);
    let said = m.said.iter().rev().map(|s| context! { text => &s.text, at => brief(s.at, now) });
    context! {
        name => &m.name,
        radio => &m.radio,
        chat => &m.chat,
        by => radio.map(|s| &s.name),
        spanish => m.lang == Lang::Es,
        word,
        level,
        trouble => stands == Stands::Trouble,
        well => stands == Stands::Well,
        since => m.since.filter(|_| m.is.is_some()).map(|at| ago(at, now)),
        marked => m.marked,
        said => said.collect::<Vec<_>>(),
        asking => open.then(|| going_on(p, radio, now)).filter(|s| !s.is_empty()),
    }
}

/// What the owner last told everybody, and who has it.
fn told(group: &Group, now: Timestamp) -> Option<Value> {
    let first = group.told.first()?;
    let of = |p: &InGroup| group.told.iter().find(|m| (&m.radio, &m.chat) == (&p.member.radio, &p.member.chat));
    let who = |p: &InGroup| {
        let state = of(p).map_or("Not sent to them".into(), |m| fate(m, &group.going, now));
        context! { name => &p.member.name, state }
    };
    let there = group.people.iter().filter_map(of).filter(|m| m.state == Sent::Arrived).count();
    // Nobody who got it is in the group any more.
    group.people.iter().find_map(of)?;
    Some(context! {
        text => &first.text,
        at => brief(first.at, now),
        lot => first.lot,
        there,
        left => group.people.len() - there,
        who => group.people.iter().map(who).collect::<Vec<_>>(),
        going => !group.going.is_empty(),
    })
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    owner.group_page(&who, &q, None, ("", "6")).await
}

impl Owner {
    /// The group, with what somebody has begun to write to all of it.
    async fn group_page(&self, who: &SignedIn, q: &Fields, problem: Option<No>, typed: (&str, &str)) -> Response {
        let group = match self.radios.ask_from_page(Ask::Group).await {
            Answer::Group(group) => *group,
            Answer::No { why } => return web::redirect(&format!("/messages?problem={}", why.code())),
            _ => return web::redirect("/messages"),
        };
        let now = now();
        let told = told(&group, now);
        let Group { people, tally, stations, others, room, .. } = group;
        let used: Vec<&Station> = stations.iter().filter(|s| !matches!(s.link, Link::Off | Link::Gone)).collect();
        let named = |id: &str| stations.iter().find(|s| s.id == id).map_or("", |s| s.name.as_str()).to_string();
        let other = |(radio, p): &(String, Person)| {
            let chat = liferaft_core::chat::with_person(&p.id);
            // The name alone, unless there is more than one radio.
            let by = (used.len() > 1).then(|| named(radio));
            context! { at => format!("{radio} {chat}"), name => &p.name, by }
        };
        let site = self.hub.site();
        let answers = &site.content.answers;
        let said = |lang: Lang| {
            let texts = ["group", "ask", "noted-ok", "noted-way", "noted-help"];
            texts.map(|name| answers.say(name, lang, "")).to_vec()
        };
        let start = self.hub.lock().saved.start.clone();
        let more = context! {
            people => people.iter().map(|p| shown(p, &stations, now)).collect::<Vec<_>>(),
            help => tally.help,
            well => tally.well,
            way => tally.way,
            left => tally.people - tally.help - tally.way - tally.well,
            on => tally.on,
            began => tally.began.map(|at| brief(at, now)),
            others => others.iter().map(other).collect::<Vec<_>>(),
            used => used.iter().map(|s| station(s)).collect::<Vec<_>>(),
            said => context! { en => said(Lang::En), es => said(Lang::Es) },
            place => start.map(|s| s.for_a_text()),
            told,
            room,
            text => typed.0,
            care => typed.1,
        };
        self.mesh_page(who, "owner/group.html", q, problem, more)
    }
}

/// The same text for everybody in the group.
async fn tell(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let typed = (field(&fields, "text"), field(&fields, "care"));
    let wrong = |code: &str| Fields::from([("problem".to_string(), code.to_string())]);
    let Some(care) = Care::read(typed.1).filter(|_| genuine(&who, &fields)) else {
        return owner.group_page(&who, &wrong("form"), None, typed).await;
    };
    if field(&fields, "sure") != "1" {
        return owner.group_page(&who, &wrong("sure"), None, typed).await;
    }
    match owner.radios.ask_from_page(Ask::Tell { text: typed.0.into(), care }).await {
        // What was written isn't lost.
        Answer::No { why } => owner.group_page(&who, &Fields::new(), Some(why), typed).await,
        _ => web::redirect("/messages/group?done=told"),
    }
}

/// The person that a form is about.
fn whom(fields: &[(String, String)]) -> Key {
    (field(fields, "radio").into(), field(fields, "chat").into())
}

async fn ask(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/messages/group?problem=form");
    }
    let only = Some(whom(&fields)).filter(|(radio, _)| !radio.is_empty());
    if only.is_none() && field(&fields, "sure") != "1" {
        return web::redirect("/messages/group?problem=sure");
    }
    owner.mesh_change(Ask::AskGroup { only }, PAGE, "/messages/group?done=asked").await
}

async fn stop(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/messages/group?problem=form");
    }
    owner.mesh_change(Ask::StopAsking, PAGE, "/messages/group?done=stopped").await
}

async fn add(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let lang = Lang::from_code(field(&fields, "lang"));
    let Some(lang) = lang.filter(|_| genuine(&who, &fields)) else {
        return web::redirect("/messages/group?problem=form");
    };
    let Some((radio, chat)) = field(&fields, "who").split_once(' ') else {
        return web::redirect(&format!("{PAGE}?problem={}", No::NoChat.code()));
    };
    let ask = Ask::Join { radio: radio.into(), chat: chat.into(), lang };
    owner.mesh_change(ask, PAGE, "/messages/group?done=joined").await
}

async fn safe(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/messages/group?problem=form");
    }
    let (radio, chat) = whom(&fields);
    owner.mesh_change(Ask::Safe { radio, chat }, PAGE, "/messages/group?done=safe").await
}

async fn remove(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/messages/group?problem=form");
    }
    let (radio, chat) = whom(&fields);
    owner.mesh_change(Ask::Leave { radio, chat }, PAGE, "/messages/group?done=left").await
}
