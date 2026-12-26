//! Codes a phone camera can read: one to join the Wi-Fi, one for the address.

use qrcodegen::{QrCode, QrCodeEcc};

/// The text phones understand as "join this network".
pub fn wifi(ssid: &str, password: Option<&str>) -> String {
    let escape = |s: &str| {
        s.chars().fold(String::new(), |mut out, c| {
            if matches!(c, '\\' | ';' | ',' | ':' | '"') {
                out.push('\\');
            }
            out.push(c);
            out
        })
    };
    match password {
        Some(p) => format!("WIFI:T:WPA;S:{};P:{};;", escape(ssid), escape(p)),
        None => format!("WIFI:T:nopass;S:{};;", escape(ssid)),
    }
}

/// Draws a code as an SVG path with a quiet border. `None` if the text is too
/// long for one code.
pub fn svg(text: &str, label: &str) -> Option<String> {
    use std::fmt::Write;
    let code = QrCode::encode_text(text, QrCodeEcc::Medium).ok()?;
    let size = code.size();
    let mut path = String::new();
    for y in 0..size {
        let mut x = 0;
        while x < size {
            let run = (x..size).take_while(|&i| code.get_module(i, y)).count() as i32;
            if run > 0 {
                let _ = write!(path, "M{} {}h{run}v1h-{run}z", x + 4, y + 4);
            }
            x += run.max(1);
        }
    }
    let label = label.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;");
    let side = size + 8;
    // Always black on white, also in dark mode, so that cameras can read it.
    Some(format!(
        "<svg class=\"qr\" viewBox=\"0 0 {side} {side}\" role=\"img\" aria-label=\"{label}\" shape-rendering=\"crispEdges\"><rect width=\"{side}\" height=\"{side}\" fill=\"#fff\"/><path d=\"{path}\" fill=\"#000\"/></svg>"
    ))
}

/// The same code for a text screen. One letter shows two squares, one above
/// the other: each pair says whether the upper and the lower one are dark.
pub fn blocks(text: &str) -> Option<Vec<Vec<(bool, bool)>>> {
    const BORDER: i32 = 2;
    let code = QrCode::encode_text(text, QrCodeEcc::Low).ok()?;
    let across = -BORDER..code.size() + BORDER;
    // Outside of the code every square is light.
    let row = |y: i32| across.clone().map(|x| (code.get_module(x, y), code.get_module(x, y + 1))).collect();
    Some(across.clone().step_by(2).map(row).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn special_characters_are_escaped() {
        assert_eq!(wifi("Life Raft Guest", None), "WIFI:T:nopass;S:Life Raft Guest;;");
        assert_eq!(wifi("A;B", Some(r#"p:a,s\s""#)), r#"WIFI:T:WPA;S:A\;B;P:p\:a\,s\\s\";;"#);
    }

    #[test]
    fn draws_a_square_and_names_it() {
        let s = svg("http://192.168.50.1", "Address <&\">").unwrap();
        assert!(s.starts_with("<svg") && s.contains("aria-label=\"Address &lt;&amp;&quot;>\""));
        assert!(s.contains("viewBox=\"0 0 33 33\""), "version 2 code with a border of 4");
        assert!(svg(&"x".repeat(5000), "").is_none());
    }

    #[test]
    fn letters_carry_two_squares_each() {
        let rows = blocks("http://192.168.50.1").unwrap();
        assert_eq!((rows.len(), rows[0].len()), (15, 29), "version 2 code with a border of 2");
        assert!(rows[0].iter().all(|c| *c == (false, false)), "the border is light");
        // The corner mark: a dark line, and below it a dark dot on each side.
        assert_eq!(
            rows[1][2..9],
            [(true, true), (true, false), (true, false), (true, false), (true, false), (true, false), (true, true)]
        );
    }

    /// The drawing is read back square by square and compared with the code
    /// itself, so a phone sees what was meant and not something cut off.
    #[test]
    fn the_drawing_shows_every_square_of_the_code() {
        for text in [wifi("Life Raft Guest", Some("a fictional password 7")), "https://liferaft/".to_string()] {
            let drawn = svg(&text, "x").unwrap();
            let code = QrCode::encode_text(&text, QrCodeEcc::Medium).unwrap();
            let side = (code.size() + 8) as usize;
            let path = drawn.split("<path d=\"").nth(1).unwrap().split('"').next().unwrap();
            let mut dark = vec![vec![false; side]; side];
            for run in path.split('z').filter(|r| !r.is_empty()) {
                let (at, rest) = run.strip_prefix('M').unwrap().split_once('h').unwrap();
                let (x, y) = at.split_once(' ').unwrap();
                let width: usize = rest.split_once('v').unwrap().0.parse().unwrap();
                let (x, y): (usize, usize) = (x.parse().unwrap(), y.parse().unwrap());
                (x..x + width).for_each(|x| dark[y][x] = true);
            }
            for (y, row) in dark.iter().enumerate() {
                for (x, &square) in row.iter().enumerate() {
                    assert_eq!(square, code.get_module(x as i32 - 4, y as i32 - 4), "{text} at {x},{y}");
                }
            }
        }
    }
}
