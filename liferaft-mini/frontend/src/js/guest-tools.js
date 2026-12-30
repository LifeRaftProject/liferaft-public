/* Calculators and two quiet games. Everything runs on this phone. */

var LITERS_PER_GALLON = 3.785411784;

function numberField(id, label, value, limits, hint) {
  return el('div', { 'class': 'field' }, [
    el('label', { 'for': id, text: label }),
    el('input', { id: id, type: 'number', inputmode: 'decimal', min: limits[0], max: limits[1], step: limits[2], value: value, 'aria-describedby': hint ? id + '-hint' : null }),
    hint ? el('small', { id: id + '-hint', 'class': 'hint', text: hint }) : null
  ]);
}

/* A number inside its limits, or null. */
function readNumber(id) {
  var input = byId(id);
  var value = parseFloat(String(input.value).replace(',', '.'));
  var fine = isFinite(value) && value >= parseFloat(input.min) && value <= parseFloat(input.max);
  input.setAttribute('aria-invalid', fine ? 'false' : 'true');
  return fine ? value : null;
}

function calculators() {
  var water = el('p', { 'class': 'result', role: 'status', 'data-testid': 'water-result' });
  var battery = el('p', { 'class': 'result', role: 'status', 'data-testid': 'battery-result' });

  function showWater() {
    var people = readNumber('water-people');
    var days = readNumber('water-days');
    if (people === null || days === null) { water.textContent = t('calc.check'); return; }
    var gallons = Math.ceil(people) * Math.ceil(days);
    water.textContent = t('calc.water.result', { gallons: formatNumber(gallons), liters: formatNumber(Math.ceil(gallons * LITERS_PER_GALLON)) });
  }
  function showBattery() {
    var size = readNumber('battery-size');
    var load = readNumber('battery-load');
    var share = readNumber('battery-share');
    if (size === null || load === null || share === null) { battery.textContent = t('calc.check'); return; }
    var wattHours = byId('battery-unit').value === 'mah' ? size * 3.7 / 1000 : size;
    var minutes = Math.floor(wattHours * share / 100 / load * 60);
    var hours = Math.floor(minutes / 60);
    // Do not round a sub-minute estimate up to a whole minute.
    battery.textContent = t('calc.battery.result', { time: hours >= 48 ? t2('hours', hours) : formatMinutes(hours >= 10 ? hours * 60 : minutes), energy: formatNumber(wattHours, 1) });
  }

  return [
    el('section', { 'class': 'card', on: { input: showWater } }, [
      el('h2', { text: t('calc.water') }),
      el('div', { 'class': 'fields' }, [
        numberField('water-people', t('calc.people'), 4, [1, 200, 1]),
        numberField('water-days', t('calc.days'), 14, [1, 90, 1])
      ]),
      water,
      el('p', { 'class': 'hint' }, [t('calc.water.basis') + ' ', el('a', { href: '#guide=water-store', text: t('calc.water.more') })])
    ]),
    el('section', { 'class': 'card', on: { input: showBattery, change: showBattery } }, [
      el('h2', { text: t('calc.battery') }),
      el('div', { 'class': 'fields' }, [
        numberField('battery-size', t('calc.size'), 10000, [1, 1000000, 'any'], t('calc.size.hint')),
        el('div', { 'class': 'field' }, [
          el('label', { 'for': 'battery-unit', text: t('calc.unit') }),
          el('select', { id: 'battery-unit' }, [el('option', { value: 'mah', text: t('calc.unit.mah') }), el('option', { value: 'wh', text: t('calc.unit.wh') })])
        ]),
        numberField('battery-load', t('calc.load'), 5, [0.1, 5000, 'any'], t('calc.load.hint')),
        numberField('battery-share', t('calc.share'), 70, [10, 100, 1], t('calc.share.hint'))
      ]),
      battery,
      el('p', { 'class': 'hint', text: t('calc.battery.basis') })
    ]),
    function () { showWater(); showBattery(); }
  ];
}

/* ---- Games ---- */
var PAIRS = ['medical', 'water', 'food', 'shelter', 'radio', 'heart'];
var LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

function memoryGame() {
  var cards = PAIRS.concat(PAIRS);
  for (var i = cards.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var swap = cards[i]; cards[i] = cards[j]; cards[j] = swap; }
  var open = [];
  var found = 0;
  var moves = 0;
  var locked = false;
  var status = el('p', { role: 'status', 'class': 'result', 'data-testid': 'memory-status' });
  function tell() { status.textContent = found === PAIRS.length ? t('game.memory.done', { moves: formatNumber(moves) }) : t('game.memory.state', { moves: formatNumber(moves), found: found, all: PAIRS.length }); }
  function face(button, up) {
    clear(button);
    button.setAttribute('aria-pressed', up ? 'true' : 'false');
    var place = Number(button.getAttribute('data-place')) + 1;
    var name = cards[place - 1];
    button.setAttribute('aria-label', up ? t('game.memory.open', { n: place, name: t('game.picture.' + name) }) : t('game.memory.closed', { n: place }));
    if (up) { button.appendChild(icon(name)); }
  }
  function turn(button) {
    if (locked || button.getAttribute('aria-pressed') === 'true') { return; }
    face(button, true);
    open.push(button);
    if (open.length < 2) { return; }
    moves += 1;
    var pair = open;
    open = [];
    if (cards[pair[0].getAttribute('data-place')] === cards[pair[1].getAttribute('data-place')]) {
      found += 1;
      pair.forEach(function (one) { one.className = 'game-card found'; one.setAttribute('aria-disabled', 'true'); });
    } else {
      locked = true;
      setTimeout(function () { pair.forEach(function (one) { face(one, false); }); locked = false; }, 900);
    }
    tell();
  }
  var board = el('div', { 'class': 'memory', role: 'group', 'aria-label': t('game.memory') }, cards.map(function (name, place) {
    var button = el('button', { type: 'button', 'class': 'game-card', 'data-place': String(place), on: { click: function () { turn(button); } } });
    face(button, false);
    return button;
  }));
  tell();
  return [status, board];
}

function lineGame() {
  var cells = ['', '', '', '', '', '', '', '', ''];
  var turnOf = 'X';
  var over = false;
  var status = el('p', { role: 'status', 'class': 'result', 'data-testid': 'line-status', text: t('game.line.turn', { player: 'X' }) });
  function play(button, place) {
    if (over || cells[place]) { return; }
    cells[place] = turnOf;
    button.textContent = turnOf;
    button.setAttribute('aria-label', t('game.line.taken', { n: place + 1, player: turnOf }));
    button.setAttribute('aria-disabled', 'true');
    var won = LINES.some(function (line) { return line.every(function (at) { return cells[at] === turnOf; }); });
    if (won) {
      Array.prototype.forEach.call(board.children, function (cell, at) {
        if (!cells[at]) { cell.setAttribute('aria-disabled', 'true'); }
      });
      over = true; status.textContent = t('game.line.won', { player: turnOf }); return;
    }
    if (cells.every(Boolean)) { over = true; status.textContent = t('game.line.draw'); return; }
    turnOf = turnOf === 'X' ? 'O' : 'X';
    status.textContent = t('game.line.turn', { player: turnOf });
  }
  var board = el('div', { 'class': 'lines', role: 'group', 'aria-label': t('game.line') }, cells.map(function (nothing, place) {
    var button = el('button', { type: 'button', 'class': 'game-cell', 'aria-label': t('game.line.free', { n: place + 1 }), on: { click: function () { play(button, place); } } });
    return button;
  }));
  return [status, board];
}

function games() {
  function game(title, about, make) {
    var place = el('div', {}, make());
    return el('section', { 'class': 'card' }, [
      el('h2', { text: title }), el('p', { text: about }), place,
      el('button', { type: 'button', 'class': 'btn quiet', text: t('game.again'), 'aria-label': t('game.again') + ': ' + title, on: { click: function () { add(clear(place), make()); } } })
    ]);
  }
  return [game(t('game.memory'), t('game.memory.about'), memoryGame), game(t('game.line'), t('game.line.about'), lineGame)];
}
