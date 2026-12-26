// Beeps when a radio message comes in, and longer when somebody in the group
// needs help, as long as one of the pages for messages is open. The choice is
// remembered on this phone or computer.
const EVERY = 5000, PATIENCE = 12;
// Each tone has a pitch, a start and a length.
const NEWS = [[660, 0, 0.16], [990, 0.2, 0.3], [660, 0.7, 0.16], [990, 0.9, 0.3]], TROUBLE = [[330, 0, 0.4], [220, 0.5, 0.8]];
const HELP = [0, 1, 2, 3, 4].flatMap((n) => [[880, n * 0.8, 0.35], [587, n * 0.8 + 0.4, 0.35]]);
const kept = (() => {
  try {
    return localStorage;
  } catch {
    return {};
  }
})();
let audio = null, light = null, turn = 0, trouble = "", quiet = 0;

const play = (tones) => {
  // One after the other, never on top of each other.
  const now = Math.max(audio.currentTime + 0.05, quiet), [, last, length] = tones.at(-1);
  quiet = now + last + length + 0.4;
  for (const [pitch, start, long] of tones) {
    const tone = audio.createOscillator(), loud = audio.createGain();
    tone.frequency.value = pitch;
    loud.gain.setValueAtTime(0, now + start);
    loud.gain.linearRampToValueAtTime(0.7, now + start + 0.01);
    loud.gain.setValueAtTime(0.7, now + start + long - 0.05);
    loud.gain.linearRampToValueAtTime(0, now + start + long);
    tone.connect(loud).connect(audio.destination);
    tone.start(now + start);
    tone.stop(now + start + long);
  }
  navigator.vibrate?.(tones.map(([, , long]) => long * 1000));
};

const says = () => {
  if (!audio) return "";
  if (trouble) return trouble;
  // Browsers want a tap on every new page before it may make a sound.
  if (audio.state !== "running") return "Tap anywhere on this page, so that it may beep.";
  return light ? "It beeps while this page is open, and you stay signed in. The screen stays on for that, so plug it in." : "It beeps while this page is open and the screen is on. You stay signed in.";
};
const show = () => {
  for (const box of document.querySelectorAll("[data-watch]")) {
    const button = box.querySelector("button");
    box.hidden = false;
    box.toggleAttribute("data-on", !!audio);
    box.classList.toggle("trouble", !!audio && trouble !== "");
    button.textContent = audio ? button.dataset.stop : button.dataset.start;
    box.querySelector("[role]").textContent = says();
  }
};

const shine = async () => {
  if (!audio || light || document.hidden) return;
  light = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
  light?.addEventListener("release", () => {
    light = null;
    show();
  });
  if (!audio) light?.release();
  show();
};

// Asks the hub again and again, which also keeps this browser signed in.
// `mine` ends it when it was turned off.
const listen = async (mine, missed) => {
  const answer = await fetch("/messages/news", { cache: "no-store" }).catch(() => null);
  if (mine !== turn) return;
  const signedOut = answer?.redirected, news = answer?.ok && !signedOut ? await answer.json() : null;
  if (news) {
    missed = 0;
    trouble = "";
    if (news.help > (+kept.help || 0)) play(HELP);
    else if (kept.heard !== undefined && news.newest > +kept.heard) play(NEWS);
    kept.heard = news.newest;
    kept.help = news.help;
    document.title = (news.unread ? `(${news.unread}) ` : "") + document.title.replace(/^\(\d+\) /, "");
  } else if (signedOut || ++missed === PATIENCE) {
    // Silence must not look like good news.
    play(TROUBLE);
    trouble = signedOut ? "You are signed out, so it can't beep any more. Sign in again." : "The hub doesn't answer, so it can't beep. It goes on by itself.";
  }
  show();
  if (!signedOut) setTimeout(listen, EVERY, mine, missed);
};

const start = () => {
  // Otherwise an iPhone is silent when its ringer is off.
  if (navigator.audioSession) navigator.audioSession.type = "playback";
  audio = new (window.AudioContext || window.webkitAudioContext)();
  quiet = 0;
  audio.onstatechange = show;
  trouble = "";
  audio.resume();
  shine();
  listen(++turn, 0);
};
const stop = () => {
  turn++;
  audio.close();
  audio = null;
  light?.release();
  show();
};

document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-watch] button")) return void audio?.resume();
  if (audio) {
    stop();
    delete kept.beep;
  } else {
    kept.beep = "1";
    delete kept.heard;
    delete kept.help;
    start();
    play(NEWS);
  }
  show();
});
document.addEventListener("keydown", () => audio?.resume());
document.addEventListener("visibilitychange", shine);
// The list of conversations gets replaced when something changes.
document.addEventListener("replaced", show);
if (kept.beep) start();
show();
