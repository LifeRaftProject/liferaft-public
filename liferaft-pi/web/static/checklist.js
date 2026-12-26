// Ticks on a checklist. They stay in this tab of this browser, so a phone that
// is passed around keeps nothing. What the household shares is in the
// Incident Desk.
const root = document.querySelector("[data-list]"), key = "lr-list-" + root.dataset.list;
const boxes = [...root.querySelectorAll("input[type=checkbox]")];
const count = document.getElementById("count"), again = document.getElementById("again");
const print = document.querySelector("[data-print]");

let kept = [];
try { kept = JSON.parse(sessionStorage.getItem(key)) || []; } catch {}

function show() {
  const done = boxes.filter((b) => b.checked);
  count.hidden = again.hidden = !done.length;
  count.textContent = done.length === boxes.length ? "All of it is done." : `${done.length} of ${boxes.length} done`;
}
for (const b of boxes) {
  b.checked = kept.includes(b.value);
  b.addEventListener("change", () => {
    try { sessionStorage.setItem(key, JSON.stringify(boxes.filter((x) => x.checked).map((x) => x.value))); } catch {}
    show();
  });
}
again.addEventListener("click", () => {
  for (const b of boxes) b.checked = false;
  try { sessionStorage.removeItem(key); } catch {}
  show(); boxes[0].focus();
});
print.hidden = false;
print.addEventListener("click", () => window.print());
show();
