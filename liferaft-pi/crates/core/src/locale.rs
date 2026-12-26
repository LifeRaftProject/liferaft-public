//! Where a hub is, and how people there write and measure things.
//!
//! Nothing of this is guessed. A new hub knows no country. It shows the time of
//! day in UTC, and its pages say "the emergency number" until the owner has
//! said which one that is.

use crate::bands::Band;
use crate::lang::Lang;
use serde::{Deserialize, Serialize};

/// The longest number that anybody can type. The words that stand there without
/// one are longer, so whatever has room for them has room for every number.
const LONGEST_NUMBER: usize = 16;
const NO_NUMBER: [&str; 2] = ["the emergency number", "número de emergencias"];

/// What people in a country dial in an emergency, for the owner to check. The
/// number of a country that isn't here has to be typed.
///
/// 112 works in the whole European Union:
/// <https://digital-strategy.ec.europa.eu/en/policies/112>, and in India:
/// <https://www.mha.gov.in/en/commoncontent/emergency-response-support-system-erss>
const EMERGENCY: [(&str, &str); 5] = [
    ("911", "US CA MX PH"),
    ("112", "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK IN"),
    ("999", "GB"),
    ("000", "AU"),
    ("111", "NZ"),
];
/// Where most people write 6:30 PM and not 18:30.
const TWELVE_HOURS: &str = "US CA AU NZ PH";

fn among(list: &str, code: &str) -> bool {
    list.split(' ').any(|c| c == code)
}

/// A row of `countries.txt`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Country {
    /// Two letters, by ISO 3166.
    pub code: &'static str,
    pub name: &'static str,
    zones: &'static str,
}

impl Country {
    /// All of them, by name.
    pub fn all() -> impl Iterator<Item = Country> {
        include_str!("countries.txt").lines().filter(|line| !line.starts_with('#')).filter_map(|line| {
            let mut parts = line.split('\t');
            Some(Country { code: parts.next()?, name: parts.next()?, zones: parts.next()? })
        })
    }

    pub fn get(code: &str) -> Option<Country> {
        Country::all().find(|c| c.code == code)
    }

    /// Its time zones, with that of the capital first. Two islands without
    /// people have none.
    pub fn zones(&self) -> impl Iterator<Item = &'static str> {
        self.zones.split_whitespace()
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Units {
    /// °C, kilometers and liters.
    #[default]
    Metric,
    /// °F, miles and gallons.
    Us,
}

/// Whom to call. An empty one isn't known, or is the same as the first.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Numbers {
    pub emergency: String,
    pub ambulance: String,
    pub fire: String,
    pub police: String,
    /// A center for poisonings. Many countries have none.
    pub poison: String,
}

/// A phone number as the pages write it: digits, with one hyphen where people
/// put something between them, and maybe a plus in front.
pub fn dial(text: &str) -> Option<String> {
    let text = text.trim();
    let (plus, rest) = text.strip_prefix('+').map_or(("", text), |rest| ("+", rest));
    if rest.chars().any(|c| !c.is_ascii_digit() && !" -./()".contains(c)) {
        return None;
    }
    let groups: Vec<&str> = rest.split(|c: char| !c.is_ascii_digit()).filter(|g| !g.is_empty()).collect();
    let digits = groups.concat();
    let whole = [plus, &groups.join("-")].concat();
    let number = if whole.len() > LONGEST_NUMBER { [plus, &digits].concat() } else { whole };
    (2..=15).contains(&digits.len()).then_some(number)
}

impl Numbers {
    /// The numbers with the names that contacts use, in the order of the list.
    pub fn all(&self) -> [(&'static str, &str); 5] {
        [
            ("emergency", &self.emergency),
            ("ambulance", &self.ambulance),
            ("fire", &self.fire),
            ("police", &self.police),
            ("poison", &self.poison),
        ]
    }

    /// Puts the numbers into a text with gaps such as `{ambulance}` or, in
    /// Spanish, `{ambulancia}`. One that isn't known becomes that for all
    /// emergencies, and without that people read "the emergency number".
    pub fn fill(&self, text: &str) -> String {
        const SPANISH: [&str; 5] = ["emergencia", "ambulancia", "bomberos", "policia", "venenos"];
        // The text is a file that is read afterwards, so only a real number
        // may come into it.
        let good = |number: &str| dial(number).unwrap_or_default();
        let (emergency, ambulance) = (good(&self.emergency), good(&self.ambulance));
        let mut out = text.to_string();
        for ((en, own), es) in self.all().into_iter().zip(SPANISH) {
            let doctors = if en == "poison" { ambulance.clone() } else { String::new() };
            let number = [good(own), doctors, emergency.clone()].into_iter().find(|n| !n.is_empty());
            for (gap, words) in [en, es].into_iter().zip(NO_NUMBER) {
                let gap = format!("{{{gap}}}");
                if out.contains(&gap) {
                    out = out.replace(&gap, number.as_deref().unwrap_or(words));
                }
            }
        }
        out
    }
}

/// What the owner said in the setup, or what a content set for one place
/// brings along.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Locale {
    /// For phones that ask for neither of the two, for the hub's own screen
    /// and for its answers by radio.
    pub language: Lang,
    /// Two letters. Empty until somebody has said it.
    pub country: String,
    /// The clock that people see. Empty means UTC.
    pub zone: String,
    /// 6:30 PM, and not 18:30.
    pub twelve_hours: bool,
    pub units: Units,
    pub numbers: Numbers,
    /// The countries whose own texts are shown, such as "US".
    pub packs: Vec<String>,
    /// The region of LoRa radios, by its name. Empty if nobody has chosen one.
    pub band: String,
}

impl Locale {
    /// What is usual in a country. The owner has to look at it.
    pub fn usual(country: &Country) -> Locale {
        let code = country.code;
        let emergency = EMERGENCY.iter().find(|(_, countries)| among(countries, code)).map_or("", |(number, _)| number);
        // https://www.poison.org and every poison center in the United States.
        let poison = if code == "US" { "800-222-1222" } else { "" };
        Locale {
            language: Lang::En,
            country: code.into(),
            zone: country.zones().next().unwrap_or_default().into(),
            twelve_hours: among(TWELVE_HOURS, code),
            units: if code == "US" { Units::Us } else { Units::Metric },
            numbers: Numbers { emergency: emergency.into(), poison: poison.into(), ..Numbers::default() },
            packs: vec![code.into()],
            band: Band::usual(code).next().map_or("", |b| b.name).into(),
        }
    }

    /// Without what this version doesn't know. A backup or an older card may
    /// bring anything.
    pub fn checked(mut self) -> Locale {
        if Country::get(&self.country).is_none() {
            self.country.clear();
        }
        if !Country::all().any(|c| c.zones().any(|z| z == self.zone)) {
            self.zone.clear();
        }
        if Band::named(&self.band).is_none() {
            self.band.clear();
        }
        self.packs.retain(|p| Country::get(p).is_some());
        let n = &mut self.numbers;
        for number in [&mut n.emergency, &mut n.ambulance, &mut n.fire, &mut n.police, &mut n.poison] {
            *number = dial(number).unwrap_or_default();
        }
        self
    }

    /// The region of the owner's radios.
    pub fn band(&self) -> Option<&'static Band> {
        Band::named(&self.band)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn usual(code: &str) -> Locale {
        Locale::usual(&Country::get(code).unwrap())
    }

    #[test]
    fn every_country_is_there_with_its_time_zones() {
        let all: Vec<Country> = Country::all().collect();
        let codes: BTreeSet<&str> = all.iter().map(|c| c.code).collect();
        assert_eq!((all.len(), codes.len()), (249, 249));
        assert!(all.iter().all(|c| c.code.len() == 2 && !c.name.is_empty()));
        let without: Vec<&str> = all.iter().filter(|c| c.zones().next().is_none()).map(|c| c.name).collect();
        assert_eq!(without, ["Bouvet Island", "Heard Island & McDonald Islands"]);
        let zones = |code| Country::get(code).unwrap().zones().count();
        assert_eq!((zones("JP"), zones("NZ")), (1, 2));
        assert!(zones("US") > 20 && Country::get("us").is_none() && Country::get("").is_none());
        // Whatever the list offers, the clock has to know.
        for zone in all.iter().flat_map(Country::zones) {
            assert!(jiff::tz::TimeZone::get(zone).is_ok(), "{zone}");
        }
    }

    #[test]
    fn a_new_hub_belongs_nowhere() {
        let new = Locale::default();
        assert!(new.country.is_empty() && new.zone.is_empty() && new.band().is_none() && new.packs.is_empty());
        assert_eq!((new.units, new.twelve_hours), (Units::Metric, false));
        assert_eq!(new.numbers, Numbers::default());
    }

    #[test]
    fn suggestions_fit_the_country() {
        for (code, emergency, zone, units, twelve, band) in [
            ("US", "911", "America/New_York", Units::Us, true, "US"),
            ("CA", "911", "America/Toronto", Units::Metric, true, "US"),
            ("DE", "112", "Europe/Berlin", Units::Metric, false, "EU_868"),
            ("GB", "999", "Europe/London", Units::Metric, false, "EU_868"),
            ("IN", "112", "Asia/Kolkata", Units::Metric, false, "IN"),
            ("AU", "000", "Australia/Sydney", Units::Metric, true, "ANZ"),
            ("JP", "", "Asia/Tokyo", Units::Metric, false, "JP"),
            // Nobody has looked these up, so the owner has to.
            ("KE", "", "Africa/Nairobi", Units::Metric, false, ""),
        ] {
            let l = usual(code);
            assert_eq!((l.numbers.emergency.as_str(), l.zone.as_str(), l.band.as_str()), (emergency, zone, band));
            assert_eq!((l.units, l.twelve_hours), (units, twelve), "{code}");
            assert_eq!(l.clone().checked(), l, "{code}");
        }
        assert_eq!(usual("US").numbers.poison, "800-222-1222");
        for (number, countries) in EMERGENCY {
            assert_eq!(dial(number).as_deref(), Some(number));
            assert!(countries.split(' ').all(|c| Country::get(c).is_some()), "{countries}");
        }
        assert!(TWELVE_HOURS.split(' ').all(|c| Country::get(c).is_some()));
    }

    #[test]
    fn numbers_are_written_in_one_way() {
        for (typed, number) in [
            ("112", "112"),
            (" 000 ", "000"),
            ("(800) 222-1222", "800-222-1222"),
            ("+49 30 19240", "+49-30-19240"),
            ("01/40 05 48 48", "01-40-05-48-48"),
            // Too long with its hyphens, so they go.
            ("+33 1 40 05 48 48", "+33140054848"),
        ] {
            assert_eq!(dial(typed).as_deref(), Some(number), "{typed}");
        }
        for bad in ["", "9", "+", "call me", "112a", "1".repeat(16).as_str(), "112\"\nx = \"", "+1+1", "*31#"] {
            assert_eq!(dial(bad), None, "{bad:?}");
        }
        for typed in ["+123 456 789 012 345", "123-456-789-012-345"] {
            assert!(dial(typed).unwrap().len() <= LONGEST_NUMBER);
        }
        assert!(NO_NUMBER.iter().all(|words| words.len() > LONGEST_NUMBER));
    }

    #[test]
    fn texts_name_the_number_that_counts() {
        let text = "Call {ambulance}. Fire: {fire}. Poison: {poison}. Llame al {emergencia}, al {venenos}. {n}";
        let mut n = Numbers::default();
        assert_eq!(
            n.fill(text),
            "Call the emergency number. Fire: the emergency number. Poison: the emergency number. \
             Llame al número de emergencias, al número de emergencias. {n}"
        );
        n.emergency = "112".into();
        assert_eq!(n.fill(text), "Call 112. Fire: 112. Poison: 112. Llame al 112, al 112. {n}");
        n.ambulance = "144".into();
        n.fire = "118".into();
        assert_eq!(n.fill(text), "Call 144. Fire: 118. Poison: 144. Llame al 112, al 144. {n}");
        n.poison = "145".into();
        assert!(n.fill(text).contains("Poison: 145."));
        // Whatever stands in a file, it can't become more than a number.
        n.emergency = "1\"\n[evil]\nx = \"".into();
        assert_eq!(n.fill("{emergency}"), "the emergency number");
    }

    #[test]
    fn what_nobody_knows_is_left_out() {
        let odd = Locale {
            country: "XX".into(),
            zone: "Mars/Base".into(),
            band: "XX".into(),
            packs: vec!["US".into(), "../..".into()],
            numbers: Numbers { emergency: "112".into(), police: "<b>".into(), ..Numbers::default() },
            ..Locale::default()
        }
        .checked();
        assert!(odd.country.is_empty() && odd.zone.is_empty() && odd.band.is_empty());
        assert_eq!(
            (odd.packs, odd.numbers.police, odd.numbers.emergency),
            (vec!["US".into()], String::new(), "112".into())
        );
        // Something that a later version writes doesn't stop this one.
        let later: Locale = serde_json::from_str(r#"{"country":"NZ","money":"NZD"}"#).unwrap();
        assert_eq!(later.country, "NZ");
    }
}
