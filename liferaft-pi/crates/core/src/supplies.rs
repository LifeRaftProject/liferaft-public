//! What the owner keeps at home: how long it lasts, and what is past its date.
//!
//! It is reckoned with one gallon of water for each person and day, as
//! <https://www.ready.gov/kit> says, and with three meals. Which things should
//! be there, and who says so, is in `content/supplies.toml`.

use crate::locale::Units;
use crate::tools::LITERS_PER_GALLON;
use jiff::ToSpan;
use jiff::civil::Date;
use serde::{Deserialize, Serialize};

/// Things this close to their date are worth a word.
pub const SOON: i64 = 60;
/// The list wants to be gone through this often.
const TWICE_A_YEAR: i64 = 183;
const MOST: usize = 1000;
const MEALS_A_DAY: f64 = 3.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Water,
    Food,
    Medicine,
    Gear,
    #[default]
    Other,
}

impl Kind {
    pub const ALL: [Kind; 5] = [Kind::Water, Kind::Food, Kind::Medicine, Kind::Gear, Kind::Other];

    pub fn code(self) -> &'static str {
        match self {
            Kind::Water => "water",
            Kind::Food => "food",
            Kind::Medicine => "medicine",
            Kind::Gear => "gear",
            Kind::Other => "other",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Kind::Water => "Water",
            Kind::Food => "Food",
            Kind::Medicine => "Medicine and first aid",
            Kind::Gear => "Light, power and tools",
            Kind::Other => "Everything else",
        }
    }

    fn parse(code: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| k.code() == code)
    }
}

/// Something that people are told to keep at home.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Advised {
    pub name: String,
    pub kind: Kind,
    #[serde(default)]
    pub unit: String,
    /// In the English file of the source, if it is a saved document.
    pub page: Option<u32>,
    words: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: u32,
    pub name: String,
    pub kind: Kind,
    /// Nothing left is fine. It stays on the list, to be bought again.
    pub amount: f64,
    #[serde(default)]
    pub unit: String,
    #[serde(default)]
    pub place: String,
    /// The last good day.
    #[serde(default)]
    pub until: Option<Date>,
}

/// What somebody typed about one thing.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Draft {
    pub name: String,
    pub kind: String,
    pub amount: String,
    pub unit: String,
    pub place: String,
    pub until: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Problem {
    Name,
    Amount,
    Until,
    Full,
    /// It was taken off the list in the meantime.
    Gone,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Supplies {
    /// How many people it is for. Zero until the owner says so.
    pub people: u32,
    items: Vec<Item>,
    next: u32,
    /// When the owner last went through all of it.
    pub looked: Option<Date>,
    /// Owner-only plans live in the same private, backed-up record as supplies.
    pub energy: [Option<String>; 3],
    pub energy_revision: u64,
}

fn words(text: &str, most: usize) -> String {
    let text: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(most).collect()
}

/// "2.5", and "2,5" as many people write it. Nothing typed is one.
fn number(text: &str) -> Option<f64> {
    match text.trim() {
        "" => Some(1.0),
        text => text.replace(',', ".").parse().ok().filter(|n| (0.0..=1_000_000.0).contains(n)),
    }
}

/// A day, or the last one of a month, because packages often name no day.
fn day(text: &str) -> Option<Option<Date>> {
    match text.trim() {
        "" => Some(None),
        text if text.len() == 7 => Some(Some(format!("{text}-01").parse::<Date>().ok()?.last_of_month())),
        text => Some(Some(text.parse().ok()?)),
    }
}

impl Draft {
    fn read(&self, id: u32) -> Result<Item, Problem> {
        let name = Some(words(&self.name, 80)).filter(|n| !n.is_empty()).ok_or(Problem::Name)?;
        Ok(Item {
            id,
            name,
            kind: Kind::parse(&self.kind).unwrap_or_default(),
            amount: number(&self.amount).ok_or(Problem::Amount)?,
            unit: words(&self.unit, 20),
            place: words(&self.place, 60),
            until: day(&self.until).ok_or(Problem::Until)?,
        })
    }
}

/// A number without needless zeros: 24, 2.5.
pub fn amount(n: f64) -> String {
    format!("{:.2}", n).trim_end_matches('0').trim_end_matches('.').to_string()
}

impl Item {
    /// Gallons, if the unit is one that can be counted.
    fn gallons(&self) -> Option<f64> {
        match self.unit.to_lowercase().trim_end_matches('.') {
            "gallon" | "gallons" | "gal" => Some(self.amount),
            "liter" | "liters" | "litre" | "litres" | "l" => Some(self.amount / LITERS_PER_GALLON),
            _ => None,
        }
    }

    fn meals(&self) -> Option<f64> {
        matches!(self.unit.to_lowercase().as_str(), "meal" | "meals").then_some(self.amount)
    }
}

/// How long something lasts for everybody.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Lasts {
    /// Whole days.
    pub days: u32,
    /// In gallons, liters or meals.
    pub total: f64,
    /// Things of this kind that couldn't be counted.
    pub uncounted: usize,
}

/// Things to look at because of their date.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Dates<'a> {
    pub past: Vec<&'a Item>,
    pub soon: Vec<&'a Item>,
}

impl Supplies {
    /// Everything of one kind, what runs out first at the top.
    pub fn of(&self, kind: Kind) -> Vec<&Item> {
        let mut all: Vec<&Item> = self.items.iter().filter(|i| i.kind == kind).collect();
        all.sort_by_key(|i| (i.until.is_none(), i.until, i.name.to_lowercase()));
        all
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    /// Places in use, for the form to offer.
    pub fn places(&self) -> Vec<&str> {
        let mut all: Vec<&str> = self.items.iter().map(|i| i.place.as_str()).filter(|p| !p.is_empty()).collect();
        all.sort_unstable();
        all.dedup();
        all
    }

    pub fn add(&mut self, draft: &Draft) -> Result<(), Problem> {
        if self.items.len() >= MOST {
            return Err(Problem::Full);
        }
        let item = draft.read(self.next)?;
        self.next += 1;
        self.items.push(item);
        Ok(())
    }

    fn one(&mut self, id: u32) -> Result<&mut Item, Problem> {
        self.items.iter_mut().find(|i| i.id == id).ok_or(Problem::Gone)
    }

    pub fn change(&mut self, id: u32, draft: &Draft) -> Result<(), Problem> {
        *self.one(id)? = draft.read(id)?;
        Ok(())
    }

    /// One more or one less, for example after a can was opened.
    pub fn count(&mut self, id: u32, by: f64) -> Result<(), Problem> {
        let item = self.one(id)?;
        item.amount = (item.amount + by).clamp(0.0, 1_000_000.0);
        Ok(())
    }

    pub fn remove(&mut self, id: u32) -> Result<(), Problem> {
        self.one(id)?;
        self.items.retain(|i| i.id != id);
        Ok(())
    }

    fn lasts(&self, kind: Kind, a_day: f64, measure: impl Fn(&Item) -> Option<f64>) -> Option<Lasts> {
        let all: Vec<&Item> = self.items.iter().filter(|i| i.kind == kind && i.amount > 0.0).collect();
        let counted: Vec<f64> = all.iter().filter_map(|i| measure(i)).collect();
        if counted.is_empty() || self.people == 0 {
            return None;
        }
        let total: f64 = counted.iter().sum();
        // Three times a third of a gallon is one day, also for a computer.
        let days = (total / (f64::from(self.people) * a_day) + 1e-9).floor() as u32;
        Some(Lasts { days, total, uncounted: all.len() - counted.len() })
    }

    /// A gallon a day, or 4 liters, which are a little more.
    pub fn water(&self, units: Units) -> Option<Lasts> {
        match units {
            Units::Us => self.lasts(Kind::Water, 1.0, Item::gallons),
            Units::Metric => self.lasts(Kind::Water, 4.0, |i| Some(i.gallons()? * LITERS_PER_GALLON)),
        }
    }

    pub fn food(&self) -> Option<Lasts> {
        self.lasts(Kind::Food, MEALS_A_DAY, Item::meals)
    }

    /// What is past its date, and what will be soon. Things that are used up
    /// don't matter.
    pub fn dates(&self, today: Date) -> Dates<'_> {
        let soon = today.saturating_add(SOON.days());
        let mut dated: Vec<&Item> = self.items.iter().filter(|i| i.amount > 0.0 && i.until.is_some()).collect();
        dated.sort_by_key(|i| i.until);
        let (past, rest): (Vec<&Item>, Vec<&Item>) = dated.into_iter().partition(|i| i.until < Some(today));
        Dates { past, soon: rest.into_iter().filter(|i| i.until <= Some(soon)).collect() }
    }

    /// Whether it is time to go through the list again.
    pub fn wants_a_look(&self, today: Date) -> bool {
        !self.is_empty() && self.looked.is_some_and(|d| d.saturating_add(TWICE_A_YEAR.days()) < today)
    }

    /// What people are told to have and the owner doesn't have.
    pub fn missing<'a>(&self, advised: &'a [Advised]) -> Vec<(usize, &'a Advised)> {
        let there = |a: &Advised| {
            let same = |i: &Item| {
                let name = i.name.to_lowercase();
                if a.words.is_empty() { i.kind == a.kind } else { a.words.iter().any(|w| name.contains(w)) }
            };
            self.items.iter().any(same)
        };
        advised.iter().enumerate().filter(|(_, a)| !there(a)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;

    fn draft(name: &str, kind: &str, amount: &str, unit: &str, until: &str) -> Draft {
        let [name, kind, amount, unit, until] = [name, kind, amount, unit, until].map(String::from);
        Draft { name, kind, amount, unit, until, place: " Basement\n shelf ".into() }
    }

    fn home() -> Supplies {
        let mut s = Supplies { people: 4, ..Supplies::default() };
        for d in [
            draft("Water jugs", "water", "12", "gallons", "2027-03"),
            draft("Bottles", "water", "45,42", "Liters", ""),
            draft("Cans of water", "water", "24", "cans", ""),
            draft("Freeze-dried dinners", "food", "26", "meals", "2050-01-31"),
            draft("Aspirin", "medicine", "", "bottle", "2026-12-20"),
            draft("Flashlight", "gear", "2", "", ""),
        ] {
            s.add(&d).unwrap();
        }
        s
    }

    #[test]
    fn says_how_long_it_lasts() {
        let mut s = home();
        let water = s.water(Units::Us).unwrap();
        assert_eq!((water.days, water.uncounted), (5, 1), "23.999 gallons are 24");
        assert!((water.total - 24.0).abs() < 0.01);
        let liters = s.water(Units::Metric).unwrap();
        assert!(liters.days == 5 && (liters.total - 90.84).abs() < 0.01, "{liters:?}");
        assert_eq!(s.food().unwrap().days, 2);
        s.people = 5;
        assert_eq!(s.water(Units::Us).unwrap().days, 4);
        s.people = 0;
        assert_eq!(s.water(Units::Us), None, "nobody said for how many people");
        assert_eq!(Supplies { people: 2, ..Supplies::default() }.water(Units::Us), None);
        let mut one = Supplies { people: 3, ..Supplies::default() };
        for _ in 0..3 {
            one.add(&draft("Jar", "water", "1", "gal.", "")).unwrap();
        }
        assert_eq!(one.water(Units::Us).unwrap().days, 1);
        // Twelve liters for three people are one day, and not almost one.
        let mut one = Supplies { people: 3, ..Supplies::default() };
        one.add(&draft("Canister", "water", "12", "l", "")).unwrap();
        assert_eq!(one.water(Units::Metric).map(|w| (w.days, amount(w.total))), Some((1, "12".into())));
    }

    #[test]
    fn finds_what_is_past_its_date() {
        let s = home();
        let names = |all: Vec<&Item>| all.into_iter().map(|i| i.name.clone()).collect::<Vec<_>>();
        let on = |d| (names(s.dates(d).past), names(s.dates(d).soon));
        assert_eq!(on(date(2026, 12, 20)), (vec![], vec!["Aspirin".to_string()]), "its last good day");
        assert_eq!(on(date(2026, 12, 21)), (vec!["Aspirin".into()], vec![]));
        assert_eq!(
            on(date(2027, 1, 30)),
            (vec!["Aspirin".into()], vec!["Water jugs".to_string()]),
            "a month counts to its end"
        );
        assert_eq!(on(date(2027, 3, 31)).0.len(), 1);
        assert_eq!(on(date(2027, 4, 1)).0, ["Aspirin", "Water jugs"]);
        let mut used = home();
        used.count(4, -5.0).unwrap();
        assert_eq!(used.of(Kind::Medicine)[0].amount, 0.0);
        assert!(used.dates(date(2028, 1, 1)).past.iter().all(|i| i.name != "Aspirin"), "none of it is left");
    }

    #[test]
    fn the_list_can_change() {
        let mut s = home();
        assert_eq!(
            s.of(Kind::Water).iter().map(|i| &i.name[..]).collect::<Vec<_>>(),
            ["Water jugs", "Bottles", "Cans of water"]
        );
        assert_eq!(s.places(), ["Basement shelf"]);
        assert_eq!(s.of(Kind::Medicine)[0].amount, 1.0, "nothing typed is one");
        s.change(5, &draft("Crank light", "gear", "1.50", "", "")).unwrap();
        assert_eq!(amount(s.of(Kind::Gear)[0].amount), "1.5");
        s.remove(0).unwrap();
        for wrong in [s.remove(0), s.change(0, &draft("x", "", "", "", "")), s.count(77, 1.0)] {
            assert_eq!(wrong, Err(Problem::Gone));
        }
        assert_eq!(s.add(&draft("  ", "gear", "1", "", "")), Err(Problem::Name));
        for bad in ["many", "-1", "1e99", "NaN", "inf"] {
            assert_eq!(s.add(&draft("x", "gear", bad, "", "")), Err(Problem::Amount), "{bad}");
        }
        for bad in ["soon", "2027-13", "2027-02-30", "27-1-1"] {
            assert_eq!(s.add(&draft("x", "gear", "1", "", bad)), Err(Problem::Until), "{bad}");
        }
        assert_eq!([24.0, 2.5, 0.0, 0.333, 1000.0].map(amount), ["24", "2.5", "0", "0.33", "1000"]);
        let text = serde_json::to_string(&s).unwrap();
        assert_eq!(serde_json::from_str::<Supplies>(&text).unwrap(), s);
        assert_eq!(serde_json::from_str::<Supplies>("{}").unwrap(), Supplies::default());
    }

    #[test]
    fn knows_what_should_be_there() {
        let content = crate::content::tests::real();
        let all = Supplies::default().missing(&content.supplies.list).len();
        assert_eq!(all, content.supplies.list.len());
        let missing: Vec<&str> = home().missing(&content.supplies.list).into_iter().map(|(_, a)| &a.name[..]).collect();
        assert_eq!(missing.len(), all - 4, "{missing:?}");
        for there in
            ["Drinking water", "Food that needs no cooking", "Flashlight", "Common medicines from the pharmacy"]
        {
            assert!(!missing.contains(&there), "{there}");
        }
    }

    #[test]
    fn asks_to_be_gone_through_twice_a_year() {
        let mut s = home();
        assert!(!s.wants_a_look(date(2027, 1, 1)), "nobody has begun to count");
        s.looked = Some(date(2026, 12, 24));
        assert!(!s.wants_a_look(date(2027, 6, 20)));
        assert!(s.wants_a_look(date(2027, 7, 1)));
        assert!(!Supplies { looked: s.looked, ..Supplies::default() }.wants_a_look(date(2030, 1, 1)));
    }
}
