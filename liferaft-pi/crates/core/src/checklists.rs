//! Checklists for the household: what can't wait, what can, and who says so.
//!
//! They are the same for everybody and hold nothing personal. What a household
//! adds to them, such as who does what, stays in its sealed notebook, which
//! this program can't read.

use crate::content::{Content, is_id};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// The parts of the Incident Desk that a step can lead to.
const DESK: [&str; 7] = ["people", "supplies", "power", "places", "lists", "journal", "more"];
/// What can go on there. The same words as in `incident.js`.
const INCIDENTS: [&str; 6] = ["power", "water", "storm", "cell", "leave", "other"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    During,
    Before,
    After,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    /// What a household's notes about it hang on, so it never changes.
    pub id: String,
    pub text: String,
    #[serde(default)]
    from: Vec<String>,
    /// It gives no advice about safety. It only says what this household and
    /// its hub can do.
    #[serde(default)]
    pub ours: bool,
    /// Where to do it.
    pub to: Option<String>,
    /// To be done so many minutes after the start of the list.
    pub by: Option<u32>,
    /// It matters from so many minutes after the start of the list on.
    pub at: Option<u32>,
    /// The country that this is for, if it isn't right everywhere.
    pub only: Option<String>,
}

/// Where the advice in a step comes from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Origin<'a> {
    /// Pages of the English file of a saved document.
    Pages(&'a str, Vec<u32>),
    Online(&'a str),
    /// The manual of the device itself.
    Manual,
}

impl Step {
    pub fn origins(&self) -> impl Iterator<Item = Origin<'_>> {
        self.from.iter().map(|text| match text.split_once(':') {
            // What isn't a number becomes page 0, which no document has.
            Some((id, pages)) => Origin::Pages(id, pages.split(',').map(|p| p.trim().parse().unwrap_or(0)).collect()),
            None if text == "manual" => Origin::Manual,
            None => Origin::Online(text),
        })
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Checklist {
    pub id: String,
    pub icon: String,
    pub kind: Kind,
    /// What goes on at the Incident Desk when this list is needed.
    pub incident: Option<String>,
    pub title: String,
    pub lead: String,
    now: Vec<Step>,
    next: Vec<Step>,
    later: Vec<Step>,
}

impl Checklist {
    /// The three parts in the order of importance, each with its code.
    pub fn parts(&self) -> [(&'static str, &[Step]); 3] {
        [("now", &self.now), ("next", &self.next), ("later", &self.later)]
    }

    pub fn steps(&self) -> impl Iterator<Item = &Step> {
        self.parts().into_iter().flat_map(|(_, steps)| steps)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Checklists {
    /// The day somebody compared the steps with their sources.
    pub checked: String,
    #[serde(rename = "list")]
    pub lists: Vec<Checklist>,
}

impl Checklists {
    pub(crate) fn steps(&self) -> impl Iterator<Item = &Step> {
        self.lists.iter().flat_map(Checklist::steps)
    }

    /// The steps of all lists, part by part.
    pub(crate) fn parts_mut(&mut self) -> impl Iterator<Item = &mut Vec<Step>> {
        self.lists.iter_mut().flat_map(|l| [&mut l.now, &mut l.next, &mut l.later])
    }

    pub fn get(&self, id: &str) -> Option<&Checklist> {
        self.lists.iter().find(|l| l.id == id)
    }

    /// What is wrong with them. A household must be able to trust every step.
    pub fn problems(&self, content: &Content) -> Vec<String> {
        let known = |origin: &Origin| match origin {
            Origin::Pages(id, pages) => content.document(id).is_some() && !pages.is_empty() && !pages.contains(&0),
            Origin::Online(id) => content.online.iter().any(|o| o.id == *id),
            Origin::Manual => true,
        };
        let leads = |to: &str| match to.split_once('/') {
            Some(("", _)) => true,
            Some(("guide", id)) => content.page(id).is_some(),
            Some(("list", id)) => self.get(id).is_some(),
            Some(("desk", tab)) => DESK.contains(&tab),
            _ => false,
        };
        let mut out = Vec::new();
        let mut ids = BTreeSet::new();
        for list in &self.lists {
            let mut say = |what: &str| out.push(format!("checklist {}: {what}", list.id));
            if !is_id(&list.id) || !ids.insert(&list.id) {
                say("it needs an id of its own, with only a-z, 0-9 and -");
            }
            if list.title.trim().is_empty() || list.lead.trim().is_empty() {
                say("it needs a title and a sentence about it");
            }
            if list.incident.as_ref().is_some_and(|i| !INCIDENTS.contains(&i.as_str())) {
                say("the Incident Desk doesn't know that this can happen");
            }
            if list.parts().iter().any(|(_, steps)| steps.is_empty()) {
                say("it needs something for now, for next and for later");
            }
            let mut steps = BTreeSet::new();
            for step in list.steps() {
                let mut say = |what: &str| say(&format!("{}: {what}", step.id));
                if !is_id(&step.id) || !steps.insert(&step.id) {
                    say("it needs an id of its own, with only a-z, 0-9 and -");
                }
                if step.text.trim().is_empty() {
                    say("it says nothing");
                }
                if step.ours != step.from.is_empty() || !step.origins().all(|o| known(&o)) {
                    say("say where the advice comes from, or that it gives none");
                }
                if step.to.as_ref().is_some_and(|to| !leads(to)) {
                    say("it leads nowhere");
                }
                if step.by.is_some() && step.at.is_some() {
                    say("take one of the two times");
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::tests::{edited, real};

    #[test]
    fn there_is_a_list_for_everything_that_was_asked_for() {
        let content = real();
        let lists = &content.checklists;
        let ids: Vec<&str> = lists.lists.iter().map(|l| l.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "power-outage",
                "water-trouble",
                "severe-weather",
                "internet-outage",
                "evacuation",
                "shelter-in-place",
                "vehicle",
                "pets",
                "battery-charging",
                "solar",
                "back-to-normal",
            ]
        );
        // Whatever can go on at the Incident Desk has its list.
        for incident in INCIDENTS {
            assert!(lists.lists.iter().any(|l| l.incident.as_deref() == Some(incident)), "{incident}");
        }
        let power = lists.get("power-outage").unwrap();
        let fridge = power.steps().find(|s| s.id == "fridge").unwrap();
        assert_eq!(
            fridge.origins().collect::<Vec<_>>(),
            [Origin::Pages("food", vec![2]), Origin::Online("ready-power")]
        );
        assert_eq!((fridge.by, fridge.at), (Some(15), None));
        assert!(lists.get("nothing").is_none());
    }

    #[test]
    fn a_step_without_a_source_never_ships() {
        let refused = |from: &str, to: &str| edited("checklists.toml", from, to).unwrap_err();
        let e = refused("from = [\"food:2\", \"ready-power\"], by = 15", "by = 15");
        assert!(e.contains("power-outage: fridge: say where"), "{e}");
        for bad in ["food:0", "food:x", "food:", "fodo:2", "ready-pwoer"] {
            let e = refused("from = [\"ready-power\"], by = 15", &format!("from = [\"{bad}\"], by = 15"));
            assert!(e.contains("medical: say where"), "{bad}: {e}");
        }
        // Advice can't hide behind the mark for what isn't advice.
        let ice = "dispenser.\", from = [\"cdc-advisories\"]";
        let e = refused(ice, &format!("{ice}, ours = true"));
        assert!(e.contains("ice: say where"), "{e}");
    }

    #[test]
    fn a_broken_list_is_refused() {
        let refused = |from: &str, to: &str| edited("checklists.toml", from, to).unwrap_err();
        for (from, to, says) in [
            ("id = \"water-trouble\"", "id = \"power-outage\"", "id of its own"),
            ("id = \"medical\"", "id = \"headcount\"", "id of its own"),
            ("to = \"desk/people\"", "to = \"desk/poeple\"", "leads nowhere"),
            ("to = \"guide/power\"", "to = \"guide/pwoer\"", "leads nowhere"),
            ("to = \"list/back-to-normal\"", "to = \"list/normal\"", "leads nowhere"),
            ("incident = \"power\"", "incident = \"powr\"", "Incident Desk"),
            ("by = 15 }", "by = 15, at = 20 }", "one of the two"),
            ("title = \"Power outage\"", "title = \" \"", "a title"),
        ] {
            let e = refused(from, to);
            assert!(e.contains(says), "{to}: {e}");
        }
    }
}
