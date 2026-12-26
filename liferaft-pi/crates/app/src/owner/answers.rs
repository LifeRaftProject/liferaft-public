//! What the hub says over LoRa by itself. The owner turns it on here, and can
//! read every text beforehand.

use super::messages::station;
use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::web;
use axum::Router;
use axum::extract::{Form, Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use liferaft_core::answers::{Answer as Texts, numbered};
use liferaft_core::chat::{self, Kind, Person, Reach};
use liferaft_core::lang::Lang;
use liferaft_core::radios::{Answer, Ask, People, Whom};
use minijinja::{Value, context};
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new().route("/messages/{radio}/answers", get(page).post(answer)).route("/messages/{radio}/warn", post(warn))
}

/// What people can send, and what comes back.
fn shown(texts: &Texts) -> Value {
    let of = |lang: Lang| {
        let words: Vec<String> = texts.words.get(lang).iter().map(|w| format!("?{w}")).collect();
        context! { first => &words[0], all => words.join("  "), texts => numbered(texts.texts(lang).to_vec()) }
    };
    context! { en => of(Lang::En), es => of(Lang::Es) }
}

async fn page(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Query(q): Query<Fields>,
) -> Response {
    let People { station: s, people } = match owner.radios.ask_from_page(Ask::People { radio }).await {
        Answer::People(people) => *people,
        Answer::No { why } => return web::redirect(&format!("/messages?problem={}", why.code())),
        _ => return web::redirect("/messages"),
    };
    let mut people: Vec<&Person> = people.iter().filter(|p| p.kind == Kind::Person && p.reach == Reach::Yes).collect();
    people.sort_by_key(|p| !p.favorite);
    let mut people: Vec<(String, &str)> = people.iter().map(|p| (chat::with_person(&p.id), p.name.as_str())).collect();
    // Somebody who can't be reached right now is still the one.
    if let Some(warned) = s.warns.as_ref().filter(|w| people.iter().all(|p| p.0 != w.whom.chat)) {
        people.insert(0, (warned.whom.chat.clone(), &warned.name));
    }
    let site = owner.hub.site();
    let answers = &site.content.answers;
    let more = context! {
        s => station(&s),
        people => people.iter().map(|(chat, name)| context! { chat, name => *name }).collect::<Vec<_>>(),
        chosen => s.warns.as_ref().map(|w| context! {
            chat => &w.whom.chat, name => &w.name, lang => w.whom.lang.code(), battery => w.whom.battery,
        }),
        list => shown(&answers.list),
        answers => answers.answers.iter().map(shown).collect::<Vec<_>>(),
        guests => format!("{}en/ask", owner.guest_link),
    };
    owner.mesh_page(&who, "owner/answers.html", &q, None, more)
}

async fn answer(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/messages/{}/answers", web::encode(&radio));
    if !genuine(&who, &fields) {
        return web::redirect(&format!("{page}?problem=form"));
    }
    let on = field(&fields, "on") == "1";
    let good = format!("{page}?done={}", if on { "answering" } else { "quiet" });
    owner.mesh_change(Ask::Answers { radio, on }, &page, &good).await
}

async fn warn(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/messages/{}/answers", web::encode(&radio));
    let lang = Lang::from_code(field(&fields, "lang"));
    let Some(lang) = lang.filter(|_| genuine(&who, &fields)) else {
        return web::redirect(&format!("{page}?problem=form"));
    };
    let chat = field(&fields, "chat");
    let whom = Whom { chat: chat.into(), lang, battery: field(&fields, "battery") == "1" };
    let whom = (!chat.is_empty()).then_some(whom);
    let good = format!("{page}?done={}", if whom.is_some() { "warned" } else { "unwarned" });
    owner.mesh_change(Ask::Warn { radio, whom }, &page, &good).await
}
