//! The phone apps for LoRa radios, as the pages show them.

use crate::web;
use liferaft_core::catalog::{Item, Kind, version};
use liferaft_core::content::Content;
use liferaft_core::lang::Lang;
use minijinja::{Value, context};

/// The apps among some files, each with what people need to know about it.
pub fn list<'a>(content: &Content, items: impl Iterator<Item = &'a Item>, lang: Lang) -> Vec<Value> {
    let files: Vec<&Item> = items.filter(|i| i.kind == Kind::App).collect();
    let one = |a: &liferaft_core::content::PhoneApp| {
        let file = files.iter().find(|i| i.id == a.id)?;
        Some(context! {
            id => &a.id,
            key => liferaft_core::catalog::app_family(&file.key),
            name => &a.name,
            radio => a.radio.get(lang),
            version => version(&file.file, &a.prefix),
            size => web::size(file.bytes),
            android => &a.android,
            iphone => &a.iphone,
            maker => &a.maker,
            terms => a.terms.get(lang),
            from => &file.source_url,
            license => &a.license,
            owner => &a.owner,
            steps => if lang == Lang::En { &a.steps.en } else { &a.steps.es },
        })
    };
    content.apps.list.iter().filter_map(one).collect()
}
