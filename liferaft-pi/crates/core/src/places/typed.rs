//! What people type when they look for a place: its name, a kind of place,
//! both, a whole address or a street corner, in English or Spanish.

use crate::search::fold;

/// People and maps shorten these words, each in their own way.
const SHORT: [(&str, &str); 47] = [
    ("street", "st"),
    ("str", "st"),
    ("saint", "st"),
    ("road", "rd"),
    ("avenue", "ave"),
    ("av", "ave"),
    ("boulevard", "blvd"),
    ("bl", "blvd"),
    ("drive", "dr"),
    ("lane", "ln"),
    ("court", "ct"),
    ("place", "pl"),
    ("parkway", "pkwy"),
    ("pky", "pkwy"),
    ("highway", "hwy"),
    ("freeway", "fwy"),
    ("expressway", "expy"),
    ("circle", "cir"),
    ("terrace", "ter"),
    ("square", "sq"),
    ("trail", "trl"),
    ("tr", "trl"),
    ("turnpike", "tpke"),
    ("pike", "pk"),
    ("wy", "way"),
    ("route", "rte"),
    ("rt", "rte"),
    ("ruta", "rte"),
    ("crossing", "xing"),
    ("heights", "hts"),
    ("junction", "jct"),
    ("landing", "lndg"),
    ("point", "pt"),
    ("springs", "spgs"),
    ("north", "n"),
    ("south", "s"),
    ("east", "e"),
    ("west", "w"),
    ("northeast", "ne"),
    ("northwest", "nw"),
    ("southeast", "se"),
    ("southwest", "sw"),
    ("fort", "ft"),
    ("mount", "mt"),
    ("mountain", "mtn"),
    ("center", "ctr"),
    ("centre", "ctr"),
];

/// How the names of streets end, in their short forms. People often leave
/// that out.
pub(super) const ENDS: [&str; 20] = [
    "st", "rd", "ave", "blvd", "dr", "ln", "ct", "pl", "pkwy", "hwy", "fwy", "expy", "cir", "ter", "sq", "trl", "tpke",
    "pk", "way", "rte",
];

/// What people call a kind of place.
const MEANT: [(&str, &str); 30] = [
    ("water", "water|drinking water|tap water|water fountain|agua|agua potable"),
    ("hospital", "hospital|hospitals|emergency|emergency room|er|hospitales|urgencias|sala de emergencias"),
    ("pharmacy", "pharmacy|pharmacies|drugstore|drug store|farmacia|farmacias"),
    (
        "food",
        "food|groceries|grocery|grocery store|grocery stores|supermarket|supermarkets|wholesale|food bank|food pantry|\
         comida|alimentos|supermercado|supermercados|banco de alimentos|despensa",
    ),
    ("eat", "restaurant|restaurants|cafe|cafes|coffee|coffee shop|fast food|restaurante|restaurantes|comida rapida"),
    ("fuel", "gas|gas station|gas stations|gasoline|fuel|diesel|gasolina|gasolinera|gasolineras"),
    (
        "charging",
        "charging|ev charging|ev charger|charging station|charging stations|charger|cargador|estacion de carga",
    ),
    ("toilets", "toilet|toilets|restroom|restrooms|bathroom|bathrooms|bano|banos"),
    ("fire", "fire|fire station|fire stations|fire department|firehouse|bomberos|estacion de bomberos"),
    ("police", "police|police station|policia|estacion de policia"),
    ("clinic", "clinic|clinics|doctor|doctors|urgent care|clinica|clinicas|medico|medicos|doctores"),
    ("dentist", "dentist|dentists|dentista|dentistas"),
    ("school", "school|schools|daycare|day care|kindergarten|escuela|escuelas|guarderia"),
    ("community", "library|libraries|community center|town hall|biblioteca|bibliotecas|centro comunitario"),
    ("sports", "rec center|recreation center|recenter|centro recreativo"),
    (
        "station",
        "station|train|train station|railway station|metro|metro station|subway|subway station|underground|tube|\
         bus station|tren|estacion|estacion de tren|estacion de metro",
    ),
    ("bus", "bus|bus stop|bus stops|buses|autobus|autobuses|parada|parada de autobus|parada de bus"),
    ("hardware", "hardware|hardware store|ferreteria|ferreterias"),
    (
        "vet",
        "vet|vets|veterinarian|animal hospital|animal shelter|veterinario|veterinarios|refugio de animales|\
         albergue de animales",
    ),
    (
        "car",
        "car repair|auto repair|mechanic|mechanics|auto parts|tires|tire shop|taller|taller mecanico|mecanico|llantas|\
         repuestos",
    ),
    ("hotel", "hotel|hotels|motel|motels|campground|hoteles|campamento"),
    ("laundry", "laundry|laundromat|lavanderia"),
    ("bank", "bank|banks|banco|bancos"),
    ("post", "post office|correo|correos|oficina de correos"),
    ("worship", "church|churches|mosque|synagogue|temple|iglesia|iglesias|mezquita|sinagoga|templo"),
    ("airport", "airport|aeropuerto"),
    ("college", "college|university|universidad"),
    ("store", "store|stores|mall|shopping center|tienda|tiendas|centro comercial"),
    ("park", "park|parks|parque|parques"),
    ("lake", "lake|lakes|river|rivers|creek|creeks|pond|lago|lagos|rio|rios|arroyo"),
];

/// Words around a name that say nothing about the place.
const SMALL: &str = "in|near|nearest|closest|next|by|at|on|the|a|an|of|to|and|me|my|is|are|where|around|here|en|cerca|\
                     cercano|cercana|mas|de|del|la|el|los|las|mi|y|donde|esta|hay|un|una|aqui";

/// What stands at the end of an address, after the town. Washington and
/// Michigan are also names of towns and of a lake, so only their short forms
/// are here.
const STATES: &str = "al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|\
                      oh|ok|or|pa|pr|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|alabama|alaska|arizona|arkansas|california|\
                      colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|\
                      kentucky|louisiana|maine|maryland|massachusetts|minnesota|mississippi|missouri|montana|\
                      nebraska|nevada|ohio|oklahoma|oregon|pennsylvania|tennessee|texas|utah|vermont|virginia|\
                      wisconsin|wyoming|usa";

fn on(list: &str, word: &str) -> bool {
    list.split('|').any(|w| w == word)
}

pub(super) fn small(word: &str) -> bool {
    on(SMALL, word)
}

fn number(word: &str) -> bool {
    word.bytes().all(|b| b.is_ascii_digit())
}

/// A name the way people type it: plain letters, short forms, and a space in
/// front of every word.
pub(super) fn plain(name: &str) -> String {
    let folded = fold(name);
    let mut words = String::with_capacity(folded.len());
    for c in folded.chars() {
        match c {
            '\'' | '’' | '.' => {}
            c if c.is_alphanumeric() => words.push(c),
            _ => words.push(' '),
        }
    }
    words.split_whitespace().fold(String::with_capacity(words.len() + 1), |mut out, word| {
        out.push(' ');
        out.push_str(SHORT.iter().find(|(long, _)| *long == word).map_or(word, |(_, short)| short));
        out
    })
}

/// The kind of place that somebody means who types no name, such as "nearest
/// gas station".
pub fn meant(typed: &str) -> Option<&'static str> {
    let typed = plain(typed);
    let (kind, rest) = kind_in(&typed.split_whitespace().collect::<Vec<_>>())?;
    rest.is_empty().then_some(kind)
}

/// Whether only a ZIP code was typed. The map has none.
pub fn zip(typed: &str) -> bool {
    let typed = plain(typed);
    let words: Vec<&str> =
        typed.split_whitespace().filter(|w| !on(STATES, w) && !on("zip|code|postal|codigo", w)).collect();
    matches!(words[..], [code] | [code, _] if code.len() == 5)
        && words.iter().all(|w| number(w))
        && words[1..].iter().all(|w| w.len() == 4)
}

/// Whether somebody looks for a place to stay in an emergency. Which ones are
/// open is on no map.
pub fn shelter(typed: &str) -> bool {
    let typed = plain(typed);
    let words: Vec<&str> = typed.split_whitespace().collect();
    let asked = |w: &str| on("shelter|shelters|refugio|refugios|albergue|albergues", w);
    let center = |w: &[&str]| on("warming|cooling|evacuation", w[0]) && on("ctr|centers", w[1]);
    (words.iter().any(|w| asked(w)) || words.windows(2).any(center))
        && !words.last().is_some_and(|w| ENDS.contains(w))
        && kind_in(&words).is_none_or(|(kind, _)| kind != "vet")
}

/// The kind of place that the words begin or end with, and what else they
/// say. "Shell gas station" is a gas station called Shell.
pub(super) fn kind_in<'a>(words: &[&'a str]) -> Option<(&'static str, Vec<&'a str>)> {
    let from = words.iter().position(|w| !small(w))?;
    let to = words.iter().rposition(|w| !small(w))? + 1;
    let words = &words[from..to];
    let mut best: Option<(usize, &'static str, &[&str])> = None;
    for (kind, phrases) in MEANT {
        for phrase in phrases.split('|').map(plain) {
            let long = phrase.split_whitespace().count();
            let is = |part: &[&str]| part.iter().copied().eq(phrase.split_whitespace());
            let start = words.split_at_checked(long).filter(|(start, _)| is(start)).map(|(_, rest)| rest);
            // Church Street is no church.
            let start = start.filter(|rest| !rest.first().is_some_and(|w| ENDS.contains(w)));
            let end = || words.len().checked_sub(long).map(|at| words.split_at(at)).filter(|(_, end)| is(end));
            let Some(rest) = start.or_else(|| end().map(|(rest, _)| rest)) else { continue };
            if best.is_none_or(|(length, ..)| long > length) {
                best = Some((long, kind, rest));
            }
        }
    }
    let (_, kind, rest) = best?;
    Some((kind, rest.iter().copied().filter(|w| !small(w)).collect()))
}

/// Every word that stands for a kind of place.
pub(super) fn kind_words() -> impl Iterator<Item = &'static str> {
    MEANT.iter().flat_map(|(_, phrases)| phrases.split(['|', ' '])).filter(|w| !small(w))
}

/// An address without the parts that aren't on the list: the number of the
/// house and of the apartment, the state and the ZIP code.
pub(super) fn bare<'a>(words: &[&'a str]) -> Vec<&'a str> {
    let mut out: Vec<&str> = Vec::new();
    let mut words = words.iter().copied();
    while let Some(word) = words.next() {
        if matches!(word, "apt" | "apto" | "apartment" | "unit" | "suite" | "ste") && !out.is_empty() {
            words.next();
        } else {
            out.push(word);
        }
    }
    while let [.., before, last] = out[..]
        && (on(STATES, last) || (number(last) && (last.len() == 5 || (last.len() == 4 && number(before)))))
    {
        out.pop();
    }
    // 2301 or 2301a, but not 14th.
    let letters = out.first().map_or("", |w| w.trim_start_matches(|c: char| c.is_ascii_digit()));
    if out.len() > 1 && letters.len() <= 1 && letters.len() < out[0].len() {
        out.remove(0);
    }
    if out == ["dc"] { vec!["washington"] } else { out }
}

/// The two streets of a corner, such as "Hawthorn Rd & Linden Rd".
pub(super) fn corner(typed: &str) -> Option<[String; 2]> {
    let mut signs = String::with_capacity(typed.len() + 8);
    for c in typed.chars() {
        match c {
            '&' | '/' | '@' | '+' => signs.push_str(" & "),
            c => signs.push(c),
        }
    }
    let words: Vec<&str> = signs.split_whitespace().collect();
    let place = |joins: &str| words.iter().position(|w| on(joins, &fold(w)));
    // "At" and "con" also stand elsewhere.
    let at = place("&|and|y").or_else(|| place("at|con|x"))?;
    let lead = |w: &&&str| on("the|a|corner|intersection|of|at|la|el|esquina|interseccion|cruce|de|en", &fold(w));
    let first: Vec<&str> = words[..at].iter().skip_while(lead).copied().collect();
    let second: Vec<&str> = words[at + 1..].iter().skip_while(lead).copied().collect();
    (!first.is_empty() && !second.is_empty()).then(|| [first.join(" "), second.join(" ")])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn split(typed: &str) -> Option<(&'static str, String)> {
        let typed = plain(typed);
        kind_in(&typed.split_whitespace().collect::<Vec<_>>()).map(|(kind, rest)| (kind, rest.join(" ")))
    }

    #[test]
    fn kinds_of_places_are_understood() {
        for (typed, kind) in [
            ("hospital", "hospital"),
            ("Nearest hospital", "hospital"),
            ("where is the closest Gas Station?", "fuel"),
            ("farmacia más cercana", "pharmacy"),
            ("baños", "toilets"),
            ("Community Center", "community"),
            ("la parada de autobús", "bus"),
            ("animal hospital near me", "vet"),
        ] {
            assert_eq!(meant(typed), Some(kind), "{typed}");
        }
        for name in ["", "the", "near me", "Shell gas station", "Church Street", "Giant"] {
            assert_eq!(meant(name), None, "{name}");
        }
    }

    #[test]
    fn a_place_to_stay_is_no_place_on_the_map() {
        for typed in
            ["shelter", "Emergency shelters near me", "refugio en Willowbrook", "warming center", "un albergue"]
        {
            assert!(shelter(typed), "{typed}");
        }
        for typed in
            ["animal shelter", "refugio de animales", "Shelter Lane", "warming", "medical center", "", "refugee"]
        {
            assert!(!shelter(typed), "{typed}");
        }
    }

    #[test]
    fn a_zip_code_is_told_from_other_numbers() {
        for typed in ["12345", " 12345-1234", "ZIP code 12345", "OH 12345", "código postal 12345"] {
            assert!(zip(typed), "{typed}");
        }
        for typed in ["", "1234", "123450", "2301 Hawthorn Road", "12345 Willowbrook", "12345 2301 12345", "12345-12"] {
            assert!(!zip(typed), "{typed}");
        }
    }

    #[test]
    fn a_kind_with_a_name_is_taken_apart() {
        for (typed, kind, rest) in [
            ("giant food", "food", "giant"),
            ("Shell gas station", "fuel", "shell"),
            ("hospital in Willowbrook", "hospital", "willowbrook"),
            ("farmacia cerca de Maplewood", "pharmacy", "maplewood"),
            ("Edgewater-Willowbrook Metro", "station", "edgewater willowbrook"),
            ("fire station 22", "fire", "22"),
            ("church st brendan", "", ""),
            ("St. Brendan church", "worship", "st brendan"),
            ("school st, salem", "", ""),
        ] {
            let expected = (!kind.is_empty()).then(|| (kind, rest.to_string()));
            assert_eq!(split(typed), expected, "{typed}");
        }
    }

    #[test]
    fn addresses_are_cut_to_the_street_and_the_town() {
        for (typed, left) in [
            ("2301 Hawthorn Rd, Willowbrook, OH 12345", "hawthorn rd willowbrook"),
            ("2301a Hawthorn Road Apt 3 Willowbrook Ohio 12345-1234", "hawthorn rd willowbrook"),
            ("Willowbrook OH", "willowbrook"),
            ("Washington, DC", "washington"),
            ("12 Main St, Austin, Texas 78701", "main st austin"),
            ("Portland OR", "portland"),
            ("Lake Michigan", "lake michigan"),
            ("DC", "washington"),
            ("Ohio", "ohio"),
            ("Ohio Avenue", "ohio ave"),
            ("12345", "12345"),
            ("Route 4200", "rte 4200"),
            ("14th Street NW, Washington, DC", "14th st nw washington"),
            ("1400 14th St NW", "14th st nw"),
        ] {
            let typed = plain(typed);
            assert_eq!(bare(&typed.split_whitespace().collect::<Vec<_>>()).join(" "), left, "{typed}");
        }
    }

    #[test]
    fn corners_have_two_streets() {
        for typed in ["Hawthorn Rd & Linden Rd", "Hawthorn Rd/Linden Rd", "corner of Hawthorn Rd and Linden Rd"] {
            assert_eq!(corner(typed).unwrap(), ["Hawthorn Rd", "Linden Rd"], "{typed}");
        }
        assert_eq!(corner("la esquina de Hawthorn y Linden").unwrap(), ["Hawthorn", "Linden"]);
        assert_eq!(corner("Hawthorn at Old Stone Mill").unwrap(), ["Hawthorn", "Old Stone Mill"]);
        for one in ["", "&", "Hawthorn Rd", "Hawthorn Rd &", "and Linden Rd"] {
            assert_eq!(corner(one), None, "{one}");
        }
    }
}
