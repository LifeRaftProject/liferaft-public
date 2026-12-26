// The hub signs a browser out when nobody touches the dashboard for a while.
// This tells the hub that somebody is here, warns a minute before the end, and
// then leaves nothing private on the screen.
const box = document.getElementById("awake"), text = box.querySelector("p"), clock = box.querySelector("b");
const enter = box.querySelector("a"), button = box.querySelector("button"), page = document.body.classList;
const MINUTE = 60000, PAUSE = 5000;
// When the time is up, when the hub was told that somebody is here, and when
// it was asked anything.
let end = Date.now() + box.dataset.left * 1000, told = Date.now(), asked = 0;
// The hub itself has said that less than a minute is left, or that even a
// touch doesn't make it more, or that this browser is signed out.
let soon = false, last = false, out = false;

const neighbors = () => page.contains("neighbor-card-open");
const say = (words, act, time = "") => {
  if (text.textContent !== words) text.textContent = words;
  clock.textContent = time;
  button.textContent = act;
  button.hidden = !act;
  enter.hidden = !out;
  box.hidden = false;
};
const cover = (words) => {
  page.add("covered");
  say(words, "Go on");
  button.focus();
};
// The card for neighbors may stay on the screen. Everything behind it goes.
const strip = () => {
  clearInterval(clockwork);
  box.remove();
  for (const el of document.querySelectorAll(".owner-rail, .harbor-dock-wrap, .subnav, .mast, .preview, main > :not(.neighbor-showcase)")) el.remove();
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-neighbor-card]")) return;
    e.stopImmediatePropagation();
    location.assign("/");
  }, true);
};
// What was typed and not sent yet.
const typed = () => [...document.querySelectorAll("main textarea, main input")].some((f) =>
  !/^(password|hidden|checkbox|radio|file)$/.test(f.type) && f.value !== f.defaultValue);
const leave = () => {
  if (neighbors()) return strip();
  if (!typed()) return location.replace(`/signin?done=idle&to=${encodeURIComponent(location.pathname + location.search)}`);
  out = true;
  cover("Nobody touched the dashboard for a while, so the hub has signed you out. What you typed is still here. Sign in, then come back to this page.");
};

// Asks how much time is left. `person` is whether somebody is here, and not
// only this page.
const ask = async (person) => {
  asked = Date.now();
  if (person) told = asked;
  const answer = await fetch("/awake", { cache: "no-store", headers: person ? {} : { "x-quiet": "1" } }).catch(() => null);
  if (answer?.redirected) return leave();
  const news = answer?.ok ? await answer.json().catch(() => null) : null;
  if (!news) return void (page.contains("covered") && !out && say("The hub doesn't answer. Is this device still on its Wi-Fi?", "Try again"));
  end = Date.now() + news.left * 1000;
  soon = news.left <= 60;
  last = soon && person;
  out = false;
  // After signing in on another tab, the forms on this page work again.
  for (const field of document.querySelectorAll("input[name=key]")) field.value = news.key;
  for (const el of document.querySelectorAll("[data-key]")) el.dataset.key = news.key;
  page.remove("covered");
  look();
};

const look = () => {
  const left = end - Date.now(), covered = page.contains("covered");
  if (left > MINUTE && !covered) return void (box.hidden = true);
  // Another tab or a page that beeps may have kept this browser signed in.
  if (!out && Date.now() - asked > PAUSE) ask(false);
  if (covered) return;
  if (left <= 0) return neighbors() ? strip() : cover("Nobody touched the dashboard for a while, so this page is covered.");
  if (neighbors() || (!soon && left > MINUTE - 2 * PAUSE)) return;
  const time = `${Math.ceil(left / 1000)} s`;
  if (last) say("After 12 hours everybody signs in again. Send now what you have typed.", "", time);
  else say("Nobody touched the dashboard for a while. The hub signs you out in a moment.", "Stay signed in", time);
};
const clockwork = setInterval(look, 1000);

const here = () => {
  if (!page.contains("covered") && Date.now() - told > (soon && !last ? 2000 : MINUTE)) ask(true);
};
for (const kind of ["pointerdown", "keydown", "input", "wheel", "touchmove", "timeupdate"]) addEventListener(kind, here, { capture: true, passive: true });
button.addEventListener("click", () => ask(true));
// A phone that was asleep, or somebody who comes back from another tab.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  look();
  if (Date.now() - asked > 1000) ask(false);
});
addEventListener("pageshow", (e) => { if (e.persisted) ask(false); });
