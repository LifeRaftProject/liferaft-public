//! Small calculators that work without internet. The safety numbers come from
//! the CDC and FDA sheets in the library and are named beside each function.

use std::f64::consts::PI;

/// How much household bleach (unscented, 5% to 9%) makes water safe.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct Bleach {
    pub drops: u32,
    /// Quarter teaspoons, for amounts nobody wants to count in drops.
    pub quarter_teaspoons: Option<u32>,
    pub wait_minutes: u32,
}

pub const LITERS_PER_GALLON: f64 = 3.785_411_784;

/// CDC, "Make Water Safe During an Emergency" (CS334749-A): 8 drops per gallon
/// of clear water, 16 drops or 1/4 teaspoon if it is cloudy, wait 30 minutes.
pub fn bleach(gallons: f64, cloudy: bool) -> Option<Bleach> {
    if !(0.1..=100.0).contains(&gallons) {
        return None;
    }
    let drops = (gallons * if cloudy { 16.0 } else { 8.0 }).round().max(1.0) as u32;
    let quarters = f64::from(drops) / 16.0;
    // Only offer spoons when they measure the same amount as the drops.
    let quarter_teaspoons =
        (drops >= 16 && (quarters - quarters.round()).abs() < 0.13).then_some(quarters.round() as u32);
    Some(Bleach { drops, quarter_teaspoons, wait_minutes: 30 })
}

/// Hours a battery runs a load. `usable` is the share of the label that
/// reaches the load, usually 0.8 for a power station.
pub fn runtime_hours(battery_wh: f64, usable: f64, watts: f64) -> Option<f64> {
    let sane =
        (1.0..=100_000.0).contains(&battery_wh) && (0.1..=1.0).contains(&usable) && (0.1..=10_000.0).contains(&watts);
    sane.then(|| battery_wh * usable / watts)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Cold {
    /// Still inside the time the sheet gives, if the door stayed closed.
    Safe,
    /// Past it. Check the temperature.
    Check,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
pub struct Food {
    pub refrigerator: Cold,
    pub freezer_half: Cold,
    pub freezer_full: Cold,
}

/// FDA, "Food and Water Safety During Power Outages and Floods", page 2: about
/// 4 hours in an unopened refrigerator, 48 hours in a full freezer and 24 in a
/// half-full one.
pub fn food(hours_without_power: f64) -> Option<Food> {
    if !(0.0..=24.0 * 60.0).contains(&hours_without_power) {
        return None;
    }
    let within = |limit: f64| if hours_without_power <= limit { Cold::Safe } else { Cold::Check };
    Some(Food { refrigerator: within(4.0), freezer_half: within(24.0), freezer_full: within(48.0) })
}

/// How the air feels, in degrees Fahrenheit, and what it does.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Feels {
    Cold(f64, Skin),
    /// Between the two charts: about what the thermometer says.
    Mild,
    Hot(f64, Heat),
    /// It's hot, and nobody can say how hot it feels without the humidity.
    HowHumid,
}

/// What cold wind does to bare skin.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Skin {
    /// The air is above freezing, so skin can't freeze.
    Safe,
    /// It takes longer than the chart shows.
    Slow,
    FreezesIn30,
    FreezesIn10,
    FreezesIn5,
}

/// National Weather Service, wind chill chart of November 1, 2001: the wind in
/// miles per hour, and the warmest air in which bare skin freezes within 30,
/// 10 and 5 minutes. Between the columns, the borders are where the chart has
/// them drawn, rounded to the safe side.
const FROST: [(f64, [f64; 3]); 12] = [
    (5.0, [-8.0, -37.0, f64::MIN]),
    (10.0, [-2.0, -22.0, f64::MIN]),
    (15.0, [2.0, -17.0, -37.0]),
    (20.0, [3.0, -12.0, -32.0]),
    (25.0, [3.0, -8.0, -27.0]),
    (30.0, [7.0, -7.0, -22.0]),
    (35.0, [7.0, -3.0, -18.0]),
    (40.0, [7.0, -2.0, -17.0]),
    (45.0, [8.0, -2.0, -13.0]),
    (50.0, [9.0, -1.0, -12.0]),
    (55.0, [12.0, 2.0, -12.0]),
    (60.0, [13.0, 3.0, -8.0]),
];

fn skin(fahrenheit: f64, mph: f64) -> Skin {
    // Wind between two rows counts as the stronger one.
    let row = FROST.iter().find(|(wind, _)| mph <= *wind).unwrap_or(&FROST[11]);
    let [thirty, ten, five] = row.1;
    match fahrenheit {
        t if t >= 32.0 => Skin::Safe,
        t if t <= five => Skin::FreezesIn5,
        t if t <= ten => Skin::FreezesIn10,
        t if t <= thirty => Skin::FreezesIn30,
        _ => Skin::Slow,
    }
}

/// The same chart, for up to 50 degrees and more than 3 miles per hour.
fn wind_chill(fahrenheit: f64, mph: f64) -> f64 {
    if mph <= 3.0 {
        return fahrenheit;
    }
    let wind = mph.powf(0.16);
    35.74 + 0.6215 * fahrenheit - 35.75 * wind + 0.4275 * fahrenheit * wind
}

/// The classes of the National Weather Service. In full sun it feels up to 15
/// degrees hotter.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Heat {
    /// Below 80 degrees.
    Low,
    Caution,
    ExtremeCaution,
    Danger,
    ExtremeDanger,
}

fn heat(index: f64) -> Heat {
    match index.round() {
        i if i >= 125.0 => Heat::ExtremeDanger,
        i if i >= 103.0 => Heat::Danger,
        i if i >= 90.0 => Heat::ExtremeCaution,
        i if i >= 80.0 => Heat::Caution,
        _ => Heat::Low,
    }
}

/// National Weather Service, "The Heat Index Equation" (Rothfusz, 1990), with
/// its adjustments for very dry and very humid air.
fn heat_index(t: f64, humidity: f64) -> f64 {
    let h = humidity;
    let simple = f64::midpoint(0.5 * (t + 61.0 + (t - 68.0) * 1.2 + h * 0.094), t);
    if simple < 80.0 {
        return simple;
    }
    let index =
        -42.379 + 2.04901523 * t + 10.14333127 * h - 0.22475541 * t * h - 0.00683783 * t * t - 0.05481717 * h * h
            + 0.00122874 * t * t * h
            + 0.00085282 * t * h * h
            - 0.00000199 * t * t * h * h;
    if h < 13.0 && (80.0..=112.0).contains(&t) {
        index - (13.0 - h) / 4.0 * ((17.0 - (t - 95.0).abs()) / 17.0).sqrt()
    } else if h > 85.0 && (80.0..=87.0).contains(&t) {
        index + (h - 85.0) / 10.0 * ((87.0 - t) / 5.0)
    } else {
        index
    }
}

/// The highest number in the chart. Everything above it is just as bad.
pub const HOTTEST: f64 = 137.0;

/// How cold or hot it feels: wind counts up to 50 degrees, humidity from 80.
pub fn feels(fahrenheit: f64, mph: f64, humidity: Option<f64>) -> Option<Feels> {
    let sane = (-60.0..=130.0).contains(&fahrenheit)
        && (0.0..=200.0).contains(&mph)
        && humidity.is_none_or(|h| (0.0..=100.0).contains(&h));
    sane.then(|| match (fahrenheit, humidity) {
        (t, _) if t <= 50.0 => Feels::Cold(wind_chill(t, mph), skin(t, mph)),
        (t, _) if t < 80.0 => Feels::Mild,
        (_, None) => Feels::HowHumid,
        (t, Some(h)) => {
            let index = heat_index(t, h);
            Feels::Hot(index.min(HOTTEST), heat(index))
        }
    })
}

/// Sunrise and sunset for a day, in minutes after midnight UTC. `None` when
/// the sun doesn't rise or set that day. Good to about a minute, from the
/// equations NOAA publishes for its solar calculator.
pub fn sun(date: jiff::civil::Date, latitude: f64, longitude: f64) -> Option<(f64, f64)> {
    let days = f64::from(date.day_of_year());
    let leap = if date.in_leap_year() { 366.0 } else { 365.0 };
    let moment = |guess: f64| {
        // Fraction of the year, in radians, at the time being worked out.
        let g = 2.0 * PI / leap * (days - 1.0 + (guess / 60.0 - 12.0) / 24.0);
        let equation = 229.18
            * (0.000075 + 0.001868 * g.cos()
                - 0.032077 * g.sin()
                - 0.014615 * (2.0 * g).cos()
                - 0.040849 * (2.0 * g).sin());
        let tilt = 0.006918 - 0.399912 * g.cos() + 0.070257 * g.sin() - 0.006758 * (2.0 * g).cos()
            + 0.000907 * (2.0 * g).sin()
            - 0.002697 * (3.0 * g).cos()
            + 0.00148 * (3.0 * g).sin();
        let (lat, zenith) = (latitude.to_radians(), 90.833_f64.to_radians());
        let hour = zenith.cos() / (lat.cos() * tilt.cos()) - lat.tan() * tilt.tan();
        (-1.0..=1.0).contains(&hour).then(|| (equation, hour.acos().to_degrees()))
    };
    let find = |sign: f64| {
        let mut at = 720.0 - 4.0 * longitude;
        for _ in 0..3 {
            let (equation, hour) = moment(at)?;
            at = 720.0 - 4.0 * (longitude + sign * hour) - equation;
        }
        Some(at)
    };
    Some((find(1.0)?, find(-1.0)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;

    #[test]
    fn bleach_matches_the_cdc_sheet() {
        assert_eq!(bleach(1.0, false).unwrap().drops, 8);
        let cloudy = bleach(1.0, true).unwrap();
        assert_eq!((cloudy.drops, cloudy.quarter_teaspoons, cloudy.wait_minutes), (16, Some(1), 30));
        assert_eq!(bleach(5.0, false).unwrap(), Bleach { drops: 40, quarter_teaspoons: None, wait_minutes: 30 });
        assert_eq!(bleach(8.0, false).unwrap().quarter_teaspoons, Some(4));
        assert_eq!(bleach(1.0 / LITERS_PER_GALLON, false).unwrap().drops, 2);
        for bad in [0.0, -1.0, 101.0, f64::NAN, f64::INFINITY] {
            assert!(bleach(bad, false).is_none(), "{bad}");
        }
    }

    #[test]
    fn spoons_never_differ_much_from_the_drops() {
        for tenths in 1..=1000 {
            for cloudy in [false, true] {
                let b = bleach(f64::from(tenths) / 10.0, cloudy).unwrap();
                if let Some(q) = b.quarter_teaspoons {
                    let off = (f64::from(q) * 16.0 - f64::from(b.drops)).abs() / f64::from(b.drops);
                    assert!(off <= 0.12, "{b:?}");
                }
            }
        }
    }

    #[test]
    fn battery_time_matches_the_plan() {
        // The Dec 18 plan: 288 Wh, 80% usable, 5 W runs 46.1 hours.
        let hours = runtime_hours(288.0, 0.8, 5.0).unwrap();
        assert!((hours - 46.08).abs() < 0.01);
        assert!(runtime_hours(288.0, 0.8, 0.0).is_none());
        assert!(runtime_hours(f64::NAN, 0.8, 5.0).is_none());
    }

    #[test]
    fn food_times_match_the_fda_sheet() {
        let at = |h: f64| food(h).unwrap();
        assert_eq!(at(4.0), Food { refrigerator: Cold::Safe, freezer_half: Cold::Safe, freezer_full: Cold::Safe });
        assert_eq!(at(4.1).refrigerator, Cold::Check);
        assert_eq!((at(24.5).freezer_half, at(24.5).freezer_full), (Cold::Check, Cold::Safe));
        assert_eq!(at(49.0).freezer_full, Cold::Check);
        assert!(food(-1.0).is_none() && food(f64::NAN).is_none());
    }

    /// The whole chart of the National Weather Service. A star stands before
    /// numbers in the zone of 30 minutes, two for 10 and three for 5.
    #[test]
    fn cold_matches_the_wind_chill_chart() {
        let chart = "
             5  36  31  25  19  13   7   1  -5 -11 -16 *-22 *-28 *-34 *-40 *-46 *-52 **-57 **-63
            10  34  27  21  15   9   3  -4 -10 -16 *-22 *-28 *-35 *-41 **-47 **-53 **-59 **-66 **-72
            15  32  25  19  13   6   0  -7 -13 *-19 *-26 *-32 *-39 **-45 **-51 **-58 **-64 ***-71 ***-77
            20  30  24  17  11   4  -2  -9 -15 *-22 *-29 *-35 **-42 **-48 **-55 **-61 ***-68 ***-74 ***-81
            25  29  23  16   9   3  -4 -11 -17 *-24 *-31 **-37 **-44 **-51 **-58 ***-64 ***-71 ***-78 ***-84
            30  28  22  15   8   1  -5 -12 *-19 *-26 *-33 **-39 **-46 **-53 ***-60 ***-67 ***-73 ***-80 ***-87
            35  28  21  14   7   0  -7 -14 *-21 *-27 **-34 **-41 **-48 ***-55 ***-62 ***-69 ***-76 ***-82 ***-89
            40  27  20  13   6  -1  -8 -15 *-22 *-29 **-36 **-43 **-50 ***-57 ***-64 ***-71 ***-78 ***-84 ***-91
            45  26  19  12   5  -2  -9 -16 *-23 *-30 **-37 **-44 ***-51 ***-58 ***-65 ***-72 ***-79 ***-86 ***-93
            50  26  19  12   4  -3 -10 -17 *-24 *-31 **-38 **-45 ***-52 ***-60 ***-67 ***-74 ***-81 ***-88 ***-95
            55  25  18  11   4  -3 -11 *-18 *-25 **-32 **-39 **-46 ***-54 ***-61 ***-68 ***-75 ***-82 ***-89 ***-97
            60  25  17  10   3  -4 -11 *-19 *-26 **-33 **-40 ***-48 ***-55 ***-62 ***-69 ***-76 ***-84 ***-91 ***-98";
        let mut seen = 0;
        for row in chart.lines().map(|l| l.split_whitespace().collect::<Vec<_>>()).filter(|r| !r.is_empty()) {
            let wind: f64 = row[0].parse().unwrap();
            for (n, cell) in row[1..].iter().enumerate() {
                let t = 40.0 - 5.0 * n as f64;
                let number: f64 = cell.trim_start_matches('*').parse().unwrap();
                let Some(Feels::Cold(like, skin)) = feels(t, wind, None) else { panic!("{t} {wind}") };
                assert_eq!(like.round(), number, "{t} degrees, {wind} mph");
                let zone = match cell.matches('*').count() {
                    3 => Skin::FreezesIn5,
                    2 => Skin::FreezesIn10,
                    1 => Skin::FreezesIn30,
                    _ if t >= 32.0 => Skin::Safe,
                    _ => Skin::Slow,
                };
                assert_eq!(skin, zone, "{t} degrees, {wind} mph");
                seen += 1;
            }
        }
        assert_eq!(seen, 12 * 18);
        // Without wind, and in between.
        assert_eq!(feels(20.0, 0.0, None), Some(Feels::Cold(20.0, Skin::Slow)));
        assert!(matches!(feels(0.0, 12.0, None), Some(Feels::Cold(_, Skin::FreezesIn30))), "the stronger wind counts");
        assert!(matches!(feels(-20.0, 90.0, None), Some(Feels::Cold(_, Skin::FreezesIn5))));
    }

    /// Rows for 40 to 100 percent humidity, from 80 degrees in steps of 2. The
    /// chart leaves out the adjustment for very humid air, up to 2.1 degrees.
    #[test]
    fn heat_matches_the_chart() {
        let chart = "
            40 80 81 83 85 88 91 94 97 101 105 109 114 119 124 130 136
            45 80 82 84 87 89 93 96 100 104 109 114 119 124 130 137
            50 81 83 85 88 91 95 99 103 108 113 118 124 131 137
            55 81 84 86 89 93 97 101 106 112 117 124 130 137
            60 82 84 88 91 95 100 105 110 116 123 129 137
            65 82 85 89 93 98 103 108 114 121 128 136
            70 83 86 90 95 100 105 112 119 126 134
            75 84 88 92 97 103 109 116 124 132
            80 84 89 94 100 106 113 121 129
            85 85 90 96 102 110 117 126 135
            90 86 91 98 105 113 122 131
            95 86 93 100 108 117 127
            100 87 95 103 112 121 132";
        for row in chart.lines().map(|l| l.split_whitespace().collect::<Vec<_>>()).filter(|r| !r.is_empty()) {
            let numbers: Vec<f64> = row.iter().map(|n| n.parse().unwrap()).collect();
            for (n, number) in numbers[1..].iter().enumerate() {
                let t = 80.0 + 2.0 * n as f64;
                let Some(Feels::Hot(like, _)) = feels(t, 0.0, Some(numbers[0])) else { panic!("{t}") };
                let more = if numbers[0] > 85.0 && t < 87.0 { 2.1 } else { 0.0 };
                let off = like - number;
                assert!((-1.3..=1.3 + more).contains(&off), "{t} degrees, {} %: {like} and not {number}", numbers[0]);
            }
        }
        let class = |t, h| match feels(t, 0.0, Some(h)) {
            Some(Feels::Hot(like, class)) => (like.round(), class),
            other => panic!("{other:?}"),
        };
        // The two examples on their pages.
        assert_eq!(class(96.0, 65.0), (121.0, Heat::Danger));
        assert_eq!(class(100.0, 15.0).0, 96.0);
        assert_eq!(class(80.0, 5.0).1, Heat::Low);
        assert_eq!(class(84.0, 50.0).1, Heat::Caution);
        assert_eq!(class(90.0, 60.0).1, Heat::ExtremeCaution);
        assert_eq!(class(120.0, 80.0), (HOTTEST, Heat::ExtremeDanger));
        assert_eq!(
            [89.4, 89.5, 102.5, 124.5].map(heat),
            [Heat::Caution, Heat::ExtremeCaution, Heat::Danger, Heat::ExtremeDanger]
        );

        assert_eq!(feels(65.0, 30.0, Some(90.0)), Some(Feels::Mild));
        assert_eq!(feels(95.0, 0.0, None), Some(Feels::HowHumid));
        for bad in [(f64::NAN, 0.0, None), (200.0, 0.0, None), (40.0, -1.0, None), (90.0, 0.0, Some(101.0))] {
            assert_eq!(feels(bad.0, bad.1, bad.2), None);
        }
    }

    /// Published times for Greenwich and Sydney, in local clock time.
    #[test]
    fn sun_times_match_the_almanac() {
        const GREENWICH: (&str, f64, f64) = ("Europe/London", 51.4779, 0.0);
        const SYDNEY: (&str, f64, f64) = ("Australia/Sydney", -33.8688, 151.2093);
        for ((zone, lat, lon), d, rise, set) in [
            (GREENWICH, date(2026, 12, 21), 8 * 60 + 3, 15 * 60 + 53),
            (GREENWICH, date(2026, 6, 21), 4 * 60 + 43, 21 * 60 + 21),
            (GREENWICH, date(2026, 3, 20), 6 * 60 + 3, 18 * 60 + 13),
            (SYDNEY, date(2026, 12, 21), 5 * 60 + 41, 20 * 60 + 5),
            (SYDNEY, date(2026, 6, 21), 7 * 60, 16 * 60 + 54),
        ] {
            let zone = jiff::tz::TimeZone::get(zone).unwrap();
            let local = |minutes: f64| {
                let start = jiff::tz::TimeZone::UTC.to_timestamp(d.at(0, 0, 0, 0)).unwrap();
                let t = zone.to_datetime(start + jiff::SignedDuration::from_secs((minutes * 60.0) as i64));
                i32::from(t.hour()) * 60 + i32::from(t.minute())
            };
            let (r, s) = sun(d, lat, lon).unwrap();
            assert!((local(r) - rise).abs() <= 2, "{d} rise {}", local(r));
            assert!((local(s) - set).abs() <= 2, "{d} set {}", local(s));
        }
        assert!(sun(date(2026, 6, 21), 80.0, 0.0).is_none());
    }
}
