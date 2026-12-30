// Small conveniences. Every form also works without this file.
const all = (selector, root = document) => [...root.querySelectorAll(selector)];
// The page as the hub has sent it, before anything here changes it.
let sent = document.getElementById("main")?.innerHTML;

// Counts down, then loads the page again to show the new state.
for (const el of all(".count")) {
  const end = Date.now() + el.dataset.seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    const two = (n) => String(n).padStart(2, "0"), minutes = Math.floor(left / 60);
    el.textContent = (minutes < 60 ? minutes : `${Math.floor(minutes / 60)}:${two(minutes % 60)}`) + ":" + two(left % 60);
    left ? setTimeout(tick, 1000) : setTimeout(() => location.reload(), 3000);
  };
  tick();
}

// How much still fits. Radios count bytes, and some letters take several.
const count = (field) => {
  const left = field.dataset.room - new TextEncoder().encode(field.value.trim()).length;
  field.form.querySelector("[data-left]").textContent = left < 0 ? `${-left} too long` : `${left} left`;
  field.setCustomValidity(left < 0 ? "That is too long for the radio." : "");
};
// Some parts only work with this file, and some get replaced later.
const ready = () => {
  for (const el of all("[data-find], [data-put], [data-words], [data-neighbor-card]")) el.hidden = false;
  // Browsers only tell a page where they are over a safe connection.
  if (isSecureContext && navigator.geolocation) for (const el of all("[data-here]")) el.hidden = false;
  for (const field of all("[data-room]")) count(field);
};
ready();
document.addEventListener("submit", (e) => {
  if (e.target.matches("[data-label-form]")) e.preventDefault();
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b?.matches("[data-print]")) print();
  if (b?.matches("[data-neighbor-card]")) {
    document.body.classList.toggle("neighbor-card-open");
    scrollTo({ top: 0, behavior: "instant" });
  }
  if (b?.matches("[data-clock]")) b.form.phone.value = Date.now();
  // More words for the text, or others.
  if (b?.matches("[data-put], [data-words]")) {
    const field = b.form.querySelector("textarea");
    field.value = b.dataset.words ?? `${field.value.trim()} ${b.dataset.put}`.trim();
    count(field);
    field.focus();
  }
});
// Where this phone is, looked up once for each tap. It only goes into the
// text, where it can be read and changed, and leaves with "Send" or not at all.
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-here]");
  if (!b || b.disabled) return;
  const words = b.textContent, tell = (text) => { b.textContent = text; setTimeout(() => { b.textContent = words; }, 6000); };
  b.disabled = true;
  b.textContent = "Looking…";
  navigator.geolocation.getCurrentPosition(({ coords: at }) => {
    b.disabled = false;
    b.textContent = words;
    const field = b.form.querySelector("textarea"), spot = `${at.latitude.toFixed(5)},${at.longitude.toFixed(5)}`;
    field.value = `${field.value.trim()} ${spot}${at.accuracy > 100 ? ` (about ${Math.ceil(at.accuracy / 100) * 100} m)` : ""}`.trim();
    count(field);
    field.focus();
  }, (no) => {
    b.disabled = false;
    tell(no.code === 1 ? "This phone didn't allow it" : "No position found");
  }, { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 });
});
document.addEventListener("input", (e) => {
  if (e.target.matches("[data-room]")) count(e.target);
  // The name for the label only ever exists on this page.
  if (e.target.closest("[data-label-form]")) document.querySelector("[data-label]").textContent = e.target.value;
  // A long list gets shorter while its name is typed.
  if (!e.target.closest("[data-find]")) return;
  const words = e.target.value.toLowerCase().split(/\s+/);
  for (const li of all(".picklist li")) li.hidden = !words.every((w) => li.textContent.toLowerCase().includes(w));
});

// Shows what has changed, without losing what somebody is typing. The hub
// doesn't take that as a sign that somebody is here.
const quiet = { cache: "no-store", headers: { "x-quiet": "1" } };
const read = async (answer) => new DOMParser().parseFromString(await answer.text(), "text/html");
const again = document.querySelector("[data-again]");
if (again) {
  const look = async () => {
    const typing = document.activeElement?.matches("input, textarea, select") || all("textarea, [data-find] input").some((t) => t.value)
      || all("select").some((s) => s.selectedIndex !== Math.max(0, [...s.options].findIndex((o) => o.defaultSelected)));
    const answer = typing || document.hidden ? null : await fetch(again.dataset.from || location.pathname, quiet).catch(() => null);
    // Signed out. The card for neighbors stays on the screen all the same.
    if (answer?.redirected) return void (document.body.classList.contains("neighbor-card-open") || location.reload());
    if (!answer?.ok) return setTimeout(look, again.dataset.again * 1000);
    const page = await read(answer), main = document.getElementById("main");
    const next = page.getElementById("main"), wait = next.querySelector("[data-again]");
    if (next.innerHTML !== sent) {
      sent = next.innerHTML;
      for (const part of all("details[open][id]", main)) next.querySelector(`#${CSS.escape(part.id)}`)?.setAttribute("open", "");
      main.replaceChildren(...next.childNodes);
      document.title = page.title;
      ready();
      document.dispatchEvent(new Event("replaced"));
    }
    if (wait) setTimeout(look, wait.dataset.again * 1000);
  };
  setTimeout(look, again.dataset.again * 1000);
}

// A conversation goes on while it is open. Only what is new gets replaced, so
// that opened parts stay open, and whoever reads at the end stays there.
const talk = document.querySelector("[data-live]");
if (talk) {
  const form = document.querySelector(".write"), seen = new Map(all("li", talk).map((li) => [li.id, li.outerHTML]));
  const show = (page) => {
    const next = all("#talk li", page), low = innerHeight + scrollY > document.documentElement.scrollHeight - 100;
    for (const li of all("li", talk)) if (!next.some((n) => n.id === li.id)) li.remove();
    for (const li of next) {
      const text = li.outerHTML, old = document.getElementById(li.id);
      if (old && seen.get(li.id) === text) continue;
      seen.set(li.id, text);
      if (old?.querySelector("details[open]")) li.querySelector("details")?.setAttribute("open", "");
      if (old) old.replaceWith(li);
      else li.id === "older" ? talk.prepend(li) : talk.append(li);
    }
    for (const id of ["back", "about"]) document.getElementById(id).replaceWith(page.getElementById(id));
    if (low) scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  };
  const look = async () => {
    const answer = document.hidden ? null : await fetch(location.pathname, quiet).catch(() => null);
    const page = answer?.ok ? await read(answer) : null;
    if (page?.getElementById("talk")) show(page);
    // Signed out, or the conversation is gone. A page that beeps says so.
    else if (page && !form?.text.value && !document.querySelector("[data-watch][data-on]")) return location.reload();
    setTimeout(look, talk.dataset.live * 1000);
  };
  setTimeout(look, talk.dataset.live * 1000);

  const send = async (e) => {
    e.preventDefault();
    const button = form.querySelector("button"), say = (text) => {
      const p = document.createElement("p");
      p.className = "flash bad";
      p.setAttribute("role", "alert");
      p.textContent = text;
      form.prepend(p);
    };
    if (button.disabled) return;
    button.disabled = true;
    const answer = await fetch(form.action, { method: "POST", body: new URLSearchParams(new FormData(form)) }).catch(() => null);
    const page = answer?.ok ? await read(answer) : null, bad = page?.querySelector(".flash.bad");
    button.disabled = false;
    for (const old of all(".flash")) old.remove();
    if (!page) say("The hub doesn't answer. Your text is still here, so try again.");
    else if (!page.getElementById("talk")) say("You are signed out. Sign in on another tab, then send this again.");
    else {
      if (bad) say(bad.textContent.trim());
      // The next text is another matter, so nothing chosen for this one stays.
      else form.reset(), (form.text.value = "");
      show(page);
    }
    count(form.text);
    form.text.focus();
  };
  if (form) {
    form.addEventListener("submit", send);
    form.text.enterKeyHint = "send";
    form.text.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      form.requestSubmit();
    });
  }
}

// A file for the library goes to the hub in pieces. When the Wi-Fi breaks off,
// it goes on where it stopped, also after the page was closed.
const add = document.getElementById("add");
if (add) {
  const box = add.querySelector("[data-sending]"), bar = box.querySelector("progress"), line = box.querySelector("b");
  const button = add.querySelector("button"), get = add.elements, piece = +add.dataset.piece;
  const size = (bytes) => bytes < 1e9 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
  let sending = false;
  addEventListener("beforeunload", (e) => { if (sending) e.preventDefault(); });
  // A phone that goes to sleep stops sending.
  const awake = () => sending && !document.hidden && navigator.wakeLock?.request("screen").catch(() => {});
  document.addEventListener("visibilitychange", awake);

  // Asks as often as it takes until the hub can be reached.
  const ask = async (path, body, headers = {}) => {
    for (;;) {
      const answer = await fetch(path, { method: "POST", body, headers }).catch(() => null);
      if (answer?.redirected) return { problem: "You are signed out. Sign in on another tab, then add this file again. Only the rest will be sent." };
      const told = answer && await answer.json().catch(() => null);
      if (told) return told;
      line.textContent = "The hub doesn't answer. Trying again.";
      await new Promise((done) => setTimeout(done, 3000));
    }
  };

  const send = async (file) => {
    const key = get.key.value, words = { key, name: file.name, size: file.size, title: get.title.value, language: get.language.value, sha256: get.sha256.value };
    let told = await ask("/library/own/begin", new URLSearchParams(words));
    const id = told.id, first = told.have, start = Date.now();
    while (!told.problem && told.have < file.size) {
      const at = told.have, left = (Date.now() - start) / (at - first) * (file.size - at) / 60000;
      bar.value = at / file.size * 100;
      line.textContent = `${size(at)} of ${size(file.size)}` + (at - first < 3 * piece ? "" : left < 1 ? ", less than a minute left" : `, about ${Math.round(left)} ${Math.round(left) === 1 ? "minute" : "minutes"} left`);
      const next = await file.slice(at, at + piece).arrayBuffer().catch(() => null);
      if (!next) return "This device can't read the file any more. Choose it again.";
      told = await ask(`/library/own/part/${id}/${at}`, next, { "x-key": key });
    }
    if (told.problem) return told.problem;
    bar.value = 100;
    line.textContent = "Checking the file";
    const result = await ask(`/library/own/end/${id}`, new URLSearchParams({ key }));
    if (result.problem) return result.problem;
    if (!result.name) return "Upload incomplete. Choose the original file again.";
    if (words.sha256 && !result.checked) return "Checksum not confirmed. Check the library before sharing.";
    return result.checked ? "checked" : null;
  };

  add.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending) return;
    for (const old of all(".flash", add)) old.remove();
    sending = button.disabled = true;
    box.hidden = false;
    awake();
    const problem = await send(get.file.files[0]);
    sending = button.disabled = false;
    if (problem === "checked") return location.assign("/library/own?done=own-checked");
    if (!problem) return location.assign("/library/own?done=own-added");
    box.hidden = true;
    const p = document.createElement("p");
    p.className = "flash bad";
    p.setAttribute("role", "alert");
    p.textContent = problem;
    add.prepend(p);
  });
}

// Typing a password means the password choice.
const start = document.querySelector(".start");
if (start) start.password.addEventListener("input", () => { start.mode.value = "password"; });

// The share list: guide toggles act on exact editions, never on other topics.
const share = document.getElementById("share");
if (share) {
  const boxes = root => all("[name=item]", root);
  const language = share.querySelector("select[data-language]");
  const scoped = row => boxes(row).filter(b => !row.hasAttribute("data-guide") || !language.value || b.dataset.language === language.value);
  const set = (row, checked) => {
    for (const box of scoped(row)) if (!checked || !box.hasAttribute("data-review")) box.checked = checked;
  };
  const count = () => {
    for (const g of all("[data-group]", share)) {
      const rows = all("[data-row]", g);
      let full = 0, partial = 0;
      for (const row of rows) {
        const editions = boxes(row), n = editions.filter(b => b.checked).length;
        if (n === editions.length) full++;
        else if (n) partial++;
        const toggle = row.querySelector("[data-topic-toggle]");
        if (toggle) {
          const visible = scoped(row), selected = visible.filter(b => b.checked).length;
          const eligible = visible.filter(b => !b.hasAttribute("data-review"));
          const pending = visible.length - eligible.length;
          const detail = pending ? ` · ${eligible.filter(b => b.checked).length} of ${eligible.length} eligible ticked · ${pending} for individual review` : "";
          toggle.checked = visible.length > 0 && selected === visible.length;
          toggle.indeterminate = selected > 0 && selected < visible.length;
          toggle.disabled = !eligible.length;
          row.querySelector("[data-topic-status]").textContent = visible.length
            ? `${selected} of ${visible.length} in chosen languages${detail} · ${n} of ${editions.length} total ticked`
            : `No edition in chosen language · ${n} of ${editions.length} total ticked`;
          row.querySelector("[data-edition-status]").textContent = `${n} of ${editions.length} ticked`;
        }
      }
      g.querySelector("[data-tally]").textContent = `${full} fully ticked · ${partial} partial of ${rows.length} ${g.dataset.label}`;
    }
    const n = boxes(share).filter(b => b.checked).length;
    share.querySelector("[data-count]").textContent = `${n} of ${boxes(share).length} files or editions ticked`;
  };
  share.querySelector("[data-language-controls]").hidden = !all("[data-guide]", share).length;
  for (const p of all("[data-all]", share)) p.hidden = false;
  for (const row of all("[data-guide]", share)) {
    row.querySelector("[data-topic-control]").hidden = false;
    row.querySelector("[data-fallback-title]").hidden = true;
    row.querySelector("[data-editions]").open = false;
  }
  share.addEventListener("click", e => {
    const b = e.target.closest("[data-set]");
    if (b) {
      for (const row of all("[data-row]", b.closest("[data-group]"))) set(row, !!b.dataset.set);
      count();
    }
  });
  share.addEventListener("change", e => {
    if (e.target.hasAttribute("data-topic-toggle")) {
      // A mixed native checkbox becomes checked on click, even when the
      // only unchecked editions need individual approval.
      const row = e.target.closest("[data-row]");
      const eligible = scoped(row).filter(b => !b.hasAttribute("data-review"));
      const tick = eligible.some(b => !b.checked);
      for (const box of eligible) box.checked = tick;
    }
    count();
  });
  count();
}
