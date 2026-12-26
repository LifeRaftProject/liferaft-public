//! The pages and words are built into the program, so a change to them has to
//! rebuild it. LIFERAFT_CONTENT names another folder with words, for the
//! edition that is given to other people (tools/edition.py).
fn main() {
    println!("cargo::rerun-if-changed=../../web");
    println!("cargo::rerun-if-env-changed=LIFERAFT_CONTENT");
    let usual = format!("{}/../../content", std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let content = std::env::var("LIFERAFT_CONTENT").unwrap_or(usual);
    println!("cargo::rerun-if-changed={content}");
    println!("cargo::rustc-env=LIFERAFT_CONTENT={content}");
    println!("cargo::rustc-check-cfg=cfg(helper)");
    let place =
        std::fs::read_to_string(format!("{content}/place.toml")).expect("place.toml is in the folder with the words");
    if place.lines().any(|l| l.trim() == "helper = true") {
        println!("cargo::rustc-cfg=helper");
    }
    // Reads a card of version 1, which was never given to anybody else. So this
    // file isn't in every copy of the source, and nothing else needs it.
    println!("cargo::rustc-check-cfg=cfg(old)");
    println!("cargo::rerun-if-changed=src");
    if std::fs::exists("src/old.rs").unwrap_or(false) {
        println!("cargo::rustc-cfg=old");
    }
}
