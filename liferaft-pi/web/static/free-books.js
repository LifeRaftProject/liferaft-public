// Only the signed-in owner can start transfers. Imported catalog URLs are never used.
(() => {
  "use strict";
  const root = document.getElementById("free-books");
  if (!root || !window.fetch) return;
  const el = id => document.getElementById("fb-" + id);
  const path = "/library/free-books", key = root.dataset.key;
  const picks = new Map(), saved = new Map(), preferred = new Map();
  const pageSize = 30;
  let completedCheck = false;
  let pg = [], offset = 0, start = 0, byId = new Map(), existing = new Set();
  let books = [], available, reserve, limit, busy = false, checked = false, stopping = false;
  const bytes = n => Number.isSafeInteger(n) && n >= 0;
  const size = n => !bytes(n) ? "unknown" : n < 100000 ? n.toLocaleString() + (n === 1 ? " byte" : " bytes") :
    (n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : (n / 1e6).toFixed(2) + " MB");
  const kind = f => f.id === "images" ? "EPUB with images" : "Standard EPUB";
  const node = (tag, text) => {
    const n = document.createElement(tag);
    n.textContent = text;
    return n;
  };
  async function request(route, fields) {
    const options = {cache:"no-store", redirect:"error"};
    if (fields) Object.assign(options, {method:"POST", body:new URLSearchParams({key, ...fields})});
    const response = await fetch(path + route, options);
    const result = await response.json();
    if (!response.ok || result.problem) throw Error(result.problem || "Refresh the dashboard and try again.");
    return result;
  }
  function format(b, filter = el("format").value) {
    const choice = b.formats.find(f => f.id === preferred.get(b.id));
    return b.formats.find(f => f.id === (filter || picks.get(b.id)?.format.id || choice?.id || "epub"));
  }
  function matches() {
    // Read the controls once per search, even for a catalog of 80,000 titles.
    const genre = el("genre").value, source = el("source").value, filter = el("format").value;
    const terms = el("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return books.filter(b => {
      if (genre && !b.genres.includes(genre) || source && b.source !== source) return false;
      if (filter && !format(b,filter)) return false;
      if (!terms.length) return true;
      const text = (b.title + " " + b.author).toLowerCase();
      return terms.every(t => text.includes(t));
    });
  }
  function choose(b, f) {
    preferred.set(b.id, f.id);
    picks.set(b.id, {book:b, format:f, notice:"Size not checked"});
  }
  function list() {
    const hits = matches(), g = el("genre").value;
    const whole = g && !["search","source","format"].some(k => el(k).value.trim());
    const filter = el("format").value;
    const add = hits.filter(b => !picks.has(b.id) && !format(b,filter).exists);
    if (offset >= hits.length) offset = 0;
    const page = hits.slice(offset,offset+pageSize);
    const unfiltered = pg.length && !g && !el("search").value.trim() && hits.length > 1000;
    el("prev").hidden = !offset;
    el("next").hidden = offset + pageSize >= hits.length;
    el("count").textContent = hits.length ? (offset+1) + "–" + (offset+page.length) + " of " + hits.length + " matches across " + books.length +
      " titles. Select all skips existing files and previous picks." : "No matches. Clear filters to see all books.";
    el("all").textContent = (whole ? "Select all in " + g : "Select all results") + " (" + add.length + ")";
    el("all").disabled = !add.length || !!unfiltered;
    if (unfiltered) el("all").textContent = "Choose a genre or search to select all";
    el("list").replaceChildren();
    for (const b of page) {
      const f = format(b), row = node("li",""), label = node("label",""), box = document.createElement("input");
      label.className = "pick";
      box.type = "checkbox";
      box.checked = picks.get(b.id)?.format === f;
      box.disabled = f.exists;
      const info = node("span","");
      info.append(node("b", b.title),node("br",""),node("small", [b.author,b.source,b.language || "en",...b.genres].join(" · ")));
      label.append(box,info);
      row.append(label);
      if (!el("format").value && b.formats.length > 1) {
        const select = document.createElement("select");
        select.setAttribute("aria-label","Format for " + b.title);
        for (const option of b.formats) select.append(new Option(kind(option),option.id));
        select.value = f.id;
        select.onchange = () => {
          const next = b.formats.find(o => o.id === select.value);
          if (picks.has(b.id)) {
            if (next.exists) picks.delete(b.id); else choose(b,next);
            invalidate();
          }
          preferred.set(b.id, next.id);
          list();
          el("list").querySelectorAll("li")[page.indexOf(b)].querySelector("select").focus();
        };
        row.append(select);
      } else row.append(node("small",kind(f)));
      const message = saved.get(f.name) || (f.exists ? "Filename already in library" :
        (picks.has(b.id) && !box.checked ? "Selecting replaces your other format" : ""));
      if (message) row.append(node("p",message));
      box.onchange = () => {
        if (box.checked) choose(b,f); else picks.delete(b.id);
        invalidate();
        list();
        el("list").querySelectorAll("input")[page.indexOf(b)].focus();
      };
      el("list").append(row);
    }
  }
  function invalidate() {
    completedCheck = false;
    checked = false;
    el("rights").checked = false;
    el("notice").textContent = "";
    review();
  }
  function summary() {
    const selected = [...picks.values()];
    const unknown = selected.filter(p => !bytes(p.bytes) || !p.bytes).length;
    const total = selected.reduce((sum,p) => sum + (p.bytes || 0),0);
    el("space").textContent = "Available for books: " + size(available) + " after the " + size(reserve) + " hub reserve.";
    const fits = !unknown && bytes(available) && total <= available;
    el("total").textContent = !selected.length ? "Select books to see their combined size." :
      selected.length + " selected · " + (unknown ? unknown + (unknown === 1 ? " size unknown" : " sizes unknown") :
      total.toLocaleString() + " bytes (" + size(total) + ") · " + (!bytes(available) ? "Space unknown" :
      fits ? size(available-total) + " left after saving" : size(total-available) + " more needed"));
    el("jump").hidden = busy || !selected.length;
    el("picked").textContent = selected.length + " selected" + (unknown ? "" : " · " + size(total));
    el("controls").disabled = busy;
    el("save").textContent = !selected.length || selected.some(p => !p.file) ? "Download to private library" : "Add to private library";
    el("rights").disabled = busy || !checked || !fits;
    el("check").disabled = el("clear").disabled = busy || !selected.length;
    el("save").disabled = busy || !selected.length || !checked || !fits || !el("rights").checked;
    return total;
  }
  function review() {
    el("picks").replaceChildren();
    if (start >= picks.size) start = Math.max(0, Math.floor((picks.size-1)/pageSize)*pageSize);
    el("earlier").hidden = !start;
    el("later").hidden = start + pageSize >= picks.size;
    el("earlier").disabled = el("later").disabled = busy;
    el("range").textContent = picks.size ? (start+1) + "–" + Math.min(start+pageSize,picks.size) + " of " + picks.size : "";
    el("skip").hidden = busy || !completedCheck || ![...picks.values()].some(p=>!p.bytes);
    for (const p of [...picks.values()].slice(start,start+pageSize)) {
      const {book:b,format:f} = p;
      const row = node("li",""), remove = node("button","Remove");
      remove.className = "quiet";
      remove.setAttribute("aria-label","Remove " + b.title + " from selection");
      remove.disabled = busy;
      remove.onclick = () => { picks.delete(b.id); invalidate(); list(); el("heading").focus(); };
      row.append(node("b",b.title),node("p",b.source + " · " + kind(f) + " · " + p.notice),remove);
      if (p.local) { el("picks").append(row); continue; }
      const details = node("details","");
      details.open = !!p.help;
      const link = node("a","Get the free EPUB from " + b.source + " (new tab)");
      link.href = b.page;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const label = node("label","Choose your matching EPUB for " + b.title);
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".epub,application/epub+zip";
      input.disabled = busy;
      input.onchange = () => {
        const file = input.files[0];
        if (!file) return;
        p.help = true;
        if (!/\.epub$/i.test(file.name) || !file.size || file.size > limit) {
          p.notice = "Choose an EPUB up to 24 MiB.";
          p.file = p.bytes = undefined;
        } else {
          p.file = file;
          p.bytes = file.size;
          p.notice = file.name + " · " + size(file.size) + " · Confirm the edition before saving.";
        }
        invalidate();
        el("heading").focus();
      };
      label.append(input);
      details.append(node("summary","Use a publisher download instead"),link,label);
      if (p.file) {
        const undo = node("button","Use online source");
        undo.disabled = busy;
        undo.onclick = () => { choose(b,f); invalidate(); el("heading").focus(); };
        details.append(undo);
      }
      row.append(details);
      el("picks").append(row);
    }
    summary();
  }
  async function load(next = pg) {
    const data = await request("");
    pg = next;
    existing = new Set(data.existing || []);
    if (pg.length) {
      for (const b of pg) for (const f of b.formats) f.exists = existing.has(f.name);
      books = data.books.filter(b=>b.source !== "Project Gutenberg").concat(pg);
    } else books = data.books;
    byId = new Map(books.map(b=>[b.id,b]));
    available = data.available;
    reserve = data.reserve;
    limit = data.limit;
    for (const p of picks.values()) {
      if (p.local) {
        if (existing.has(p.format.name)) throw Error("That filename already exists. Review your selected EPUBs.");
        continue;
      }
      const b = byId.get(p.book.id);
      const f = b?.formats.find(f => f.id === p.format.id);
      if (!f || f.exists) throw Error("A selected file changed or already exists. Reload to review the library.");
      p.book = b;
      p.format = f;
    }
  }
  async function importFile(p) {
    const data = new FormData();
    for (const [k,v] of Object.entries({key,title:p.book.title,language:p.book.language || "en"})) data.append(k,v);
    data.append("file",p.file,p.format.name);
    const r = await fetch("/library/own",{method:"POST",body:data});
    const url = new URL(r.url);
    if (!r.ok || !r.redirected || url.pathname !== "/library/own" || url.searchParams.get("done") !== "own-added")
      throw Error("Could not confirm the EPUB import. Review your saved files.");
  }
  async function run(saving) {
    if (busy || (saving ? el("save") : el("check")).disabled) return;
    busy = true;
    completedCheck = false;
    stopping = false;
    el("stop").hidden = picks.size < 2;
    el("stop").disabled = false;
    checked = false;
    el("rights").checked = false;
    const notice = el("notice");
    notice.textContent = "Checking hub storage…";
    review();
    try {
      await load();
      list();
      let remaining = summary();
      if (saving && (!bytes(available) || available < remaining)) throw Error("Storage changed. Check space again.");
      const count = picks.size;
      let done = 0;
      for (const [id,p] of picks) {
        if (stopping) {
          await load();
          notice.textContent = "Stopped. Remaining books are still selected. Check sizes before continuing.";
          return;
        }
        const args = {id,format:p.format.id};
        notice.textContent = (++done) + " of " + count + " · " + (saving ? (p.file ? "Adding " : "Downloading ") : "Checking ") + p.book.title + "…";
        if (!saving) {
          if (p.file) continue;
          p.bytes = undefined;
          try {
            const r = await request("/check",args);
            if (!bytes(r.bytes) || !r.bytes || r.bytes > limit) throw Error("Size unavailable.");
            available = r.available;
            p.bytes = r.bytes;
            p.notice = size(r.bytes);
            p.help = false;
          } catch (e) {
            p.notice = e.message;
            p.help = true;
          }
        } else {
          if (p.file) {
            available = (await request("")).available;
            if (!bytes(available) || available < remaining) throw Error("Check space again.");
            await importFile(p);
          } else {
            const r = await request("/save",{...args,rights:"yes",bytes:p.bytes,remaining});
            if (r.name !== p.format.name || r.bytes !== p.bytes) throw Error("Check your saved files before retrying.");
          }
          p.format.exists = true;
          saved.set(p.format.name,p.file ? "Imported privately" : "Downloaded privately");
          picks.delete(id);
          remaining -= p.bytes;
          available -= p.bytes;
        }
        if (done % 20 === 0) review();
        if (!stopping && p.book.indexed && done < count) await new Promise(resolve=>setTimeout(resolve,2000));
      }
      await load();
      completedCheck = !saving;
      checked = !saving && [...picks.values()].every(p => bytes(p.bytes) && p.bytes > 0);
      notice.textContent = saving ? "Saved privately. Check your books offline before sharing." :
        !checked ? "Some sizes are unknown. Choose a publisher file or remove those titles." :
        !bytes(available) || remainingSpaceNeeded() ? "Check available space or reduce the selection." :
        "Review the total and confirm your rights before downloading.";
    } catch (e) {
      available = null;
      notice.textContent = "Stopped. " + e.message + " Review saved files before retrying.";
    } finally {
      busy = false;
      el("stop").hidden = true;
      list();
      review();
      if (document.activeElement === document.body) notice.focus();
    }
  }
  function remainingSpaceNeeded() {
    return [...picks.values()].reduce((n,p) => n + p.bytes,0) > available;
  }
  function genres() {
    const last = el("genre").value;
    const options = [...new Set(books.flatMap(b => b.genres))].sort();
    el("genre").replaceChildren(new Option("All genres",""));
    for (const genre of options) el("genre").append(new Option(genre,genre));
    el("genre").value = options.includes(last) ? last : "";
  }
  el("index").onclick = async () => {
    if (busy) return;
    busy = true;
    const info = el("indexinfo");
    info.textContent = "Loading Gutenberg listings…";
    invalidate();
    try {
      const rows = await request("/index",{});
      const next = rows.map(([n,title,author,language,shelf])=>{
        const id = "pg-"+n;
        const genres = [...new Set(shelf.split(";").map(t=>t.trim().replace(/^Category: /,"")).filter(Boolean))];
        return {id,title,author,language,genres,indexed:true,source:"Project Gutenberg",
          page:"https://www.gutenberg.org/ebooks/"+n,
          formats:["epub","images"].map(format=>({id:format,name:id+"-"+format+".epub"}))};
      });
      await load(next);
      el("source").value = "Project Gutenberg";
      genres();
      offset = 0;
      info.textContent = pg.length.toLocaleString()+" Gutenberg text records loaded. Select all includes matches on every page. Large genres can take hours. Keep this page open.";
    } catch (e) {
      info.textContent = "Catalog refresh incomplete. "+e.message;
    } finally {
      busy = false;
      list(); review();
    }
  };
  for (const tag of ["Adventure","Autobiography","Biography","Children’s","Comedy","Drama","Fantasy","Fiction","Horror","Memoir","Mystery","Nonfiction","Philosophy","Poetry","Satire","Science Fiction","Shorts","Spirituality","Travel"]) {
    el("tag").append(new Option(tag,tag.toLowerCase().replace("’","").replace(" ","-")));
  }
  el("external").onclick = () => {
    const params = new URLSearchParams();
    if (el("query").value.trim()) params.set("query",el("query").value.trim());
    if (el("tag").value) params.set("tags[]",el("tag").value);
    window.open("https://standardebooks.org/ebooks?"+params, "_blank", "noopener,noreferrer");
  };
  el("files").onchange = () => {
    let added = 0, skipped = 0;
    const names = new Set([...picks.values()].map(p=>p.format.name));
    for (const file of el("files").files) {
      const title = file.name.replace(/\.epub$/i,"");
      const name = title.replace(/[^a-zA-Z0-9_-]+/g,"-").slice(0,90)+".epub";
      if (title === file.name || !title || !file.size || file.size > limit || existing.has(name) || names.has(name)) {
        skipped++; continue;
      }
      names.add(name);
      const id = "local-"+name;
      picks.set(id,{local:true,book:{id,title,source:"Local file"},format:{id:"epub",name},file,bytes:file.size,notice:name+" · "+size(file.size)});
      added++;
    }
    el("files").value = "";
    el("imported").textContent = added+" added to selection. "+skipped+" skipped (duplicate name, empty, over 24 MiB or wrong type).";
    invalidate();
  };
  el("skip").onclick = () => {
    for (const [id,p] of picks) if (!p.bytes) picks.delete(id);
    checked = completedCheck && picks.size > 0;
    el("rights").checked = false;
    el("notice").textContent = checked ? "Review the remaining total and confirm your rights." : "";
    review(); list(); el("heading").focus();
  };
  el("prev").onclick = () => { offset -= pageSize; list(); el("count").focus(); };
  el("next").onclick = () => { offset += pageSize; list(); el("count").focus(); };
  el("earlier").onclick = () => { start -= pageSize; review(); el("heading").focus(); };
  el("later").onclick = () => { start += pageSize; review(); el("heading").focus(); };
  for (const id of ["search","source","format","genre"]) el(id).oninput = () => { offset=0; list(); };
  el("all").onclick = () => {
    const filter = el("format").value;
    for (const b of matches()) {
      const f = format(b,filter);
      if (!picks.has(b.id) && !f.exists) choose(b,f);
    }
    invalidate(); list(); el("heading").focus();
  };
  el("reset").onclick = () => {
    for (const id of ["search","source","format","genre"]) el(id).value = "";
    offset = 0; list(); el("search").focus();
  };
  el("clear").onclick = () => { picks.clear(); invalidate(); list(); el("search").focus(); };
  el("stop").onclick = () => {
    stopping = true;
    el("stop").disabled = true;
    el("notice").textContent = "Stopping after this book…";
  };
  el("rights").onchange = summary;
  el("check").onclick = () => run(false);
  el("save").onclick = () => run(true);
  load().then(() => {
    genres();
    list(); invalidate(); root.hidden = false;
  }).catch(() => {
    root.replaceChildren(node("p","Free books unavailable. Reload this page or use the saved catalog below."));
    root.hidden = false;
  });
})();
