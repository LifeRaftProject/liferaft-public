// Keeps the card on this phone while it is being filled in. Nothing is sent.
const form = document.getElementById("meet"), key = "meet-card";
try {
  const saved = JSON.parse(localStorage.getItem(key) || "{}");
  for (const field of form.elements) field.value = saved[field.name] || "";
  form.addEventListener("input", () => localStorage.setItem(key, JSON.stringify(Object.fromEntries(new FormData(form)))));
} catch { /* Private browsing: the card still works until the page is closed. */ }
form.addEventListener("submit", (e) => e.preventDefault());
document.getElementById("meet-buttons").hidden = false;
document.querySelector("[data-print]").onclick = () => print();
document.querySelector("[data-clear]").onclick = () => { form.reset(); try { localStorage.removeItem(key); } catch {} };
