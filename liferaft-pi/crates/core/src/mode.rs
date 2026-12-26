//! What the hub is for right now.
//!
//! The owner picks one of six modes. Each changes a few fixed things, all of
//! them are listed on the dashboard, and picking another mode undoes them. The
//! hub may suggest a mode. It never changes over by itself, and it never turns
//! on guest Wi-Fi or sends anything because the power or the internet is out.

use crate::health::{Health, Saver};
use crate::net::MINUTES;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(from = "String", into = "String")]
pub enum Mode {
    #[default]
    Normal,
    /// The power or the internet is out.
    Outage,
    /// People need to know what to do.
    Emergency,
    /// The battery has to last.
    PowerSaver,
    /// Away from home.
    Travel,
    /// Back to normal, step by step.
    Recovery,
}

/// A later version may know more modes. After going back to this one, they
/// count as the normal one.
impl From<String> for Mode {
    fn from(code: String) -> Mode {
        Mode::from_code(&code).unwrap_or_default()
    }
}

impl From<Mode> for String {
    fn from(mode: Mode) -> String {
        mode.code().into()
    }
}

impl Mode {
    pub const ALL: [Mode; 6] =
        [Mode::Normal, Mode::Outage, Mode::Emergency, Mode::PowerSaver, Mode::Travel, Mode::Recovery];

    pub fn code(self) -> &'static str {
        match self {
            Mode::Normal => "normal",
            Mode::Outage => "outage",
            Mode::Emergency => "emergency",
            Mode::PowerSaver => "power-saver",
            Mode::Travel => "travel",
            Mode::Recovery => "recovery",
        }
    }

    pub fn from_code(code: &str) -> Option<Mode> {
        Mode::ALL.into_iter().find(|m| m.code() == code)
    }

    pub fn name(self) -> &'static str {
        match self {
            Mode::Normal => "Normal",
            Mode::Outage => "Outage",
            Mode::Emergency => "Emergency",
            Mode::PowerSaver => "Power saver",
            Mode::Travel => "Travel",
            Mode::Recovery => "Recovery",
        }
    }

    /// When to choose it.
    pub fn when(self) -> &'static str {
        match self {
            Mode::Normal => "For every day.",
            Mode::Outage => "The power, the internet or both are out.",
            Mode::Emergency => "Something serious is happening, and people need to know what to do.",
            Mode::PowerSaver => "The battery has to last as long as possible.",
            Mode::Travel => "The hub is with you, away from home.",
            Mode::Recovery => "It is over, and you want to get back to normal step by step.",
        }
    }

    /// Everything that is different from normal, for the owner. Whatever a
    /// mode does has to stand here.
    pub fn does(self, choice: Choice) -> Vec<&'static str> {
        let media = match choice.media {
            true => "Music and videos still play, which takes the most power.",
            false => "Music and videos don't play.",
        };
        match self {
            Mode::Normal => vec!["The hub works the way you set it up.", "Guest Wi-Fi is on only when you turn it on."],
            Mode::Outage => vec![
                "The hub saves power, unless it has a battery that says it is charging. It runs slower, its lights go off, it closes books sooner, and its monthly look at the library waits.",
                media,
                "“Power is out” comes first on the guest page.",
                "Home begins with your checklist for a power outage.",
            ],
            Mode::Emergency => vec![
                "All your notices stand at the top of the guest page. After them come emergencies, first aid and phone numbers.",
                "Home begins with the Incident Desk, your checklists and the people in your group.",
                "Nothing goes out by itself. Guest Wi-Fi, notices and radio messages wait until you send them.",
            ],
            Mode::PowerSaver => vec![
                "The hub always saves power. It runs slower, its lights go off, it closes books sooner, and its monthly look at the library waits.",
                media,
            ],
            Mode::Travel => vec![
                "Guests don't see where distances on your map begin, your radios, or phone numbers and places near your home. Answers by radio leave those numbers out too.",
                "The maintenance door stays closed. A key that you let in before counts again afterwards.",
                "Everything else works as usual, because the hub needs no home network and no internet.",
            ],
            Mode::Recovery => vec![
                "A list shows what is still different from every day, and leads you back.",
                "Nothing is deleted. The Incident Desk, your messages and the list of what happened stay as they are.",
            ],
        }
    }

    /// What the owner starts from.
    pub fn usual(self) -> Choice {
        let minutes = match self {
            Mode::Normal | Mode::Travel | Mode::Recovery => 120,
            Mode::Outage => 60,
            Mode::Emergency => 240,
            Mode::PowerSaver => 30,
        };
        Choice { minutes, media: false }
    }

    /// Whether this mode has its own mind about saving power.
    pub fn saves(self) -> bool {
        matches!(self, Mode::Outage | Mode::PowerSaver)
    }

    /// How the hub treats its battery now. `own` is what the owner has chosen
    /// for every day.
    pub fn saver(self, own: Saver, health: &Health) -> Saver {
        // A battery that is charging means that there is power.
        let charging = health.battery.is_some_and(|b| b.charging);
        if self == Mode::PowerSaver || (self == Mode::Outage && !charging) { Saver::On } else { own }
    }

    /// On other people's networks nobody has to be able to knock.
    pub fn shuts_the_door(self) -> bool {
        self == Mode::Travel
    }

    /// Guests don't get what only makes sense near the owner's home, or tells
    /// where that is.
    pub fn hides_home(self) -> bool {
        self == Mode::Travel
    }

    /// The things on the guest page that come first, by their names there.
    pub fn first(self) -> &'static [&'static str] {
        match self {
            Mode::Outage => &["power"],
            Mode::Emergency => &["emergencies", "medical", "help"],
            _ => &[],
        }
    }

    /// Which mode may fit better. Only a battery that says how it is doing can
    /// tell whether there is power.
    pub fn hint(self, health: &Health) -> Option<Mode> {
        let charging = health.battery?.charging;
        match self {
            Mode::Normal if !charging => Some(Mode::Outage),
            Mode::Outage | Mode::PowerSaver if charging => Some(Mode::Recovery),
            _ => None,
        }
    }
}

/// What the owner can change about a mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choice {
    /// How long guest Wi-Fi stays on, unless the owner picks another time.
    pub minutes: u32,
    /// Music and videos play although the hub saves power.
    #[serde(default)]
    pub media: bool,
}

/// The mode of the hub, and what the owner has changed about all of them.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Modes {
    pub now: Mode,
    /// Since when, in seconds since 1970. Zero if nobody ever changed it.
    pub since: i64,
    choices: BTreeMap<Mode, Choice>,
}

impl Modes {
    pub fn choice(&self, mode: Mode) -> Choice {
        let usual = mode.usual();
        self.choices.get(&mode).copied().filter(|c| MINUTES.contains(&c.minutes)).unwrap_or(usual)
    }

    /// Keeps what the owner has chosen. False if that isn't one of the times.
    pub fn choose(&mut self, mode: Mode, choice: Choice) -> bool {
        let choice = Choice { media: choice.media && mode.saves(), ..choice };
        let good = MINUTES.contains(&choice.minutes);
        if good && choice == mode.usual() {
            self.choices.remove(&mode);
        } else if good {
            self.choices.insert(mode, choice);
        }
        good
    }

    /// The choices of another hub or another day. The mode stays as it is.
    pub fn take_choices(&mut self, from: Modes) {
        self.choices = from.choices;
    }

    /// Whether music and videos have to wait while the hub saves power.
    pub fn quiet(&self, saving: bool) -> bool {
        saving && !self.choice(self.now).media
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::health::Battery;

    fn with_battery(percent: u8, charging: bool) -> Health {
        Health { battery: Some(Battery { percent, charging }), ..Health::default() }
    }

    #[test]
    fn every_mode_can_be_named_and_says_what_it_does() {
        for mode in Mode::ALL {
            assert_eq!(Mode::from_code(mode.code()), Some(mode));
            let line = serde_json::to_string(&mode).unwrap();
            assert_eq!((line.as_str(), serde_json::from_str(&line).unwrap()), (&*format!("\"{}\"", mode.code()), mode));
            assert!(!mode.name().is_empty() && mode.when().ends_with('.'));
            let does = mode.does(mode.usual());
            assert!(does.len() >= 2 && does.iter().all(|d| d.ends_with('.')), "{mode:?}");
            // Whatever it changes has to be in the words.
            let words = does.join(" ");
            assert_eq!(mode.saves(), words.contains("saves power"), "{mode:?}");
            assert_eq!(mode.saves(), words.contains("Music and videos don't play."), "{mode:?}");
            assert_eq!(mode.shuts_the_door(), words.contains("maintenance door stays closed"), "{mode:?}");
            assert_eq!(mode.hides_home(), words.contains("Guests don't see"), "{mode:?}");
            assert_eq!(!mode.first().is_empty(), words.contains("guest page"), "{mode:?}");
            assert!(MINUTES.contains(&mode.usual().minutes));
        }
        // From a version that knows more of them.
        assert_eq!(serde_json::from_str::<Mode>("\"storm\"").unwrap(), Mode::Normal);
    }

    #[test]
    fn only_some_modes_save_power_by_themselves() {
        let none = Health::default();
        for own in [Saver::Off, Saver::Auto, Saver::On] {
            for mode in [Mode::Normal, Mode::Emergency, Mode::Travel, Mode::Recovery] {
                assert_eq!(mode.saver(own, &none), own);
            }
            assert_eq!(Mode::PowerSaver.saver(own, &with_battery(90, true)), Saver::On);
            assert_eq!(Mode::Outage.saver(own, &none), Saver::On);
            assert_eq!(Mode::Outage.saver(own, &with_battery(90, false)), Saver::On);
            assert_eq!(Mode::Outage.saver(own, &with_battery(90, true)), own, "there is power");
        }
    }

    #[test]
    fn the_hub_suggests_only_what_it_can_know() {
        for mode in Mode::ALL {
            assert_eq!(mode.hint(&Health::default()), None, "most hubs can't tell");
        }
        assert_eq!(Mode::Normal.hint(&with_battery(80, false)), Some(Mode::Outage));
        assert_eq!(Mode::Normal.hint(&with_battery(80, true)), None);
        assert_eq!(Mode::Outage.hint(&with_battery(80, true)), Some(Mode::Recovery));
        assert_eq!(Mode::PowerSaver.hint(&with_battery(80, false)), None);
        assert_eq!(Mode::Emergency.hint(&with_battery(80, true)), None);
    }

    #[test]
    fn the_owner_can_change_a_few_things() {
        let mut modes = Modes::default();
        assert_eq!(modes.choice(Mode::PowerSaver), Choice { minutes: 30, media: false });
        assert!(!modes.choose(Mode::PowerSaver, Choice { minutes: 31, media: true }));
        assert!(modes.choose(Mode::PowerSaver, Choice { minutes: 60, media: true }));
        assert!(modes.choose(Mode::Emergency, Choice { minutes: 60, media: true }));
        assert!(!modes.choice(Mode::Emergency).media, "it follows the saver of every day");
        assert!(modes.quiet(true) && !modes.quiet(false));
        modes.now = Mode::PowerSaver;
        assert!(!modes.quiet(true));

        let line = serde_json::to_string(&modes).unwrap();
        assert_eq!(serde_json::from_str::<Modes>(&line).unwrap(), modes, "{line}");
        let odd = r#"{"now":"storm","since":7,"choices":{"travel":{"minutes":77},"outage":{"minutes":5}},"more":1}"#;
        let odd: Modes = serde_json::from_str(odd).unwrap();
        assert_eq!(
            (odd.now, odd.choice(Mode::Travel), odd.choice(Mode::Outage).minutes),
            (Mode::Normal, Mode::Travel.usual(), 5)
        );

        let mut other = Modes { now: Mode::Travel, ..Modes::default() };
        other.take_choices(modes.clone());
        assert_eq!((other.now, other.choice(Mode::PowerSaver)), (Mode::Travel, modes.choice(Mode::PowerSaver)));
        assert!(
            modes.choose(Mode::PowerSaver, Mode::PowerSaver.usual()) && !modes.choices.contains_key(&Mode::PowerSaver)
        );
    }
}
