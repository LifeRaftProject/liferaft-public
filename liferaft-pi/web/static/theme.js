// How the pages look on this phone or computer: the size of the text, contrast,
// and light or dark. In the head and without "defer", so that a page never
// flashes in the wrong colors. The server allows no scripts inside the page.
"use strict";
(() => {
  const root = document.documentElement, more = document.getElementById("contrast"), asked = more.media;
  const KNOWN = { text: ["large", "largest"], contrast: ["high"], theme: ["light", "dark"] };
  const kept = (kind) => { try { const v = localStorage.getItem("lr-" + kind); return KNOWN[kind].includes(v) ? v : ""; } catch { return ""; } };
  function set(kind, value) {
    if (value) root.dataset[kind] = value; else delete root.dataset[kind];
    // Without a choice, the phone's own setting decides.
    if (kind === "contrast") more.media = value ? "screen" : asked;
  }
  for (const kind in KNOWN) set(kind, kept(kind));
  document.addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("looks-button"), panel = document.getElementById("looks");
    if (!button || !panel) return;
    const show = (on) => { panel.hidden = !on; button.setAttribute("aria-expanded", on); };
    button.hidden = false;
    button.onclick = () => {
      show(panel.hidden);
      if (!panel.hidden) { panel.scrollIntoView({ block: "nearest" }); panel.querySelector("input:checked").focus({ preventScroll: true }); }
    };
    panel.querySelector("button").onclick = () => { show(false); button.focus(); };
    panel.onkeydown = (e) => { if (e.key === "Escape") { show(false); button.focus(); } };
    for (const input of panel.querySelectorAll("input")) {
      input.checked = kept(input.name) === input.value;
      input.onchange = () => {
        set(input.name, input.value);
        try { if (input.value) localStorage.setItem("lr-" + input.name, input.value); else localStorage.removeItem("lr-" + input.name); } catch { /* It counts for this page. */ }
      };
    }
  });
})();
