// Players for music, audiobooks and videos. Without this script they still
// play. It keeps the place in a long one, plays one at a time, goes on with
// the next one in the list, and says why something doesn't play.
"use strict";
(() => {
  const all = [...document.querySelectorAll("audio, video")], words = document.getElementById("media").dataset;
  const name = (el) => "lr-at:" + el.getAttribute("src");
  const kept = (el) => { try { return +localStorage.getItem(name(el)) || 0; } catch { return 0; } };
  const keep = (el, at) => { try { at ? localStorage.setItem(name(el), at) : localStorage.removeItem(name(el)); } catch {} };
  for (const el of all) {
    let last = 0;
    let generation = 0;
    el.addEventListener("loadedmetadata", () => {
      const at = kept(el);
      if (el.duration >= 600 && at && at < el.duration - 5) el.currentTime = at;
    });
    el.addEventListener("timeupdate", () => {
      // Short songs begin at the beginning.
      if (!(el.duration >= 600) || Math.abs(el.currentTime - last) < 5) return;
      last = el.currentTime;
      keep(el, Math.floor(last));
    });
    el.addEventListener("play", () => {
      generation++;
      el.closest("li").querySelector(".flash")?.remove();
      for (const other of all) if (other !== el) other.pause();
    });
    el.addEventListener("ended", () => {
      keep(el, 0);
      const next = el.closest("li").nextElementSibling?.querySelector("audio");
      if (el.tagName === "AUDIO" && next) next.play().catch(() => {});
    });
    el.addEventListener("error", async () => {
      const mine = ++generation;
      const answer = await fetch(el.src, { headers: { Range: "bytes=0-0" }, cache: "no-store" }).catch(() => null);
      const why = !answer ? "away" : answer.ok ? "kind" : (await answer.json().catch(() => ({}))).why || "away";
      if (mine !== generation) return;
      const p = document.createElement("p");
      p.className = "flash bad";
      p.setAttribute("role", "alert");
      p.textContent = words[why] || words.away;
      const li = el.closest("li");
      li.querySelector(".flash")?.remove();
      li.append(p);
      // A place may be free later, so the button works again.
      if (why !== "kind") el.load();
    });
  }
  const here = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (here) here.closest("details")?.setAttribute("open", "");
})();
