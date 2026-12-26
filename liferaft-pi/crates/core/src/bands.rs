//! In which part of the air LoRa radios may send, country by country.
//!
//! A radio with the settings of another country can break the law, and nobody
//! around it hears it. So the hub never picks a region by itself. It offers
//! what is usual in the owner's country, and the owner decides.

/// A region as Meshtastic has it. The numbers and limits are from
/// <https://github.com/meshtastic/protobufs/blob/master/meshtastic/config.proto>
/// and <https://meshtastic.org/docs/configuration/radio/lora/>, the countries
/// from <https://meshtastic.org/docs/configuration/region-by-country/>. All of
/// it was read on December 25, 2026.
#[derive(Debug, PartialEq, Eq)]
pub struct Band {
    /// The name in Meshtastic's apps.
    pub name: &'static str,
    /// The same in words.
    pub title: &'static str,
    /// The number in the settings of a radio.
    pub number: u64,
    /// In kilohertz.
    from: u32,
    to: u32,
    /// Where it is usual, with spaces between.
    countries: &'static [&'static str],
}

const EUROPE: &str = "AL AT BA BE BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IT LT LU LV ME MK MT NL NO PL PT RO RS SE \
                      SI SK TR VA ZA";

/// Where a country has two, the first one is more usual there.
pub const BANDS: [Band; 24] = [
    band("US", "United States and Canada", 1, 902_000, 928_000, &["US CA"]),
    band("EU_868", "Europe, 868 MHz", 3, 869_400, 869_650, &[EUROPE, "UA"]),
    band("EU_433", "Europe, 433 MHz", 2, 433_000, 434_000, &[EUROPE]),
    band("ANZ", "Australia, New Zealand and South America", 6, 915_000, 928_000, &["AR AU BR CL CO EC NZ"]),
    band("ANZ_433", "Australia and New Zealand, 433 MHz", 22, 433_050, 434_790, &[]),
    band("NZ_865", "New Zealand, 865 MHz", 11, 864_000, 868_000, &["NZ"]),
    band("BR_902", "Brazil, 902 MHz", 26, 902_000, 907_500, &["BR"]),
    band("CN", "China", 4, 470_000, 510_000, &["CN"]),
    band("IN", "India", 10, 865_000, 867_000, &["IN"]),
    band("JP", "Japan", 5, 920_500, 923_500, &["JP"]),
    band("KZ_863", "Kazakhstan, 863 MHz", 24, 863_000, 868_000, &["KZ"]),
    band("KZ_433", "Kazakhstan, 433 MHz", 23, 433_075, 434_775, &["KZ"]),
    band("MY_919", "Malaysia, 919 MHz", 17, 919_000, 924_000, &["MY"]),
    band("MY_433", "Malaysia, 433 MHz", 16, 433_000, 435_000, &["MY"]),
    band("NP_865", "Nepal", 25, 865_000, 868_000, &["NP"]),
    band("PH_915", "Philippines, 915 MHz", 21, 915_000, 918_000, &["PH"]),
    band("PH_868", "Philippines, 868 MHz", 20, 868_000, 869_400, &["PH"]),
    band("PH_433", "Philippines, 433 MHz", 19, 433_000, 434_700, &[]),
    band("RU", "Russia", 9, 868_700, 869_200, &["RU"]),
    band("SG_923", "Singapore and Indonesia", 18, 917_000, 925_000, &["SG ID"]),
    band("KR", "South Korea", 7, 920_000, 923_000, &["KR"]),
    band("TW", "Taiwan", 8, 920_000, 925_000, &["TW"]),
    band("TH", "Thailand", 12, 920_000, 925_000, &["TH"]),
    band("UA_433", "Ukraine, 433 MHz", 14, 433_000, 434_700, &["UA"]),
];

const fn band(
    name: &'static str,
    title: &'static str,
    number: u64,
    from: u32,
    to: u32,
    countries: &'static [&'static str],
) -> Band {
    Band { name, title, number, from, to, countries }
}

impl Band {
    pub fn named(name: &str) -> Option<&'static Band> {
        BANDS.iter().find(|b| b.name == name)
    }

    /// What people in this country use, the most usual one first. Nothing for
    /// a country that Meshtastic doesn't list.
    pub fn usual(country: &str) -> impl Iterator<Item = &'static Band> {
        BANDS.iter().filter(move |b| b.countries().any(|c| c == country))
    }

    fn countries(&self) -> impl Iterator<Item = &'static str> {
        self.countries.iter().flat_map(|c| c.split_whitespace())
    }

    /// Whether a radio on this frequency, in kilohertz, stays inside.
    pub fn holds(&self, frequency: u32) -> bool {
        (self.from..=self.to).contains(&frequency)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn usual(country: &str) -> Vec<&'static str> {
        Band::usual(country).map(|b| b.name).collect()
    }

    #[test]
    fn every_country_gets_its_own() {
        for (country, names) in [
            ("US", &["US"][..]),
            ("DE", &["EU_868", "EU_433"]),
            ("JP", &["JP"]),
            ("NZ", &["ANZ", "NZ_865"]),
            ("BR", &["ANZ", "BR_902"]),
            ("PH", &["PH_915", "PH_868"]),
            // The list says nothing about it, so the hub doesn't guess.
            ("KE", &[]),
            ("", &[]),
        ] {
            assert_eq!(usual(country), names, "{country}");
        }
        assert_eq!(usual("UA"), ["EU_868", "UA_433"], "at 433 MHz it has a band of its own");
    }

    #[test]
    fn the_table_holds_together() {
        let numbers: BTreeSet<u64> = BANDS.iter().map(|b| b.number).collect();
        let names: BTreeSet<&str> = BANDS.iter().map(|b| b.name).collect();
        assert_eq!((numbers.len(), names.len()), (BANDS.len(), BANDS.len()));
        assert!(BANDS.iter().all(|b| b.from < b.to));
        for code in BANDS.iter().flat_map(Band::countries) {
            assert!(crate::locale::Country::get(code).is_some(), "{code}");
        }
        assert_eq!(Band::named("US").unwrap().number, 1);
        assert!(Band::named("XX").is_none() && Band::named("").is_none());
    }

    #[test]
    fn a_radio_from_elsewhere_stands_out() {
        let (home, europe) = (Band::named("US").unwrap(), Band::named("EU_868").unwrap());
        assert!(home.holds(910_525) && !home.holds(869_618));
        assert!(europe.holds(869_618) && !europe.holds(910_525));
    }
}
