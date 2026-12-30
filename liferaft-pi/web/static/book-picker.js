// One local Gutendex page. Only display metadata survives projection.
// Never use acquisition links or treat catalog flags as permission to share.
(() => {
  "use strict";
  const byId = id => document.getElementById("book-" + id);
  if (!globalThis.Blob?.prototype.arrayBuffer || !globalThis.TextDecoder) return;
  const file = byId("file"), filters = byId("filters"), status = byId("status"), results = byId("results");
  const title = byId("title"), subject = byId("subject"), lang = byId("lang"), format = byId("format");
  const check = ok => { if (!ok) throw Error("Invalid catalog"); };
  const record = x => x && typeof x === "object" && !Array.isArray(x);
  function label(s, limit = 512) {
    check(typeof s === "string" && s.length <= limit);
    const value = s.replace(/[\r\n\t ]+/g, " ").trim().normalize("NFC");
    check(value && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value));
    return value;
  }
  function list(values, max, convert) {
    check(Array.isArray(values) && values.length <= max);
    return [...new Set(values.map(x => convert(x)))];
  }
  function project(page) {
    check(record(page) && Array.isArray(page.results) && page.results.length <= 32 &&
      Number.isSafeInteger(page.count) && page.count >= page.results.length &&
      [page.next, page.previous].every(x => x === null || (typeof x === "string" && x.length <= 2048)));
    const seen = new Set(), books = [];
    for (const b of page.results) {
      check(record(b) && Number.isSafeInteger(b.id) && b.id > 0 && !seen.has(b.id));
      seen.add(b.id);
      check([true, false, null].includes(b.copyright) && typeof b.media_type === "string");
      if (b.copyright !== false || b.media_type !== "Text") continue;
      check(record(b.formats) && Object.keys(b.formats).length <= 64);
      const formats = new Set();
      for (const [name, value] of Object.entries(b.formats)) {
        check(name.length <= 160 && typeof value === "string" && value.length <= 2048);
        if (!value.trim()) continue;
        const mime = name.split(";")[0].trim().toLowerCase();
        if (mime === "application/pdf") formats.add("PDF");
        if (mime === "application/epub+zip") formats.add("EPUB");
      }
      const languages = list(b.languages, 32, code => {
        check(typeof code === "string" && /^[a-zA-Z]{2,3}$/.test(code));
        return code.toLowerCase();
      });
      const authors = list(b.authors, 64, a => label(a.name));
      const translators = list(b.translators ?? [], 64, a => label(a.name));
      const topics = [...list(b.subjects, 128, label), ...list(b.bookshelves, 128, label)];
      books.push({ id: b.id, title: label(b.title, 1024), authors, translators, languages, topics, formats });
    }
    return { books, skipped: seen.size - books.length };
  }

  function node(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  let catalog, generation = 0;
  const normalize = s => s.trim().normalize("NFC").toLowerCase();
  function matchesAll(input) {
    const terms = normalize(input).split(/\s+/).filter(Boolean);
    return values => {
      if (!terms.length) return true;
      const text = normalize(values.join(" "));
      return terms.every(term => text.includes(term));
    };
  }
  function render() {
    if (!catalog) return;
    const query = matchesAll(title.value), topic = matchesAll(subject.value);
    const hits = catalog.books.filter(b =>
      query([b.title, ...b.authors]) &&
      topic(b.topics) &&
      (!lang.value || b.languages.includes(lang.value)) &&
      (!format.value || b.formats.has(format.value)));
    results.replaceChildren();
    for (const b of hits) {
      const item = document.createElement("details");
      item.append(node("summary", b.title + " · #" + b.id),
        node("p", b.authors.join(" / ") || "Author unknown"),
        node("p", (b.languages.join(", ") || "Language unknown") + " · " +
          ([...b.formats].join(", ") || "No PDF or EPUB listed")));
      if (b.translators.length) item.append(node("p", "Translation · " + b.translators.join(" / ")));
      item.append(node("p", b.topics.join(" · ") || "No subjects listed"),
        node("p", "Check Gutenberg edition #" + b.id + " separately. Local rights and file availability unknown."));
      results.append(item);
    }
    const count = hits.length + " of " + catalog.books.length + " texts on this page. " +
      catalog.skipped + " excluded by rights flag or media type.";
    status.textContent = count + (hits.length ? "" : catalog.books.length ?
      " No matches. Reset filters or choose another page." : " No qualifying texts. Choose another page.");
  }
  function reset() {
    title.value = subject.value = lang.value = format.value = "";
    render();
  }
  function clear() {
    generation++;
    catalog = null;
    file.value = "";
    filters.hidden = true;
    results.replaceChildren();
    lang.replaceChildren(new Option("All languages", ""));
    status.textContent = "";
    reset();
  }
  file.addEventListener("change", async () => {
    const source = file.files[0];
    clear();
    if (!source) return;
    if (/\.csv(?:\.gz)?$/i.test(source.name)) {
      byId("csv").open = true;
      status.textContent = "CSV stays on your device. See the computer instructions above for a local search.";
      return;
    }
    const turn = generation;
    try {
      check(source.size > 0 && source.size <= 4 * 1024 * 1024);
      status.textContent = "Reading local metadata…";
      const bytes = await source.arrayBuffer();
      if (turn !== generation) return;
      check(bytes.byteLength === source.size);
      catalog = project(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
      const codes = new Set(catalog.books.flatMap(b => b.languages));
      for (const code of [...codes].sort()) lang.append(new Option(code, code));
      filters.hidden = !catalog.books.length;
      render();
    } catch {
      if (turn !== generation) return;
      clear();
      status.textContent = "Cannot read this catalog. Choose one UTF-8 Gutendex JSON page, up to 32 entries and 4 MiB.";
    }
  });
  filters.addEventListener("input", render);
  byId("reset").addEventListener("click", reset);
  byId("clear").addEventListener("click", clear);
  window.addEventListener("pagehide", clear);
  clear();
  byId("picker").hidden = false;
  byId("fallback").hidden = true;
})();
