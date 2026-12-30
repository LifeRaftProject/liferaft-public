/* Supplies and notes: what the owner counted and what happened. Only the owner sees them. Amounts travel in tenths. */
var planRound = 0;
var SUPPLY_IDEAS = [['plan.idea.water', null], ['plan.idea.food', 'plan.unit.meals'], ['plan.idea.medicine', 'plan.unit.doses'], ['plan.idea.batteries', 'plan.unit.pieces']];

/* "12.5" or "12,5" as 125; null when it isn't an amount. An empty box is 0 only where that means "not known". */
function tenths(text, emptyIsZero) {
  var value = String(text).trim().replace(',', '.');
  if (!value) { return emptyIsZero ? 0 : null; }
  return /^\d{1,6}(\.\d)?$/.test(value) ? Math.round(Number(value) * 10) : null;
}
function amountText(t10) { return formatNumber(t10 / 10, 1); }

function lasts(one) {
  if (!one.use) { return t('plan.no_use'); }
  var days = one.have / one.use;
  return days < 2 ? t('plan.lasts_hours', { n: formatNumber(Math.floor(days * 24)) }) : t('plan.lasts_days', { n: formatNumber(Math.floor(days * 10) / 10, 1) });
}

function loadSupplies() {
  var items = byId('supply-items');
  if (!items) { return Promise.resolve(); }
  planRound += 1;
  var mine = planRound;
  function current() { return mine === planRound && byId('supply-items') === items; }
  return send('GET', 'supplies', undefined, 'admin-supplies.json').then(function (data) {
    if (current()) { paintSupplies(data.supplies); }
  }, function (problem) {
    if (!current()) { return; }
    add(clear(items), [
      el('p', { 'class': 'message bad', role: 'alert', text: explain(problem) }),
      el('button', { type: 'button', 'class': 'btn quiet', text: t('again'), on: { click: function () {
        if (!current()) { return; }
        add(clear(items), el('p', { role: 'status', text: t('loading') }));
        loadSupplies();
      } } })
    ]);
  });
}

function paintSupplies(list) {
  add(clear(byId('supply-items')), list.length ? list.map(supplyRow) : [el('p', { text: t('plan.none') })]);
}

function changeSupply(method, path, body, done) {
  var place = byId('supply-message');
  return send(method, path, body, 'admin-supplies.json').then(function (data) {
    planRound += 1;
    paintSupplies(data.supplies);
    say(place, done, 'good');
    return '';
  });
}
function changeSupplyByButton(method, path, body, done) {
  changeSupply(method, path, body, done).then(null, function (problem) { say(byId('supply-message'), explain(problem), 'bad'); loadSupplies(); });
}

function supplyForm(id, one, label, save) {
  var number = function (value, blank) { return value || !blank ? String(value / 10) : ''; };
  return sendForm(id, [
    el('div', { 'class': 'fields' }, [
      field({ id: id + '-name', name: 'name', label: t('plan.name'), value: one.name, attrs: { maxlength: '40' } }),
      field({ id: id + '-unit', name: 'unit', label: t('plan.unit'), value: one.unit, attrs: { maxlength: '12' } }),
      field({ id: id + '-have', name: 'have', label: t('plan.have'), value: one.have === null ? '' : number(one.have, false), attrs: { inputmode: 'decimal' } }),
      field({ id: id + '-use', name: 'use', label: t('plan.use'), hint: t('plan.use.hint'), value: number(one.use, true), attrs: { inputmode: 'decimal' } })
    ])
  ], label, function () {
    var have = tenths(byId(id + '-have').value, false), use = tenths(byId(id + '-use').value, true);
    if (have === null || use === null) { return Promise.reject(new Problem('refused', 0, { error: 'bad_value', field: have === null ? 'have' : 'use' })); }
    return save({ name: byId(id + '-name').value.trim(), unit: byId(id + '-unit').value.trim(), have: have, use: use });
  });
}

function supplyRow(one) {
  var ask = el('div', {});
  var days = one.use ? one.have / one.use : null;
  function step(name, by, label) {
    return el('button', { type: 'button', 'class': 'btn quiet', 'data-action': name, text: by < 0 ? '−1' : '+1', 'aria-label': t(label, { name: one.name }), disabled: by < 0 && one.have === 0, on: { click: function () {
      changeSupplyByButton('PUT', 'supplies/' + one.id, { name: one.name, unit: one.unit, have: Math.max(0, Math.min(9999999, one.have + by)), use: one.use }, t('saved'));
    } } });
  }
  return el('article', { 'class': 'package', 'data-supply': one.id }, [
    days !== null && days < 3 ? el('p', {}, el('span', { 'class': 'tag urgent', text: t(days < 1 ? 'plan.almost_out' : 'plan.low') })) : null,
    el('h3', { dir: 'auto', text: one.name }),
    el('p', { dir: 'auto', text: [amountText(one.have) + (one.unit ? ' ' + one.unit : ''), one.use ? t('plan.per_day', { n: amountText(one.use) }) : null].filter(Boolean).join(' · ') }),
    el('p', { 'class': 'hint', text: lasts(one) + ' ' + t('plan.counted', { time: one.counted === null ? t('time.unknown') : formatTime(one.counted) }) }),
    el('p', { 'class': 'row' }, [
      step('less', -10, 'plan.less'), step('more', 10, 'plan.more'),
      el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'change', text: t('plan.change'), 'aria-label': t('plan.change') + ' ' + one.name, on: { click: function () {
        add(clear(ask), supplyForm('edit-' + one.id, one, t('save'), function (wish) { return changeSupply('PUT', 'supplies/' + one.id, wish, t('saved')); }));
      } } }),
      el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'remove', text: t('plan.remove'), 'aria-label': t('plan.remove') + ' ' + one.name, on: { click: function () {
        askFirst(ask, t('plan.remove.ask', { name: one.name }), t('plan.remove'), function () { changeSupplyByButton('DELETE', 'supplies/' + one.id, undefined, t('plan.removed')); });
      } } })
    ]),
    ask
  ]);
}

function suppliesCard() {
  var country = owner.state.region.country;
  return card(t('plan.supplies'), [
    el('p', { text: t('plan.supplies.about') }),
    el('p', { 'class': 'message', id: 'supply-message', hidden: true }),
    el('div', { 'class': 'rows', id: 'supply-items' }, el('p', { text: t('loading') })),
    el('h3', { text: t('plan.add.title') }),
    el('p', { 'class': 'row' }, SUPPLY_IDEAS.map(function (idea) {
      return el('button', { type: 'button', 'class': 'btn quiet', 'data-idea': idea[0], text: t(idea[0]), on: { click: function () {
        byId('supply-new-name').value = t(idea[0]);
        byId('supply-new-unit').value = t(idea[1] || (country === 'US' ? 'plan.unit.gallons' : 'plan.unit.liters'));
        byId('supply-new-have').focus();
      } } });
    })),
    supplyForm('supply-new', { name: '', unit: '', have: null, use: 0 }, t('plan.add'), function (wish) {
      return changeSupply('POST', 'supplies', wish, t('plan.added')).then(function () { byId('supply-new').reset(); return ''; });
    })
  ]);
}

/* Every note, newest first. At most four pages. */
function allNotes(current) {
  var all = [];
  function page(before) {
    return send('GET', before ? 'notes-before/' + before : 'notes', undefined, 'admin-notes.json').then(function (data) {
      if (current && !current()) { return []; }
      all = all.concat(data.notes);
      return data.older === null ? all : page(data.older);
    });
  }
  return page(null);
}

/* Filter only the owner rows already on screen. Leave the draft and the full copy alone. */
function filterPlanNotes() {
  var query = byId('note-filter').value.trim().toLowerCase();
  var rows = byId('note-items').querySelectorAll('[data-note]');
  var matches = 0;
  Array.prototype.forEach.call(rows, function (row) {
    row.hidden = row.querySelector('.notice-text').textContent.toLowerCase().indexOf(query) === -1;
    if (!row.hidden) { matches += 1; }
  });
  byId('note-reset').hidden = !query;
  byId('note-matches').textContent = !query ? '' : matches ?
    t('plan.notes.matches', { count: formatNumber(matches), total: formatNumber(rows.length) }) : t('plan.notes.no_match');
}

var noteRound = 0;
function loadNotes() {
  noteRound += 1;
  var mine = noteRound;
  return allNotes().then(function (list) {
    if (mine !== noteRound || !byId('note-items')) { return; }
    if (!list.length && (document.activeElement === byId('note-filter') || document.activeElement === byId('note-reset'))) {
      byId('note-text').focus();
    }
    byId('note-filters').hidden = !list.length;
    if (!list.length) { byId('note-filter').value = ''; }
    add(clear(byId('note-items')), list.length ? list.map(noteRow) : [el('p', { text: t('plan.notes.none') })]);
    filterPlanNotes();
  }, function (problem) {
    if (mine !== noteRound) { return; }
    var loading = byId('note-loading');
    if (loading) { loading.remove(); }
    if (byId('note-message')) { say(byId('note-message'), explain(problem), 'bad'); }
  });
}

function changeNotes(method, path, done) {
  var place = byId('note-message');
  press(place, send(method, path, undefined, 'admin-notes.json')).then(function () { say(place, done, 'good'); loadNotes(); }, function () { loadNotes(); });
}

function noteRow(one) {
  var ask = el('div', {});
  return el('article', { 'class': 'package', 'data-note': one.id }, [
    el('p', { 'class': 'hint', text: one.time === null ? t('time.unknown') : formatTime(one.time) }),
    el('p', { 'class': 'notice-text', dir: 'auto', text: one.text }),
    el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'remove', text: t('plan.note.remove'), on: { click: function () {
      askFirst(ask, t('plan.note.remove.ask'), t('plan.note.remove'), function () { changeNotes('DELETE', 'notes/' + one.id, t('plan.note.removed')); });
    } } })),
    ask
  ]);
}

/* A text file with the supplies and the notes, oldest note first. */
function savePlanCopy() {
  var place = byId('note-message');
  var token = owner.token, generation = owner.copyGeneration;
  function current() {
    return !owner.copiesClosed && owner.copyGeneration === generation && owner.token === token && byId('note-message') === place;
  }
  if (!place || !token || !current()) { return; }
  press(place, Promise.all([send('GET', 'supplies', undefined, 'admin-supplies.json'), allNotes(current)])).then(function (both) {
    var lines = [t('plan.supplies')].concat(both[0].supplies.map(function (one) {
      return '- ' + one.name + ': ' + amountText(one.have) + (one.unit ? ' ' + one.unit : '') + (one.use ? ', ' + t('plan.per_day', { n: amountText(one.use) }) : '');
    }));
    lines = lines.concat(['', t('plan.notes')], both[1].slice().reverse().map(function (one) { return (one.time === null ? t('time.unknown') : formatTime(one.time)) + '  ' + one.text; }));
    if (!current()) { return; }
    try { saveFile('life-raft-mini-supplies-and-notes.txt', lines.join('\n') + '\n', 'text/plain;charset=utf-8'); }
    catch (e) { say(place, t('backup.download_failed'), 'bad'); return; }
    say(place, t('plan.saved'), 'good');
  }, quietly);
}

function notesCard() {
  var ask = el('div', {});
  return card(t('plan.notes'), [
    el('p', { 'class': 'hint', text: t('plan.notes.about') }),
    sendForm('note-form', [field({ id: 'note-text', name: 'text', type: 'textarea', label: t('plan.note'), value: '', attrs: { maxlength: '160', rows: '3' } })], t('plan.note.add'), function () {
      var text = byId('note-text').value.trim();
      if (!text) { return Promise.reject(new Problem('refused', 0, { error: 'bad_value', field: 'text' })); }
      return send('POST', 'notes', { text: text }, 'admin-notes.json').then(function () { byId('note-text').value = ''; loadNotes(); return t('plan.note.added'); });
    }),
    el('p', { 'class': 'message', id: 'note-message', hidden: true }),
    el('p', { 'class': 'hint', id: 'plan-copy-warning', text: t('plan.copy.warning') }),
    el('p', { 'class': 'row' }, [
      el('button', { type: 'button', 'class': 'btn quiet', id: 'plan-save', 'aria-describedby': 'plan-copy-warning', text: t('plan.save'), on: { click: savePlanCopy } }),
      el('button', { type: 'button', 'class': 'btn danger', id: 'notes-clear', text: t('plan.clear'), on: { click: function () {
        askFirst(ask, t('plan.clear.ask'), t('plan.clear'), function () { changeNotes('DELETE', 'notes', t('plan.cleared')); });
      } } })
    ]),
    ask,
    el('p', { 'class': 'hint', text: t('plan.notes.kept') }),
    el('div', { id: 'note-filters', hidden: true }, [
      field({ id: 'note-filter', type: 'search', label: t('plan.notes.filter'), hint: t('plan.notes.scope'),
        attrs: { autocomplete: 'off', spellcheck: 'false', 'aria-controls': 'note-items', on: { input: filterPlanNotes } } }),
      el('button', { type: 'button', 'class': 'btn quiet', id: 'note-reset', hidden: true, text: t('plan.notes.reset'), on: { click: function () {
        var input = byId('note-filter');
        input.value = '';
        input.focus();
        filterPlanNotes();
      } } }),
      el('p', { 'class': 'hint', id: 'note-matches', role: 'status' })
    ]),
    el('div', { 'class': 'rows', id: 'note-items' }, el('p', { id: 'note-loading', text: t('loading') }))
  ]);
}

PANELS.plan = function () {
  setTimeout(function () { loadSupplies(); loadNotes(); }, 0);
  return [suppliesCard(), notesCard()];
};
