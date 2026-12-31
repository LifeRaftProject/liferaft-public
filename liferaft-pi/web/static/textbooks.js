(() => {
  'use strict';

  const limit = 8 * 1024 * 1024;
  const columns = {
    id: ['id', 'book_id', 'textbook_id'], title: ['title', 'book_title'],
    authors: ['authors', 'author'], subjects: ['subjects', 'subject'],
    language: ['language', 'languages'], license: ['license', 'item_license', 'book_license'],
    formats: ['format', 'formats']
  };

  // Quoted fields can span lines. Only genuinely empty physical records are blank.
  function* csv(text) {
    if (text.length > limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) {
      throw Error('Choose a valid text CSV up to 8 MiB.');
    }
    let i = text.startsWith('\ufeff') ? 1 : 0;
    while (i < text.length) {
      const row = [];
      const start = i;
      for (;;) {
        if (row.length === 64) throw Error('Use at most 64 columns.');
        let value = '';
        if (text[i] === '"') {
          i++;
          for (;;) {
            const end = text.indexOf('"', i);
            if (end < 0) throw Error('A quoted field is unfinished.');
            value += text.slice(i, end);
            i = end + 1;
            if (text[i] !== '"') break;
            value += '"';
            i++;
          }
        } else {
          const from = i;
          while (i < text.length && !',\r\n"'.includes(text[i])) i++;
          value = text.slice(from, i);
        }
        row.push(value);
        if (text[i] !== ',') break;
        i++;
      }
      if (i < text.length && !'\r\n'.includes(text[i])) throw Error('Check CSV quotes and commas.');
      if (i !== start) yield row;
      if (text[i] === '\r') i++;
      if (text[i] === '\n') i++;
    }
  }

  function parse(text) {
    const lines = csv(text);
    const header = lines.next().value;
    if (!header) throw Error('A header row is required.');
    const index = new Map();
    header.forEach((cell, i) => {
      const key = cell.trim().toLowerCase().replace(/[ -]+/g, '_');
      for (const [name, aliases] of Object.entries(columns)) {
        if (!aliases.includes(key)) continue;
        if (index.has(name)) throw Error('Use only one column for ' + name + '.');
        index.set(name, i);
      }
    });
    if (!index.has('id') || !index.has('title')) throw Error('Include id and title columns.');
    const ids = new Set();
    const rows = [];
    for (const cells of lines) {
      if (rows.length === 10000) throw Error('Use at most 10,000 books.');
      const where = 'Book ' + (rows.length + 1) + ': ';
      if (cells.length !== header.length) throw Error(where + 'check the column count.');
      const get = key => {
        const value = index.has(key) ? cells[index.get(key)].trim() : '';
        if (value.length > 1024) throw Error(where + key + ' exceeds 1,024 characters.');
        return value;
      };
      const id = get('id'), title = get('title');
      if (!id || !title || /[\r\n\t]/.test(id)) throw Error(where + 'check the ID and title.');
      if (ids.has(id)) throw Error(where + 'duplicate ID.');
      ids.add(id);
      const formats = new Set();
      for (const label of get('formats').split(/[;,|]/)) {
        const name = label.trim();
        if (name) formats.add(/^(pdf|epub|html)$/i.test(name) ? name.toUpperCase() : name);
      }
      const details = [get('authors'), get('subjects'), get('language')].filter(Boolean).join(' · ');
      rows.push({id, title, details, formats: [...formats].join(', '), license: get('license')});
    }
    return rows;
  }

  function search(rows, query) {
    const terms = query.trim().toLowerCase().split(/\s+/);
    return rows.filter(row => {
      const label = [row.id, row.title, row.details, row.formats].join(' ').toLowerCase();
      return terms.every(term => label.includes(term));
    });
  }

  function mount(root) {
    const el = name => root.querySelector('[data-tb="' + name + '"]');
    const file = el('file'), complete = el('complete'), load = el('load');
    const status = el('status'), query = el('search'), list = el('list'), more = el('more');
    let version = 0, rows = null, matches = [], shown = 0;

    function page() {
      for (const row of matches.slice(shown, shown + 25)) {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = row.title;
        item.append(title);
        for (const line of ['ID ' + row.id, row.details, 'Reported formats: ' + (row.formats || 'unknown'),
          'Book license: ' + (row.license || 'unknown')]) {
          if (line) item.append(document.createElement('br'), line);
        }
        list.append(item);
        shown++;
      }
      more.hidden = shown === matches.length;
      el('count').textContent = matches.length ? 'Showing ' + shown + ' of ' + matches.length + ' matches.'
        : rows.length ? 'No matches. Clear the search or try fewer words.' : 'The complete list has no books.';
    }
    function filter() {
      list.replaceChildren();
      matches = search(rows, query.value);
      shown = 0;
      page();
    }
    query.oninput = filter;
    more.onclick = page;
    file.onchange = () => {
      version++;
      complete.checked = false;
      complete.disabled = !file.files.length;
      load.disabled = true;
      status.textContent = file.files.length ? 'Confirm the complete list before loading.' : 'No file selected.';
    };
    complete.onchange = () => {
      version++;
      load.disabled = !complete.checked || !file.files.length;
    };
    load.onclick = async () => {
      const selected = file.files[0];
      if (!selected || !complete.checked) return;
      const attempt = ++version;
      load.disabled = true;
      complete.checked = false;
      complete.disabled = true;
      status.textContent = 'Checking the list…';
      let next;
      let reason = 'Could not read this file as UTF-8.';
      try {
        if (selected.size > limit) {
          reason = 'Choose a CSV up to 8 MiB.';
        } else {
          const bytes = await selected.arrayBuffer();
          if (attempt !== version) return;
          const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
          try { next = parse(text); } catch (error) { reason = error.message; }
        }
      } catch { /* Keep the previous list and do not display local file errors. */ }
      if (attempt !== version) return;
      complete.disabled = false;
      if (!next) {
        status.textContent = reason + (rows ? ' Previous results kept.' : ' No list loaded.');
        return;
      }
      rows = next;
      status.textContent = 'List loaded.';
      el('origin').textContent = selected.name + ' · ' + rows.length + ' books · Loaded ' + new Date().toLocaleString();
      el('results').hidden = false;
      query.value = '';
      filter();
    };
  }

  if (typeof module !== 'undefined') module.exports = {parse, search, mount};
  else mount(document.getElementById('textbook-discovery'));
})();
