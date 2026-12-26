//! The plain text files in `content/`, read and checked as one set.
//!
//! A wrong phone number or a missing translation is a safety problem, so a set
//! with a broken link, a blank sentence or steps in only one language is
//! refused as a whole rather than shown in part.

use crate::answers::Answers;
use crate::checklists::Checklists;
use crate::lang::{Both, Lang};
use crate::locale::{Locale, dial};
use crate::ready::Ready;
use crate::supplies::Advised;
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Group {
    Essentials,
    Maps,
    More,
    Languages,
    Archives,
    Books,
    /// Phone apps.
    Apps,
    /// Whatever the owner has added.
    Added,
}

impl Group {
    pub const ALL: [Group; 8] = [
        Group::Essentials,
        Group::Maps,
        Group::More,
        Group::Added,
        Group::Languages,
        Group::Archives,
        Group::Books,
        Group::Apps,
    ];
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DocumentTitle {
    pub id: String,
    pub en: String,
    pub es: String,
    pub group: Group,
    /// Maps, forms and tables. Their words are searched, but the text view is
    /// not offered because the numbers in it could be read out of order.
    #[serde(default)]
    pub picture: bool,
    /// Belongs to the maps, wherever else it is.
    #[serde(default)]
    pub map: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Area {
    pub id: String,
    pub en: String,
    pub es: String,
    pub documents: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hazard {
    pub en: String,
    pub es: String,
    pub page_en: u32,
    pub page_es: Option<u32>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Library {
    /// The day the documents were collected, shown so readers can judge age.
    pub collected: String,
    #[serde(rename = "document")]
    pub documents: Vec<DocumentTitle>,
    #[serde(rename = "area")]
    pub areas: Vec<Area>,
    #[serde(rename = "hazard")]
    pub hazards: Vec<Hazard>,
    /// Document ids for the pack people save to a phone.
    pub pack: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Steps {
    pub en: Vec<String>,
    pub es: Vec<String>,
}

impl Steps {
    pub fn get(&self, lang: Lang) -> &[String] {
        match lang {
            Lang::En => &self.en,
            Lang::Es => &self.es,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Section {
    pub heading: Both,
    pub steps: Steps,
    /// Marks danger, not decoration.
    #[serde(default)]
    pub warn: bool,
    pub sources: Vec<Evidence>,
    /// A calculator that helps with these steps, or "beat" for the CPR beat.
    pub tool: Option<String>,
    /// Another guide that goes on from here.
    pub guide: Option<String>,
    /// Radio channels or stations, each with its frequency in MHz.
    #[serde(default)]
    pub channels: Vec<(String, String)>,
    /// The country that this is for, if it isn't right everywhere.
    pub only: Option<String>,
    /// Drawings under some of the steps.
    #[serde(default)]
    pub pictures: Vec<Picture>,
}

/// A drawing under one step. It's in web/static/pictures, and `alt` says what
/// it shows, for somebody who can't see it.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Picture {
    /// The step's number, from 1.
    pub step: usize,
    pub name: String,
    pub alt: Both,
}

/// The pages some steps come from: in a saved document, or online.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Evidence {
    pub document: Option<String>,
    /// PDF pages in the English edition.
    #[serde(default)]
    pub en: Vec<u32>,
    /// PDF pages in the Spanish edition. Empty if there is none.
    #[serde(default)]
    pub es: Vec<u32>,
    pub online: Option<String>,
}

/// A page that is not saved on the device.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Online {
    pub id: String,
    pub title: Both,
    pub url: String,
    /// The same page in Spanish. Without one, readers are told it's in English.
    pub url_es: Option<String>,
    /// The day somebody compared the steps with it.
    pub read: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GuidePage {
    pub id: String,
    pub icon: String,
    pub title: Both,
    pub note: Both,
    pub lead: Both,
    /// One line further down on the home page, not a big button at its top.
    #[serde(default)]
    pub further_down: bool,
    #[serde(default)]
    pub contacts: Vec<String>,
    #[serde(rename = "section")]
    pub sections: Vec<Section>,
}

#[derive(Clone, Debug, serde::Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contact {
    pub id: String,
    /// Empty in the file if the owner has to say it.
    #[serde(default)]
    pub number: String,
    /// Which of the owner's numbers belongs here, such as "fire". Without one,
    /// the contact isn't there.
    #[serde(skip_serializing)]
    pub fill: Option<String>,
    /// The country that this is for, if it isn't right everywhere.
    #[serde(skip_serializing)]
    pub only: Option<String>,
    pub en: String,
    pub es: String,
    /// What to know before calling, such as the hours or what to do first.
    pub note: Option<Both>,
    #[serde(default)]
    pub urgent: bool,
    /// Only makes sense near the owner's home.
    #[serde(default)]
    pub local: bool,
    pub source: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Place {
    pub en: String,
    pub es: String,
    pub address: String,
    pub number: String,
}

#[derive(Clone, Debug, serde::Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RadioStation {
    pub en: String,
    pub es: String,
    pub frequency: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contacts {
    pub checked: String,
    #[serde(rename = "contact")]
    pub contacts: Vec<Contact>,
    #[serde(rename = "place", default)]
    pub places: Vec<Place>,
    #[serde(rename = "radio", default)]
    pub radios: Vec<RadioStation>,
}

impl Contacts {
    /// What guests get to see. Away from home that is only what counts
    /// everywhere.
    pub fn shown(&self, away: bool) -> Contacts {
        let mut shown = self.clone();
        if away {
            shown.contacts.retain(|c| !c.local);
            shown.places.clear();
            shown.radios.clear();
        }
        shown
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ArchiveTitle {
    #[serde(rename = "match")]
    pub prefix: String,
    pub en: String,
    pub es: String,
    pub language: String,
}

/// An app that connects a phone to a LoRa radio.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhoneApp {
    pub id: String,
    /// How its file name starts. The rest is the version.
    #[serde(rename = "match")]
    pub prefix: String,
    pub name: String,
    /// Which radios it is for.
    pub radio: Both,
    /// The oldest software it works with.
    pub android: String,
    pub iphone: String,
    /// Who the App Store names, because other apps there sound alike.
    pub maker: String,
    /// Where the file is from, with `{version}` for its version.
    pub from: String,
    /// What people may do with it. The address follows.
    pub terms: Both,
    /// The file with the whole license, if there is one.
    pub license: Option<String>,
    /// For the dashboard: whether guests may get it.
    pub owner: String,
    pub steps: Steps,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Apps {
    /// The day somebody compared the steps with the makers' pages.
    pub checked: String,
    #[serde(rename = "app")]
    pub list: Vec<PhoneApp>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Source {
    pub id: String,
    pub lang: String,
    pub publisher: String,
    pub url: String,
}

/// Every sentence and list the screens are built from.
#[derive(Clone, Debug)]
pub struct Content {
    pub library: Library,
    pub pages: Vec<GuidePage>,
    pub online: Vec<Online>,
    pub contacts: Contacts,
    pub archives: Vec<ArchiveTitle>,
    pub synonyms: Vec<Vec<String>>,
    pub sources: Vec<Source>,
    /// Ready-made notices for the owner to pick from.
    pub notices: Vec<Ready>,
    pub apps: Apps,
    pub supplies: Supplies,
    /// What to do first, for the household.
    pub checklists: Checklists,
    /// What goes back to somebody who asks by radio.
    pub answers: Answers,
    /// Words on buttons and headings, by key.
    pub strings: BTreeMap<String, Both>,
    pub region: Region,
    /// How things are written and measured here.
    pub locale: Locale,
    /// The countries that some of the texts are for, in this set of files.
    pub packs: BTreeSet<String>,
}

/// Where the content is about, for the map and the sun.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Region {
    /// Not in the texts for the whole world. Then the rest only says where an
    /// empty map begins, and nothing is reckoned from it.
    pub known: bool,
    pub lat: f64,
    pub lon: f64,
    /// What the setup would ask the owner. Only a set that is about one place
    /// knows it already, and then there is no setup.
    pub usual: Option<Locale>,
    /// Whether the computer that made the card can set a new password.
    pub helper: bool,
    pub name: Both,
    pub example: Both,
    pub source: Both,
    /// What people there call their trains, such as the name of a company. The
    /// search on the map takes that for "station".
    #[serde(default)]
    pub trains: Vec<String>,
}

impl Region {
    /// What somebody typed into the search on the map, with "station" in the
    /// place of what people there call their trains.
    pub fn typed(&self, text: &str) -> String {
        let trains = |word: &str| self.trains.iter().any(|t| t.eq_ignore_ascii_case(word));
        let words = text.split_whitespace().map(|w| if trains(w) { "station" } else { w });
        words.collect::<Vec<_>>().join(" ")
    }
}

/// What to keep at home, and who says so.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Supplies {
    pub source: Evidence,
    /// Sentences for the dashboard: what the source is called, that the water
    /// is reckoned as it says, for how many days things should last, that
    /// they should be at home, and how often to look at the dates.
    pub title: String,
    pub water: String,
    pub days: String,
    pub home: String,
    pub dates: String,
    #[serde(rename = "supply")]
    pub list: Vec<Advised>,
}

/// The files that make up a content set.
pub const FILES: [&str; 13] = [
    "library.toml",
    "pages.toml",
    "contacts.toml",
    "notices.toml",
    "apps.toml",
    "supplies.toml",
    "checklists.toml",
    "answers.toml",
    "archives.toml",
    "synonyms.toml",
    "sources.json",
    "strings.toml",
    "place.toml",
];

/// Leaves out what is only for other countries. What is for this one stands in
/// for the general text with the same name.
fn here<T>(all: &mut Vec<T>, packs: &[String], only: impl Fn(&T) -> &Option<String>, name: impl Fn(&T) -> &str) {
    all.retain(|one| only(one).as_ref().is_none_or(|country| packs.contains(country)));
    let own: BTreeSet<String> = all.iter().filter(|a| only(a).is_some()).map(|a| name(a).to_string()).collect();
    all.retain(|one| only(one).is_some() || !own.contains(name(one)));
}

impl Content {
    /// Reads a full set. `read` returns the text of one file by name, from a
    /// folder or from inside the program. `chosen` is what the owner has said
    /// in the setup.
    pub fn load(read: &dyn Fn(&str) -> Option<String>, chosen: Option<&Locale>) -> Result<Content, String> {
        fn toml<T: serde::de::DeserializeOwned>(
            name: &str,
            read: &dyn Fn(&str) -> Option<String>,
        ) -> Result<T, String> {
            let text = read(name).ok_or_else(|| format!("{name} is missing"))?;
            toml::from_str(&text).map_err(|e| format!("{name}: {e}"))
        }
        let region: Region = toml("place.toml", read)?;
        let locale = chosen.or(region.usual.as_ref()).cloned().unwrap_or_default();
        let read: &dyn Fn(&str) -> Option<String> = &|name| read(name).map(|text| locale.numbers.fill(&text));
        #[derive(Deserialize)]
        struct Pages {
            online: Vec<Online>,
            page: Vec<GuidePage>,
        }
        #[derive(Deserialize)]
        struct Archives {
            archive: Vec<ArchiveTitle>,
        }
        #[derive(Deserialize)]
        struct Synonyms {
            groups: Vec<Vec<String>>,
        }
        #[derive(Deserialize)]
        struct Notices {
            notice: Vec<Ready>,
        }
        let sources = read("sources.json").ok_or("sources.json is missing")?;
        let pages: Pages = toml("pages.toml", read)?;
        let mut content = Content {
            library: toml("library.toml", read)?,
            pages: pages.page,
            online: pages.online,
            contacts: toml("contacts.toml", read)?,
            archives: toml::<Archives>("archives.toml", read)?.archive,
            synonyms: toml::<Synonyms>("synonyms.toml", read)?.groups,
            sources: serde_json::from_str(&sources).map_err(|e| format!("sources.json: {e}"))?,
            notices: toml::<Notices>("notices.toml", read)?.notice,
            apps: toml("apps.toml", read)?,
            supplies: toml("supplies.toml", read)?,
            checklists: toml("checklists.toml", read)?,
            answers: toml("answers.toml", read)?,
            strings: toml("strings.toml", read)?,
            region,
            locale: locale.clone(),
            packs: BTreeSet::new(),
        };
        content.settle();
        let problems = content.problems();
        if problems.is_empty() { Ok(content) } else { Err(problems.join("; ")) }
    }

    /// Keeps the texts for the countries that the owner has chosen, and puts in
    /// the owner's phone numbers.
    fn settle(&mut self) {
        let packs = &self.locale.packs;
        let only = |of: &Option<String>| of.clone();
        self.packs = self.pages.iter().flat_map(|p| &p.sections).filter_map(|s| only(&s.only)).collect();
        self.packs.extend(self.contacts.contacts.iter().filter_map(|c| only(&c.only)));
        self.packs.extend(self.notices.iter().filter_map(|n| only(&n.only)));
        self.packs.extend(self.answers.answers.iter().filter_map(|a| only(&a.only)));
        self.packs.extend(self.checklists.steps().filter_map(|s| only(&s.only)));

        self.pages.iter_mut().for_each(|p| here(&mut p.sections, packs, |s| &s.only, |s| &s.heading.en));
        here(&mut self.notices, packs, |n| &n.only, |n| &n.id);
        here(&mut self.answers.answers, packs, |a| &a.only, |a| &a.id);
        self.checklists.parts_mut().for_each(|steps| here(steps, packs, |s| &s.only, |s| &s.id));

        let all: BTreeSet<String> = self.contacts.contacts.iter().map(|c| c.id.clone()).collect();
        here(&mut self.contacts.contacts, packs, |c| &c.only, |c| &c.id);
        let numbers = &self.locale.numbers;
        self.contacts.contacts.retain_mut(|c| {
            let Some((name, number)) = c.fill.as_ref().and_then(|f| numbers.all().into_iter().find(|(n, _)| n == f))
            else {
                return true;
            };
            c.number = number.into();
            // One that is the same for everything stands there once.
            !number.is_empty() && (name == "emergency" || number != numbers.emergency)
        });
        // Nothing asks for a number that isn't there. A name that was never in
        // the file stays, so that it is noticed as a mistake.
        let left: BTreeSet<&str> = self.contacts.contacts.iter().map(|c| c.id.as_str()).collect();
        let there = |id: &String| left.contains(id.as_str()) || !all.contains(id);
        self.pages.iter_mut().for_each(|p| p.contacts.retain(there));
        self.answers.answers.iter_mut().for_each(|a| a.numbers.retain(there));
        self.answers.answers.iter_mut().filter(|a| a.contacts).for_each(|a| a.add(&self.contacts));
    }

    /// Whom to call first.
    pub fn urgent(&self) -> Option<&Contact> {
        self.contacts.contacts.iter().find(|c| c.urgent)
    }

    pub fn document(&self, id: &str) -> Option<&DocumentTitle> {
        self.library.documents.iter().find(|d| d.id == id)
    }

    pub fn page(&self, id: &str) -> Option<&GuidePage> {
        self.pages.iter().find(|p| p.id == id)
    }

    pub fn contact(&self, id: &str) -> Option<&Contact> {
        self.contacts.contacts.iter().find(|c| c.id == id)
    }

    pub fn app(&self, id: &str) -> Option<&PhoneApp> {
        self.apps.list.iter().find(|a| a.id == id)
    }

    fn problems(&self) -> Vec<String> {
        let mut out = Vec::new();
        let mut ids = BTreeSet::new();
        for d in &self.library.documents {
            if !is_id(&d.id) {
                out.push(format!("document id {:?} may only use a-z, 0-9 and -", d.id));
            }
            if !ids.insert(d.id.as_str()) {
                out.push(format!("document {} is listed twice", d.id));
            }
            if d.en.trim().is_empty() || d.es.trim().is_empty() {
                out.push(format!("document {} needs both titles", d.id));
            }
        }
        let mut link = |place: String, id: &str| {
            if !ids.contains(id) {
                out.push(format!("{place} names {id}, which is not in library.toml"));
            }
        };
        for a in &self.library.areas {
            a.documents.iter().for_each(|d| link(format!("area {}", a.id), d));
        }
        self.library.pack.iter().for_each(|d| link("the phone pack".into(), d));
        for s in &self.sources {
            link("sources.json".into(), &s.id);
        }
        for p in &self.pages {
            for s in &p.sections {
                s.sources.iter().filter_map(|e| e.document.as_ref()).for_each(|id| link(format!("page {}", p.id), id));
            }
        }
        for c in &self.contacts.contacts {
            if let Some(id) = &c.source {
                link(format!("contact {}", c.id), id);
            }
        }
        self.supplies.source.document.iter().for_each(|id| link("supplies.toml".into(), id));
        for n in &self.notices {
            n.sources.iter().filter_map(|e| e.document.as_ref()).for_each(|id| link(format!("notice {}", n.id), id));
        }
        for a in &self.answers.answers {
            a.sources.iter().filter_map(|e| e.document.as_ref()).for_each(|id| link(format!("answer {}", a.id), id));
        }
        let named = |e: &Evidence| match (&e.document, &e.online) {
            (Some(_), None) => !e.en.is_empty() && !e.en.contains(&0) && !e.es.contains(&0),
            (None, Some(id)) => self.online.iter().any(|o| o.id == *id),
            _ => false,
        };
        let contact_ids: BTreeSet<&str> = self.contacts.contacts.iter().map(|c| c.id.as_str()).collect();
        for p in &self.pages {
            if !is_id(&p.id) {
                out.push(format!("page id {:?} may only use a-z, 0-9 and -", p.id));
            }
            if p.title.is_blank() || p.note.is_blank() || p.lead.is_blank() {
                out.push(format!("page {} has a blank sentence", p.id));
            }
            for c in &p.contacts {
                if !contact_ids.contains(c.as_str()) {
                    out.push(format!("page {} names contact {c}, which is not in contacts.toml", p.id));
                }
            }
            for s in &p.sections {
                let (en, es) = (&s.steps.en, &s.steps.es);
                if en.is_empty() || en.len() != es.len() || en.iter().chain(es).any(|t| t.trim().is_empty()) {
                    out.push(format!("page {}, {:?}: every step needs both languages", p.id, s.heading.en));
                }
                if s.sources.is_empty() || !s.sources.iter().all(named) {
                    out.push(format!("page {}, {:?}: say which page the steps come from", p.id, s.heading.en));
                }
                if s.guide.as_ref().is_some_and(|id| self.page(id).is_none()) {
                    out.push(format!("page {}, {:?}: there is no such guide to go on with", p.id, s.heading.en));
                }
                if s.pictures.iter().any(|d| d.step == 0 || d.step > en.len() || !is_id(&d.name) || d.alt.is_blank()) {
                    out.push(format!(
                        "page {}, {:?}: a drawing needs a step, a name and words in both languages",
                        p.id, s.heading.en
                    ));
                }
                let mhz = |text: &str| text.parse::<f64>().is_ok_and(|n| (0.1..6000.0).contains(&n));
                if s.channels.iter().any(|(name, at)| name.trim().is_empty() || !mhz(at)) {
                    out.push(format!("page {}, {:?}: a channel needs a name and its MHz", p.id, s.heading.en));
                }
            }
        }
        for c in &self.contacts.contacts {
            if dial(&c.number).as_ref() != Some(&c.number) {
                out.push(format!("contact {} has a number that can't be dialed: {}", c.id, c.number));
            }
            if c.note.as_ref().is_some_and(Both::is_blank) {
                out.push(format!("contact {}: write the note in both languages", c.id));
            }
        }
        let mut ready = BTreeSet::new();
        for n in &self.notices {
            if !is_id(&n.id) || !ready.insert(n.id.as_str()) {
                out.push(format!("notice {:?} needs an id of its own, with only a-z, 0-9 and -", n.id));
            }
            if let Some(problem) = n.problem() {
                out.push(format!("notice {}: {problem}", n.id));
            }
            if !n.sources.iter().all(named) {
                out.push(format!("notice {}: say which page its advice comes from", n.id));
            }
        }
        for a in &self.apps.list {
            if !is_id(&a.id) || a.prefix.is_empty() {
                out.push(format!(
                    "app {:?} needs an id with only a-z, 0-9 and -, and the start of its file name",
                    a.id
                ));
            }
            let (en, es) = (&a.steps.en, &a.steps.es);
            let steps = !en.is_empty() && en.len() == es.len() && en.iter().chain(es).all(|t| !t.trim().is_empty());
            if !steps || a.radio.is_blank() || a.terms.is_blank() {
                out.push(format!("app {}: every sentence and every step needs both languages", a.id));
            }
        }
        for a in self.answers.answers.iter().filter(|a| !a.sources.iter().all(named)) {
            out.push(format!("answer {}: say which page it comes from", a.id));
        }
        out.extend(self.answers.problems(&self.pages, &self.contacts, &self.locale.numbers));
        out.extend(self.checklists.problems(self));
        let s = &self.supplies;
        if !named(&s.source) || [&s.title, &s.water, &s.days, &s.home, &s.dates].iter().any(|t| t.trim().is_empty()) {
            out.push("supplies.toml: say where the list comes from".into());
        }
        let r = &self.region;
        if r.usual.as_ref().is_some_and(|usual| usual.clone().checked() != *usual) {
            out.push("place.toml: nobody knows this country, time zone, radio region or number".into());
        }
        if !(-85.0..=85.0).contains(&r.lat) || !(-180.0..=180.0).contains(&r.lon) {
            out.push("place.toml: that is nowhere".into());
        }
        if [&r.name, &r.example, &r.source].iter().any(|b| b.is_blank()) {
            out.push("place.toml needs both languages".into());
        }
        for (key, text) in &self.strings {
            if text.is_blank() {
                out.push(format!("strings.toml: {key} is blank in one language"));
            }
        }
        out
    }
}

/// Ids become file names and web addresses, so they stay plain.
pub fn is_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::locale::{Country, Numbers};
    use std::path::{Path, PathBuf};

    /// One of the real content files: those of this project, or of another set
    /// if `LIFERAFT_CONTENT` says where it is, as for the program.
    fn file(name: &str) -> Option<String> {
        let usual = || Path::new(env!("CARGO_MANIFEST_DIR")).join("../../content");
        let folder = std::env::var_os("LIFERAFT_CONTENT").map_or_else(usual, PathBuf::from);
        std::fs::read_to_string(folder.join(name)).ok()
    }

    /// As an owner in the United States sees them.
    pub fn real() -> Content {
        Content::load(&file, Some(&usual("US"))).expect("content files are valid")
    }

    pub fn edited(changed: &str, from: &str, to: &str) -> Result<Content, String> {
        let read = |name: &str| {
            let text = file(name)?;
            if name != changed {
                return Some(text);
            }
            assert!(text.contains(from), "{changed} no longer contains {from:?}");
            Some(text.replacen(from, to, 1))
        };
        Content::load(&read, Some(&usual("US")))
    }

    #[test]
    fn the_shipped_content_is_complete() {
        let c = real();
        for id in ["water", "power", "medical", "firstaid", "radio"] {
            assert!(c.page(id).is_some_and(|p| !p.sections.is_empty()), "{id}");
        }
        assert_eq!(c.page("water").unwrap().sections.len(), 4);
        assert!(["water", "food"].iter().all(|id| c.library.documents.iter().any(|d| d.id == *id)));
        assert_eq!(c.urgent().unwrap().number, "911");
        // Every language used by a source is one we can name.
        assert!(c.sources.iter().all(|s| crate::lang::doc_lang(&s.lang).is_some()));
    }

    #[test]
    fn broken_content_is_refused() {
        let e = edited("pages.toml", "document = \"water\"", "document = \"watre\"").unwrap_err();
        assert!(e.contains("watre"), "{e}");
        let e = edited("pages.toml", "    \"Let it cool. Store it in a clean container with a cover.\",\n", "")
            .unwrap_err();
        assert!(e.contains("both languages"), "{e}");
        // Advice without a source never ships.
        let e = edited("pages.toml", "{ document = \"water\", en = [1], es = [1] }", "{ document = \"water\" }")
            .unwrap_err();
        assert!(e.contains("which page"), "{e}");
        let e = edited("pages.toml", "online = \"cdc-advisories\"", "online = \"somewhere\"").unwrap_err();
        assert!(e.contains("which page"), "{e}");
        let e = edited("pages.toml", "guide = \"cpr\"", "guide = \"crp\"").unwrap_err();
        assert!(e.contains("no such guide"), "{e}");
        let e = edited("pages.toml", "\"467.5875\"", "\"467,5875\"").unwrap_err();
        assert!(e.contains("its MHz"), "{e}");
        let mut c = real();
        let poison = c.contacts.contacts.iter_mut().find(|c| c.id == "poison").unwrap();
        poison.note = Some(Both { en: "Free".into(), es: " ".into() });
        assert_eq!(c.problems(), ["contact poison: write the note in both languages"]);
        let e = edited("library.toml", "id = \"food\"", "id = \"water\"").unwrap_err();
        assert!(e.contains("twice"), "{e}");
        let e = edited("notices.toml", "id = \"food-here\"", "id = \"water-here\"").unwrap_err();
        assert!(e.contains("of its own"), "{e}");
        let e = edited("notices.toml", "document = \"water\", en = [1]", "document = \"water\", en = []").unwrap_err();
        assert!(e.contains("which page"), "{e}");
        assert!(Content::load(&|_| None, None).unwrap_err().contains("missing"));
    }

    /// A whole set of made-up files, as short as it can be.
    fn small(name: &str) -> Option<String> {
        let real = |name: &str| file(name);
        Some(match name {
            "library.toml" => "collected = '2026-12-25'\ndocument = []\narea = []\nhazard = []\npack = []".into(),
            "sources.json" => "[]".into(),
            "archives.toml" => "archive = []".into(),
            "synonyms.toml" => "groups = []".into(),
            "apps.toml" => "checked = '2026-12-25'\napp = []".into(),
            "strings.toml" => "call = { en = 'Call {emergency}', es = 'Llame al {emergencia}' }".into(),
            "place.toml" => r#"
                known = false
                lat = 0
                lon = 0
                helper = false
                name = { en = "the middle of the map", es = "el centro del mapa" }
                example = { en = "Main Street", es = "Calle Mayor" }
                source = { en = "The radio", es = "La radio" }"#
                .into(),
            "supplies.toml" => r#"
                source = { online = "kit" }
                title = "a"
                water = "b"
                days = "c"
                home = "d"
                dates = "e"
                supply = []"#
                .into(),
            "pages.toml" => r#"
                [[online]]
                id = "kit"
                title = { en = "A", es = "A" }
                url = "https://example.org/"
                read = "2026-12-25"

                [[page]]
                id = "medical"
                icon = "medical"
                title = { en = "A", es = "A" }
                note = { en = "A", es = "A" }
                lead = { en = "Call {ambulance}.", es = "Llame al {ambulancia}." }
                contacts = ["emergency", "fire", "poison"]

                [[page.section]]
                heading = { en = "Calling", es = "A" }
                sources = [{ online = "kit" }]
                steps = { en = ["Say where you are."], es = ["A"] }

                [[page.section]]
                heading = { en = "Calling", es = "A" }
                only = "US"
                sources = [{ online = "kit" }]
                steps = { en = ["Say where you are, or send a text."], es = ["A"] }

                [[page.section]]
                heading = { en = "In New Zealand", es = "A" }
                only = "NZ"
                sources = [{ online = "kit" }]
                steps = { en = ["Kia ora."], es = ["A"] }"#
                .into(),
            "contacts.toml" => r#"
                checked = "2026-12-25"
                contact = [
                    { id = "emergency", fill = "emergency", en = "Emergency", es = "A", urgent = true },
                    { id = "fire", fill = "fire", en = "Fire", es = "A" },
                    { id = "poison", fill = "poison", en = "Poison", es = "A" },
                    { id = "crisis", number = "988", only = "US", en = "Crisis line", es = "A" },
                ]"#
            .into(),
            "notices.toml" => "notice = []".into(),
            "checklists.toml" => "checked = '2026-12-25'\nlist = []".into(),
            "answers.toml" => {
                let all = real(name)?;
                let general = all.split("[[answer]]").next()?;
                let poison = r#"
                    [[answer]]
                    id = "poison"
                    words = { en = ["poison"], es = ["veneno"] }
                    from = [["medical", "Calling"]]
                    numbers = ["poison"]
                    en = ["Call {poison}."]
                    es = ["Llame al {venenos}."]"#;
                // The usual texts send people on to answers that aren't here.
                let words = |t: &str| t.replace("?CPR", "CPR").replace("?RCP", "RCP");
                format!("{}{poison}", words(general))
            }
            _ => return None,
        })
    }

    #[test]
    fn a_new_hub_names_no_number_and_no_country() {
        let c = Content::load(&small, None).unwrap();
        assert_eq!(c.locale, Locale::default());
        assert_eq!(c.packs, ["NZ".to_string(), "US".to_string()].into(), "what the setup can offer");
        let page = c.page("medical").unwrap();
        assert_eq!(page.lead.en, "Call the emergency number.");
        assert_eq!(page.lead.es, "Llame al número de emergencias.");
        assert_eq!(page.sections.len(), 1);
        assert_eq!(page.sections[0].steps.en, ["Say where you are."]);
        assert!(page.contacts.is_empty() && c.contacts.contacts.is_empty() && c.urgent().is_none());
        assert_eq!(c.answers.answers[0].en, ["Call the emergency number."]);
        assert!(c.answers.answers[0].numbers.is_empty());
        assert_eq!(c.strings["call"].es, "Llame al número de emergencias");
    }

    fn usual(code: &str) -> Locale {
        Locale::usual(&Country::get(code).unwrap())
    }

    #[test]
    fn every_country_gets_its_own_texts_and_numbers() {
        let us = Content::load(&small, Some(&usual("US"))).unwrap();
        let page = us.page("medical").unwrap();
        assert_eq!(page.lead.en, "Call 911.");
        assert_eq!(page.sections.len(), 1, "one stands in for the other");
        assert_eq!(page.sections[0].steps.en, ["Say where you are, or send a text."]);
        assert_eq!(page.contacts, ["emergency", "poison"]);
        assert_eq!(us.answers.answers[0].en, ["Call 800-222-1222."]);
        assert_eq!(us.answers.answers[0].numbers, ["poison"]);
        assert_eq!(
            (us.urgent().unwrap().number.as_str(), us.contact("crisis").unwrap().number.as_str()),
            ("911", "988")
        );

        let nz = Content::load(&small, Some(&usual("NZ"))).unwrap();
        let headings: Vec<&str> = nz.page("medical").unwrap().sections.iter().map(|s| s.heading.en.as_str()).collect();
        assert_eq!(headings, ["Calling", "In New Zealand"]);
        assert_eq!((nz.urgent().unwrap().number.as_str(), nz.contacts.contacts.len()), ("111", 1));

        let numbers = Numbers {
            emergency: "112".into(),
            ambulance: "144".into(),
            fire: "118".into(),
            police: "112".into(),
            poison: "145".into(),
        };
        let ch = Content::load(&small, Some(&Locale { numbers, ..usual("CH") })).unwrap();
        assert_eq!(ch.page("medical").unwrap().lead.es, "Llame al 144.");
        let all: Vec<&str> = ch.contacts.contacts.iter().map(|c| c.number.as_str()).collect();
        assert_eq!(all, ["112", "118", "145"]);
        // The same number for everything is there once.
        let numbers = Numbers { emergency: "110".into(), fire: "110".into(), ..Numbers::default() };
        let one = Content::load(&small, Some(&Locale { numbers, ..Locale::default() })).unwrap();
        assert_eq!(one.contacts.contacts.len(), 1);
    }

    #[test]
    fn the_shipped_texts_fit_every_country() {
        let load = |l: &Locale| Content::load(&file, Some(l)).unwrap_or_else(|e| panic!("{l:?}: {e}"));
        let mut all: Vec<Locale> = ["DE", "GB", "NZ", "IN", "KE", "AQ"].map(usual).into();
        all.extend(real().packs.iter().map(|code| usual(code)));
        // Numbers that the owner has typed: the longest ones, and some that
        // look like those that a text may only name if it says so.
        for number in ["+12345678901234", "800-555-0100"] {
            let of = |last: char| format!("{}{last}", &number[..number.len() - 1]);
            let numbers =
                Numbers { emergency: of('1'), ambulance: of('2'), fire: of('3'), police: of('4'), poison: of('5') };
            all.push(Locale { numbers, ..Locale::default() });
        }
        all.push(Locale::default());
        for locale in &all {
            let c = load(locale);
            let numbers = locale.numbers.all().into_iter().filter(|(_, n)| !n.is_empty());
            let filled = c.contacts.contacts.iter().filter(|c| c.fill.is_some()).count();
            assert!(filled == 0 || filled == numbers.count(), "{locale:?}");
        }
    }

    #[test]
    fn a_mistake_in_the_names_is_noticed() {
        let load = |file: &str, from: &str, to: &str| {
            let read = |name: &str| {
                let text = small(name)?;
                assert!(name != file || text.contains(from), "{from}");
                Some(if name == file { text.replacen(from, to, 1) } else { text })
            };
            Content::load(&read, Some(&usual("US"))).unwrap_err()
        };
        assert!(load("contacts.toml", "fill = \"fire\"", "fill = \"fier\"").contains("can't be dialed"));
        assert!(load("contacts.toml", "\"988\"", "\"555-HELP\"").contains("can't be dialed"));
        assert!(load("pages.toml", "\"poison\"]", "\"posion\"]").contains("names contact posion"));
        assert!(load("supplies.toml", "\"kit\"", "\"kti\"").contains("where the list comes from"));
        // The numbers in an answer are those that it says it has.
        let wrong = |from: &str, to: &str| load("answers.toml", from, to);
        assert!(
            wrong("en = [\"Call {poison}.\"]", "en = [\"Call someone.\"]").contains("the number of poison isn't in it")
        );
        assert!(wrong("Call {poison}.", "Call {poison} or 800-555-0100.").contains("800-555-0100 isn't one of"));
        assert!(wrong("numbers = [\"poison\"]", "numbers = [\"posion\"]").contains("isn't in contacts.toml"));
        let source = "numbers = [\"poison\"]\nsources = [{ document = \"giude\", en = [44] }]";
        assert!(wrong("numbers = [\"poison\"]", source).contains("giude"));
        let e = load(
            "place.toml",
            "known = false",
            "usual = { country = \"US\", zone = \"America/Nowhere\" }\nknown = false",
        );
        assert!(e.contains("time zone"), "{e}");
    }

    #[test]
    fn ids_stay_plain() {
        assert!(is_id("first-aid-2"));
        for bad in ["", "First", "a/b", "..", "a b", "ñ"] {
            assert!(!is_id(bad), "{bad:?}");
        }
    }
}
