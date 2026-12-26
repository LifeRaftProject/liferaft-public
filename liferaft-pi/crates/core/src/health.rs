//! How the device is doing, in numbers and in words for the owner.

use crate::bulletin::Clock;
use serde::{Deserialize, Serialize};

/// What the Pi says about the power it gets.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Supply {
    Good,
    /// Too low at some moment since the last start.
    WasLow,
    Low,
}

impl Supply {
    /// Reads the number that `vcgencmd get_throttled` prints.
    pub fn from_bits(bits: u32) -> Supply {
        match bits {
            b if b & 0x1 != 0 => Supply::Low,
            b if b & 0x1_0000 != 0 => Supply::WasLow,
            _ => Supply::Good,
        }
    }
}

/// A battery that can say how full it is. Most power banks can't.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Battery {
    pub percent: u8,
    pub charging: bool,
}

/// `None` means it can't be measured here.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Health {
    /// The processor, in degrees Celsius.
    pub heat: Option<f64>,
    pub supply: Option<Supply>,
    pub battery: Option<Battery>,
    /// Bytes free and in total where the library is.
    pub storage: Option<(u64, u64)>,
    /// Faults the file system has found on the card.
    pub card_faults: Option<u64>,
    /// Parts of the hub that should run and don't.
    pub stopped: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Good,
    /// Works, but the owner should have a look.
    Look,
    Bad,
}

/// One line of the self-check.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Finding {
    pub what: String,
    pub level: Level,
    /// How it is, and what to do if it isn't good.
    pub text: String,
}

impl Finding {
    pub fn new(what: &str, level: Level, text: impl Into<String>) -> Finding {
        Finding { what: what.into(), level, text: text.into() }
    }
}

/// Less than this and new files or updates no longer fit.
pub const LITTLE_ROOM: u64 = 500_000_000;

impl Health {
    /// What can be measured, as lines for the dashboard and the screen.
    pub fn findings(&self) -> Vec<Finding> {
        let stopped = |name: &String| Finding::new(name, Level::Bad, "Not running. The hub starts it again by itself.");
        let mut out: Vec<Finding> = self.stopped.iter().map(stopped).collect();
        if let Some(c) = self.heat {
            let shown = format!("{c:.0} °C ({:.0} °F).", c * 1.8 + 32.0);
            out.push(match c {
                c if c >= 80.0 => Finding::new(
                    "Temperature",
                    Level::Bad,
                    format!("{shown} Too hot. Move it out of the sun and give it air."),
                ),
                c if c >= 70.0 => Finding::new("Temperature", Level::Look, format!("{shown} Warm. Give it some air.")),
                _ => Finding::new("Temperature", Level::Good, shown),
            });
        }
        if let Some(supply) = self.supply {
            let (level, text) = match supply {
                Supply::Good => (Level::Good, "Steady since the last start."),
                Supply::WasLow => (
                    Level::Look,
                    "It was too low for a moment. If that happens again, use a shorter cable or a stronger supply.",
                ),
                Supply::Low => {
                    (Level::Bad, "Too low right now, which can damage files. Use a shorter cable or a stronger supply.")
                }
            };
            out.push(Finding::new("Power supply", level, text));
        }
        if let Some(b) = self.battery {
            let doing = if b.charging { "charging" } else { "in use" };
            let level = match b.percent {
                _ if b.charging => Level::Good,
                0..=10 => Level::Bad,
                11..=30 => Level::Look,
                _ => Level::Good,
            };
            out.push(Finding::new("Battery", level, format!("{}%, {doing}.", b.percent)));
        }
        if let Some((free, all)) = self.storage {
            let level = if free < LITTLE_ROOM { Level::Look } else { Level::Good };
            let more = if free < LITTLE_ROOM { " Too little room for updates." } else { "" };
            out.push(Finding::new("Storage", level, format!("{} free of {}.{more}", size(free), size(all))));
        }
        if let Some(faults) = self.card_faults.filter(|n| *n > 0) {
            let text = format!(
                "The card has reported {faults} {}. Save a backup now and make a spare card.",
                if faults == 1 { "fault" } else { "faults" }
            );
            out.push(Finding::new("Memory card", Level::Bad, text));
        }
        out
    }
}

/// The clock as a line of the self-check.
pub fn clock(clock: Clock, shown: &str) -> Finding {
    let (level, text) = match clock {
        Clock::Unchecked => (Level::Look, "Nobody has checked it since the last start."),
        Clock::Owner => (Level::Good, "Checked by you."),
        Clock::Chip => (Level::Good, "Kept by the clock battery."),
        Clock::Internet => (Level::Good, "Set over the internet."),
    };
    Finding::new("Clock", level, format!("{shown}. {text}"))
}

/// "2.9 MB", the way phones show it.
pub fn size(bytes: u64) -> String {
    let mb = bytes as f64 / 1e6;
    match mb {
        m if m < 0.1 => format!("{} KB", (bytes / 1000).max(1)),
        m if m < 10.0 => format!("{m:.1} MB"),
        m if m < 1000.0 => format!("{m:.0} MB"),
        m if m < 100_000.0 => format!("{:.1} GB", m / 1000.0),
        m => format!("{:.0} GB", m / 1000.0),
    }
}

/// How the hub should treat its battery.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Saver {
    Off,
    /// On by itself when the battery runs low or the supply is too weak.
    #[default]
    Auto,
    On,
}

/// Below this a battery in use turns the saver on, and above [`ENOUGH`] it
/// goes off again. The gap keeps it from switching back and forth.
const LOW: u8 = 40;
const ENOUGH: u8 = 50;
/// At this charge the hub shuts down properly, before the power just stops.
const EMPTY: u8 = 4;

impl Saver {
    pub fn wanted(self, health: &Health, saving: bool) -> bool {
        match self {
            Saver::Off => false,
            Saver::On => true,
            Saver::Auto => {
                let low = health.battery.is_some_and(|b| !b.charging && b.percent < if saving { ENOUGH } else { LOW });
                low || health.supply == Some(Supply::Low)
            }
        }
    }
}

/// Work that mustn't be cut off needs more than a little battery.
pub fn lasts(health: &Health) -> bool {
    health.battery.is_none_or(|b| b.charging || b.percent >= 20)
}

pub fn nearly_empty(health: &Health) -> bool {
    health.battery.is_some_and(|b| !b.charging && b.percent <= EMPTY)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn battery(percent: u8, charging: bool) -> Health {
        Health { battery: Some(Battery { percent, charging }), ..Health::default() }
    }

    #[test]
    fn power_bits_are_read_like_the_pi_writes_them() {
        assert_eq!(Supply::from_bits(0), Supply::Good);
        assert_eq!(Supply::from_bits(0x50000), Supply::WasLow);
        assert_eq!(Supply::from_bits(0x50005), Supply::Low);
        assert_eq!(Supply::from_bits(0x80000), Supply::Good, "warm once is not a power problem");
    }

    #[test]
    fn the_worst_things_say_what_to_do() {
        let bad = Health {
            heat: Some(84.2),
            supply: Some(Supply::Low),
            battery: Some(Battery { percent: 8, charging: false }),
            storage: Some((100_000_000, 119_000_000_000)),
            card_faults: Some(3),
            stopped: vec![],
        };
        let found = bad.findings();
        assert_eq!(found.len(), 5);
        assert!(found.iter().all(|f| f.level != Level::Good));
        assert!(found[0].text.starts_with("84 °C (184 °F). Too hot."), "{}", found[0].text);
        assert!(found[4].text.contains("3 faults") && found[4].text.contains("backup"));
        let good = Health {
            heat: Some(45.0),
            supply: Some(Supply::Good),
            storage: Some((90_000_000_000, 119_000_000_000)),
            card_faults: Some(0),
            ..Health::default()
        };
        assert!(good.findings().iter().all(|f| f.level == Level::Good));
        assert!(Health::default().findings().is_empty(), "what can't be measured isn't mentioned");
    }

    #[test]
    fn the_saver_does_not_flicker() {
        let auto = Saver::Auto;
        assert!(!auto.wanted(&battery(41, false), false));
        assert!(auto.wanted(&battery(39, false), false));
        assert!(auto.wanted(&battery(45, false), true), "stays on until there is enough");
        assert!(!auto.wanted(&battery(50, false), true));
        assert!(!auto.wanted(&battery(10, true), true), "charging");
        assert!(auto.wanted(&Health { supply: Some(Supply::Low), ..Health::default() }, false));
        assert!(!auto.wanted(&Health::default(), false));
        assert!(Saver::On.wanted(&battery(100, true), false) && !Saver::Off.wanted(&battery(5, false), true));
        assert!(
            nearly_empty(&battery(4, false)) && !nearly_empty(&battery(4, true)) && !nearly_empty(&battery(5, false))
        );
    }

    #[test]
    fn sizes_read_like_on_a_phone() {
        assert_eq!(size(2_903_000), "2.9 MB");
        assert_eq!(size(3_570_000_000), "3.6 GB");
        assert_eq!(size(400), "1 KB");
        assert_eq!(size(117_300_000_000), "117 GB");
    }
}
