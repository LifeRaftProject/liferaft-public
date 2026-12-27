//! Keep the same limits as the offline planner. No names, free text or credentials.
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Saved {
    version: u8,
    plan: Plan,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Plan {
    wh: f64,
    usable: f64,
    soc: f64,
    reserve: f64,
    efficiency: f64,
    idle: f64,
    start: u8,
    days: u8,
    panels: u16,
    panel_watts: f64,
    sun: f64,
    #[serde(rename = "yield")]
    solar_yield: f64,
    charging: f64,
    charge_hours: f64,
    charge_start: u8,
    cap: f64,
    limit: f64,
    peak: f64,
    loads: Vec<Load>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Load {
    name: String,
    watts: f64,
    hours: f64,
    start: u8,
    duty: f64,
    surge: f64,
}

fn within(value: f64, max: f64) -> bool {
    (0.0..=max).contains(&value)
}

pub(super) fn valid(input: &str) -> bool {
    if input.len() > 16_000 {
        return false;
    }
    let Ok(Saved { version: 1, plan: p }) = serde_json::from_str(input) else {
        return false;
    };
    (1.0..=1e7).contains(&p.wh)
        && (1.0..=100.0).contains(&p.usable)
        && (1.0..=100.0).contains(&p.efficiency)
        && within(p.soc, 100.0)
        && within(p.reserve, 100.0)
        && within(p.idle, 1e5)
        && p.start < 24
        && matches!(p.days, 1 | 3 | 7)
        && p.panels <= 999
        && within(p.panel_watts, 5000.0)
        && within(p.sun, 12.0)
        && within(p.solar_yield, 100.0)
        && within(p.charging, 1e6)
        && p.charge_start < 24
        && within(p.charge_hours, 24.0)
        && within(p.cap, 1e6)
        && within(p.limit, 1e7)
        && within(p.peak, 1e7)
        && p.loads.len() <= 100
        && p.loads.iter().all(|l| {
            matches!(
                l.name.as_str(),
                "Refrigerator"
                    | "Starlink"
                    | "Life Raft"
                    | "Phone"
                    | "Laptop"
                    | "CPAP"
                    | "Fan"
                    | "Radio"
                    | "Lighting"
                    | "Server"
                    | "Custom"
                    | "Radio standby"
                    | "Radio receive"
                    | "Radio transmit"
            ) && within(l.watts, 1e6)
                && within(l.hours, 24.0)
                && l.start < 24
                && within(l.duty, 100.0)
                && within(l.surge, 1e7)
                && (l.surge == 0.0 || l.surge >= l.watts)
        })
}
