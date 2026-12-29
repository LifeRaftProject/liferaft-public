'use strict';
(() => {
  const key = location.hash.slice(1) || sessionStorage.getItem('key') || '';
  if (location.hash) { sessionStorage.setItem('key', key); history.replaceState(null, '', '/'); }
  const main = document.getElementById('main');
  let about = null, screen = 0;

  /* ---- Small tools. Text always goes in as text, never as HTML. ---- */
  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) { if (k === 'on') e.addEventListener('click', v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
    e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
    return e;
  }
  const p = (...t) => el('p', null, ...t), box = (cls, ...k) => el('div', { className: 'box ' + cls }, ...k);
  const button = (text, on, second) => el('button', { type: 'button', className: second ? 'second' : '', on }, text);
  const facts = (rows) => el('dl', null, rows.filter((r) => r[1] !== null && r[1] !== undefined).flatMap(([a, b]) => [el('dt', null, a), el('dd', null, b)]));
  const home = () => button('Back to the start', start, true);
  const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  function show(title, ...kids) { screen++; main.replaceChildren(el('h1', null, title), ...kids.flat().filter(Boolean)); document.title = title + ' · Life Raft Installer'; main.focus(); scrollTo(0, 0); return screen; }

  async function ask(name, body, collection) {
    let r;
    try { r = await fetch('/api/' + name, { method: 'POST', headers: { 'Content-Type': body instanceof File ? 'application/octet-stream' : 'application/json', 'X-Life-Raft-Key': key, ...(name === 'card-file' && typeof collection === 'string' ? { 'X-Life-Raft-Collection': collection } : {}), ...(body instanceof File ? { 'X-Life-Raft-Name': encodeURIComponent(body.name) } : {}) }, body: body instanceof File ? body : JSON.stringify(body || {}) }); }
    catch { throw { title: 'Could not reach the installer.', help: 'Check whether the installer window is still open before continuing.' }; }
    if (r.status === 403) throw { title: 'This page belongs to an earlier start of the installer.', help: 'Close it and open "Install Life Raft" again.' };
    const v = await r.json().catch(() => ({}));
    if (!r.ok) throw v.error || { title: 'The installer returned an error.', help: 'Open "Install Life Raft" again.' };
    return v;
  }
  const BOARD = { same: 'Nothing was written to the board. It still has its own program and settings. If it does not start by itself, unplug it and plug it in again.', partly: 'The board was changed, but not completely, so it may not start now. What was on it before is saved on this PC. Install again, or restore the backup.', written: 'Everything was written to the board.' };
  function failed(e, again) {
    show(e.title || 'That did not work.', box('bad', e.board ? p(el('strong', null, BOARD[e.board])) : null, p(e.help || ''), e.step ? p('It stopped at this step: ', e.step.replace(/\.+$/, ''), '.') : null, e.details ? el('details', null, el('summary', null, 'Technical details'), el('pre', null, e.details)) : null), again ? button('Try again', again) : null, home());
  }
  /* Shows the steps that the installer reports. Nothing here moves by itself. */
  async function work(title, name, body, note) {
    const list = el('ul', { className: 'steps' }), bar = el('progress', { max: 100, hidden: true, 'aria-label': 'Progress of this step' }), live = el('p', { role: 'status', className: 'spoken' });
    show(title, box('', list, bar), live, note ? box('warn', p(note)) : null);
    const { job } = await ask(name, body);
    for (;;) {
      const j = await ask('job', { job });
      list.replaceChildren(...j.steps.map((s) => el('li', { className: s.done ? 'done' : '' }, s.text, s.note && !s.done ? el('p', { className: 'soft' }, s.note) : null)));
      const last = j.steps[j.steps.length - 1];
      const now = last ? last.text + (last.note && !last.done ? ' ' + last.note : '') : ''; if (live.textContent !== now) live.textContent = now;
      bar.hidden = !(last && !last.done && last.percent !== null); if (!bar.hidden) bar.value = last.percent;
      if (j.state === 'done') return j.result;
      if (j.state === 'failed') throw j.error;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  const go = (fn, again) => async (...a) => { try { await fn(...a); } catch (e) { failed(e && e.title ? e : { title: 'This page had a problem.', help: 'Open "Install Life Raft" again.', details: String(e) }, again); } };

  /* ---- First page ---- */
  const MINI = 'Life Raft Mini on an ESP32 board', PI = 'Life Raft on a Raspberry Pi';
  const start = go(async () => {
    const gen = screen;
    let info;
    try { info = await ask('about'); } catch (e) { if (screen !== gen) return; throw e; }
    if (screen !== gen) return;
    about = info;
    document.getElementById('test').hidden = about.channel === 'release'; document.getElementById('version').textContent = 'Installer ' + about.installer;
    const item = (title, text, on) => el('li', null, el('button', { type: 'button', on }, el('strong', null, title), text));
    show('What would you like to do?',
      about.unfinished ? box('bad', el('h2', null, 'An earlier step did not finish'), p('A board was being changed when the installer stopped. Its software is saved on this PC. Connect that board, then install again or restore the backup.'), button('Install again', () => pick('install')), button('Restore the backup', () => pick('restore'), true)) : null,
      about.problem ? box('bad', p(about.problem.title), p(about.problem.help)) : null,
      el('h2', null, MINI), el('ul', { className: 'choices' },
        item('Install Life Raft Mini', 'Put the program on a new board, or a newer version on a Mini.', () => pick('install')),
        item('Create a reusable setup profile', 'Choose settings once, then import the YAML on a new Mini. No passwords are included.', profilePage),
        item('Manage an existing Mini', 'Open its owner Wi-Fi, see its version, print cards.', () => pick('manage')),
        item('Set up a device for somebody else', 'A clean device without anything of yours.', giftPage),
        item('Prepare an optional memory card', 'Extra content for a Mini with a card slot.', cardPage)),
      el('h2', null, PI), el('ul', { className: 'choices' },
        item('Raspberry Pi card availability', 'This installer cannot make a bootable card. See what is available.', () => piPage('install')),
        item('Update an existing Raspberry Pi Life Raft', 'Put a newer version on a Life Raft that already runs.', () => piPage('update'))),
      el('h2', null, 'Any device'), el('ul', { className: 'choices' },
        item('Back up a device', 'Save what is on it to this PC.', () => pick('backup')),
        item('Restore a device', 'Put a saved copy back.', () => pick('restore')),
        item('Recover access', 'For a lost password or passphrase.', () => pick('recover')),
        item('Check device health', 'See if a device answers and what it runs.', () => pick('health'))),
      el('details', null, el('summary', null, 'Advanced'), p('Mini program in this installer: ', about.version || 'none', about.channel === 'development' ? '. It is a test version, signed with a test key. It is not meant to be passed on.' : '.'),
        about.boards.map((b) => p(b.name, ': ', b.tested.map((t) => `${t.kind}, ${t.passed} checks passed on ${when(t.date)}`).join('; '), '. Not yet tested with phones.')),
        p('For developer tools and tests, see liferaft-installer/README.md in the Life Raft source repository.')));
  });

  /* ---- Reusable setup profile (local, no hardware or network access) ---- */
  const PRESETS = {
    emergency: ['Emergency Mini', { access: 'password', max_guests: 4, session_minutes: 0, power_mode: 'EMERGENCY' }],
    apartment: ['Apartment building', { access: 'password', max_guests: 8, session_minutes: 60, power_mode: 'EMERGENCY' }],
    neighborhood: ['Neighborhood', { access: 'password', max_guests: 8, session_minutes: 60, power_mode: 'EMERGENCY' }],
    school: ['School / classroom', { access: 'password', max_guests: 8, session_minutes: 60, power_mode: 'EMERGENCY' }],
    remote: ['Remote community', { access: 'password', max_guests: 6, session_minutes: 60, power_mode: 'EMERGENCY' }],
    relief: ['Relief center', { access: 'password', max_guests: 8, session_minutes: 0, power_mode: 'EMERGENCY' }],
    library: ['Offline library', { access: 'password', max_guests: 4, session_minutes: 60, power_mode: 'EMERGENCY' }],
    home: ['At home', { access: 'password', max_guests: 4, session_minutes: 60, power_mode: 'EMERGENCY' }],
    community: ['A public spot, open to anyone nearby', { access: 'open', max_guests: 10, session_minutes: 0, power_mode: 'EMERGENCY' }],
    battery: ['Longest battery life', { access: 'password', max_guests: 4, session_minutes: 30, power_mode: 'CONSERVATION' }],
    travel: ['Vehicle or travel bag', { access: 'password', max_guests: 4, session_minutes: 30, power_mode: 'TRAVEL' }]
  };
  const POWER = { EMERGENCY: 'Always on', CONSERVATION: 'Save power: Wi-Fi for part of each hour', TRAVEL: 'On request: Wi-Fi for 30 minutes at a time' };
  const HARDWARE = {
    auto: 'Works with both boards. The classic ESP32 has no card slot and no button.',
    'xiao-esp32s3-sense': 'Has a memory card slot for extra content, and a button that starts Wi-Fi on request.',
    'esp32-classic-4mb': 'Experimental. No card slot, so only the built-in guides. No button, so "On request" starts when you plug it in.'
  };
  const download = (name, text) => { const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' })); const a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  function profilePage() {
    const select = (id, entries) => el('select', { id }, ...entries.map(([value, text]) => el('option', { value }, text)));
    const preset = select('profile-preset', Object.entries(PRESETS).map(([k, [text]]) => [k, text]));
    preset.value = 'home';
    const hardware = select('profile-hardware', [['auto', 'Any Life Raft Mini board'], ...Object.entries(LRSetupConfig.BOARDS).map(([k, b]) => [k, b.name])]);
    const able = el('p', { className: 'soft', id: 'profile-able' });
    const ssid = el('input', { id: 'profile-ssid', value: 'Life Raft Guest', maxLength: 32, autocomplete: 'off' });
    const access = select('profile-access', [['password', 'With a password'], ['open', 'Open, without a password']]);
    const count = el('input', { id: 'profile-guests', type: 'number', min: 1, max: 10 });
    const duration = el('input', { id: 'profile-minutes', type: 'number', min: 0, max: 1440 });
    const country = el('input', { id: 'profile-country', maxLength: 2, placeholder: 'Optional country code', autocomplete: 'off' });
    const number = el('input', { id: 'profile-number', maxLength: 6, inputMode: 'numeric', autocomplete: 'off' });
    const power = select('profile-power', Object.entries(POWER));
    const custom = el('input', { id: 'profile-custom', type: 'checkbox' });
    const customGuest = el('input', { id: 'profile-custom-guest', type: 'checkbox' });
    const opened = el('input', { id: 'profile-open', type: 'file', accept: '.yaml,.yml,text/plain' });
    const result = el('textarea', { id: 'profile-output', readOnly: true, rows: 16 });
    const status = el('p', { role: 'status', id: 'profile-status' });
    const faults = el('ul', { id: 'profile-faults' });
    const secrets = button('Download the secrets file to fill in', () => download('liferaft-secrets.yaml', LRSetupConfig.secretsTemplate(wanted())), true);
    const names = { owner: 'owner_passphrase', guest: 'guest_password' };
    const field = (name, input) => input.type === 'checkbox' ? el('label', { className: 'check' }, input, name) : el('label', null, name, input);
    const guestOwn = field('Use my own guest Wi-Fi password', customGuest);
    const wanted = () => [custom.checked ? names.owner : null, access.value === 'password' && customGuest.checked ? names.guest : null].filter(Boolean);
    const update = () => {
      able.textContent = HARDWARE[hardware.value];
      guestOwn.hidden = access.value !== 'password';
      secrets.hidden = !wanted().length;
      const optional = (input) => input.value === '' ? undefined : Number(input.value);
      try {
        result.value = LRSetupConfig.createProfile({ hardware: hardware.value, ssid: ssid.value || undefined, access: access.value, max_guests: optional(count), session_minutes: optional(duration),
          country: country.value.trim().toUpperCase() || null, emergency_number: number.value.trim() || null, power_mode: power.value,
          owner_secret: custom.checked ? names.owner : undefined, guest_secret: access.value === 'password' && customGuest.checked ? names.guest : undefined });
        status.textContent = 'Profile ready. No device has been changed.'; faults.replaceChildren(); return true;
      } catch (e) { result.value = ''; status.textContent = 'This profile cannot be made yet.' + ((e.problems || []).length ? ' See the issues below.' : ''); faults.replaceChildren(...(e.problems || []).map((x) => el('li', null, LRSetupConfig.explain({ ...x, line: undefined })))); return false; }
    };
    const apply = (name) => { const s = PRESETS[name][1]; access.value = s.access; count.value = s.max_guests; duration.value = s.session_minutes; power.value = s.power_mode; };
    preset.addEventListener('change', () => { apply(preset.value); update(); });
    for (const input of [hardware, access, custom, customGuest, power]) input.addEventListener('change', update);
    for (const input of [ssid, count, duration, country, number]) input.addEventListener('input', update);
    /* A profile made earlier. It is checked first; nothing is taken from one that has a fault. */
    let latestOpen = 0;
    opened.addEventListener('change', async () => {
      const file = opened.files && opened.files[0];
      if (!file) return;
      const attempt = ++latestOpen;
      opened.value = '';
      let text;
      try { text = file.size > 8192 ? null : await file.text(); }
      catch {
        if (attempt !== latestOpen) return;
        status.textContent = 'Could not read that file. Choose it again or try another profile.';
        faults.replaceChildren();
        return;
      }
      if (attempt !== latestOpen) return;
      const c = text === null ? { ok: false, problems: [{ code: 'too_large' }] } : LRSetupConfig.check(text, '', { without_secrets: true });
      if (!c.ok) { status.textContent = 'That file was not opened.' + (c.problems.length ? ' See the issues below.' : ''); faults.replaceChildren(...c.problems.map((x) => el('li', null, LRSetupConfig.explain(x)))); return; }
      const s = c.settings;
      hardware.value = s.hardware; ssid.value = s.ssid || ''; access.value = s.access; count.value = s.max_guests ?? ''; duration.value = s.session_minutes ?? '';
      country.value = s.country || ''; number.value = s.emergency_number || ''; power.value = s.power_mode || 'EMERGENCY';
      custom.checked = !!s.owner_secret; customGuest.checked = !!s.guest_secret; names.owner = s.owner_secret || 'owner_passphrase'; names.guest = s.guest_secret || 'guest_password';
      if (update() && c.version === 1) status.textContent = 'This is a version 1 profile. It still works. Downloading writes it as version 2.';
    });
    show('Create a setup profile', box('profile', p('Import this file on a new Mini from its private first-start page. The Mini makes new passwords there. If you choose your own password, keep it in the secrets file and open that there too.'),
      field('Open a profile made earlier (optional)', opened), field('Start from', preset), field('Board', hardware), able,
      field('Guest Wi-Fi name (empty: the Mini suggests one)', ssid), field('Guest Wi-Fi access', access), guestOwn, field('Use my own administrator password', custom),
      field('Most guests at once', count), field('Guest session minutes (0 is no limit)', duration), field('Power mode', power),
      field('Country code', country), field('Emergency number (check it locally)', number),
      p('A profile may contain your network name or region. Take private details out before you share it.'), field('YAML profile', result), status, faults,
      button('Download YAML profile', () => { if (update()) download('liferaft-mini.yaml', result.value); }), secrets, button('Start over', profilePage, true)), home());
    apply('home'); update();
  }

  /* ---- Choosing a device ---- */
  const NEEDS = {
    install: ['Install Life Raft Mini', install], manage: ['Manage a Mini', manage], backup: ['Back up a device', backup], restore: ['Restore a device', restore], recover: ['Recover access', recover], health: ['Check device health', health], gift: ['A Mini for somebody else', (d) => install(d, true)] };
  const pick = go(async (what) => {
    const [title, next] = NEEDS[what];
    const n = show(title, p('Looking for devices on USB...'));
    const { ports } = await ask('ports');
    if (n !== screen) return;
    const both = ['backup', 'restore', 'recover', 'health'].includes(what);
    const light = what === 'manage' || what === 'health';
    const radios = ports.map((x, i) => el('label', null, el('input', { type: 'radio', name: 'port', value: x.port, checked: ports.length === 1 && i === 0 }), el('span', null, el('strong', null, x.name || 'USB device'), el('br'), el('span', { className: 'soft' }, x.port))));
    const chosen = () => main.querySelector('input[name=port]:checked')?.value;
    show(title,
      ports.length ? box('', el('h2', null, 'Which device?'), radios,
        p({ install: 'The installer first asks the board what it is. The board restarts for that. Nothing is written yet.', backup: 'The board restarts, and is read for two to ten minutes. Nothing is written to it.' }[what] || (light ? 'Nothing is written to it.' : 'The board restarts to say what it is. Nothing is written yet.')),
        el('p', { className: 'soft' }, 'The name describes the USB part of the board, not its chip. Unplug other boards if you are not sure.'))
        : box('warn', el('h2', null, 'No device found on USB'), p('Connect the board to this PC with a USB cable that carries data. Many cables only charge. Then look again.')),
      ports.length ? button('Continue', go(async () => {
        const port = chosen(); if (!port) return main.querySelector('input[name=port]').focus();
        if (light) return next({ port });
        await next(await work('Finding your device', 'look', { port }, 'Leave the cable connected.'));
      }, () => pick(what))) : null,
      button('Look again', () => pick(what), !!ports.length), both ? button('My device is a Raspberry Pi', () => piPage(what), true) : null, home());
  }, () => start());
  const label = (d) => d.running ? `Life Raft Mini ${d.running.version}` : d.existing && d.existing.name ? `${d.existing.name}${d.existing.version ? ' ' + d.existing.version : ''}` : 'Not recognized';
  const about_device = (d) => box('', el('h2', null, 'Your board'), facts([['Chip', `${d.chip}, revision ${d.revision || 'unknown'}`], ['Flash memory', d.flash_mb ? d.flash_mb + ' MB' : 'Could not be read'], ['Extra memory', d.psram_mb ? d.psram_mb + ' MB' : 'None found'], ['USB connection', `${d.usb_name || 'Unknown'} on ${d.port}`], ['Can do', d.features || null], ['Program on it now', label(d)], ['Has an owner', d.running ? (d.running.owner ? 'Yes' : 'No') : null]]));

  /* ---- Install ---- */
  async function install(d, gift) {
    if (!d.boards.length) return show('This board is not supported', about_device(d), box('bad', p(d.problem)), p('Nothing was changed.'), home());
    const names = d.boards.map((id) => about.boards.find((b) => b.id === id));
    const radios = names.map((b) => el('label', null, el('input', { type: 'radio', name: 'board', value: b.id, checked: !!d.running && d.running.board === b.id }), el('span', null, el('strong', null, b.name))));
    const boardError = el('p', { id: 'board-error', role: 'alert' });
    for (const label of radios) label.addEventListener('change', () => { boardError.textContent = ''; });
    show('Is this your board?', about_device(d), box('', el('h2', null, 'Which board is it?'), p('The chip fits. The installer cannot see which board the chip sits on. Compare the name printed on it.'), radios, boardError),
      button('Save its software and continue', go(async () => {
        const board = main.querySelector('input[name=board]:checked')?.value;
        if (!board) {
          boardError.textContent = 'Select a board to continue.';
          return main.querySelector('input[name=board]').focus();
        }
        confirmInstall(d, board, await work('Saving what is on the board', 'plan-install', { device: d.device, board, gift: !!gift }, 'This takes two to ten minutes, depending on the USB connection. Leave the cable connected. Nothing is written to the board yet.'), gift);
      }, () => pick('install'))), home());
  }
  function confirmInstall(d, board, plan, gift) {
    const same = d.running && d.running.version === plan.to, keepOk = plan.can_keep && !gift;
    const keep = el('input', { type: 'radio', name: 'how', value: 'keep', checked: keepOk }), fresh = el('input', { type: 'radio', name: 'how', value: 'fresh', checked: !keepOk });
    const yes = el('input', { type: 'checkbox' }), ok = button('Install now', go(async () => {
      done(d, await work('Installing Life Raft Mini', 'install', { plan: plan.fresh, yes: yes.checked, keep: !gift && keep.checked }, 'Do not unplug the board until this is done.'));
    }, () => pick('install')));
    ok.disabled = true; yes.addEventListener('change', () => { ok.disabled = !yes.checked; });
    const old = d.running && d.running.address === '192.168.50.1';
    show('Ready to install', box('good', p('Your existing software is saved on this PC and was compared with the board.'), p('Copy: ', when(plan.copy.created), `, ${plan.copy.mb} MB. It may hold passwords, so keep it private. Putting such a copy back has not been tried on every kind of board.`)),
      box('warn', el('h2', null, `Life Raft Mini ${plan.to}`), same ? p('This version is already on the board.') : null, about.channel === 'development' ? p('This is a test version.') : null,
        keepOk ? el('label', null, keep, el('span', null, el('strong', null, 'Keep the owner and settings'), el('br'), 'Replaces only the program.')) : null,
        el('label', null, fresh, el('span', null, el('strong', null, 'Start fresh'), el('br'), 'Erases everything on the board. It gets a new identity and no owner.')),
        keepOk && old ? p('After this version, the Mini\'s number changes from 192.168.50.1 to 192.168.219.1. The address http://liferaft/ stays the same. Saved bookmarks with the old number stop working.') : null,
        el('label', null, yes, el('span', null, `Yes, replace the program on the board at ${d.port}.`))), ok, home());
  }
  function printed(html) {
    const f = el('iframe', { title: 'Card to print' }); f.src = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    f.addEventListener('load', () => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); }); document.body.append(f);
  }
  /* The next person has no installer, so the first Wi-Fi password goes with the device, on paper. */
  function gifted(port, r) {
    const card = go(async () => { const { html } = await work('Making the card', 'gift-card', { port }); gifted(port, r); printed(html); }, () => gifted(port, r));
    show('Ready to give away', box('good', facts([['Version', r.version], ['Name', 'Mini ' + r.label], ['Owner', 'None yet'], ['From before', r.gift ? 'Nothing. The whole board was written new and checked.' : null]])),
      r.gift ? null : box('warn', p('This Mini has no owner. If you used this board before, choose "Set up a device for somebody else" on the first page. Only that erases everything on it.')),
      box('', el('h2', null, 'Before you give it away'), el('ol', null, el('li', null, 'Print the card for the first start and put it in the box. It shows the first Wi-Fi password, so give it only to that person.'), el('li', null, 'Take out your memory card. The installer does not erase memory cards.'), el('li', null, 'Do not set it up yourself. The next person chooses the passphrase.')),
        p('The copy of the old software stays on this PC and is not on the device.')),
      button('Print the card for the first start', card), home());
  }
  function done(d, r) {
    if (r.gift) return gifted(d.port, r);
    show(r.owner ? 'Your device is ready.' : 'Your device is ready for its owner.', box('good', facts([['Version', r.version], ['Name', r.label ? 'Mini ' + r.label : null], ['Wi-Fi', { guest: 'Guest Wi-Fi is on', owner: 'Owner Wi-Fi is on' }[r.network] || 'Not on yet'], ['Owner', r.owner ? 'Kept' : 'None yet']])),
      r.owner ? null : p('Next, connect your phone and choose your own passphrase. Until then, the Mini does not open its guest Wi-Fi.'),
      r.owner ? button('Print cards', () => cardsPage(d.port)) : button('Show the first Wi-Fi password', () => wifi(d.port)), home());
  }

  /* ---- Owner Wi-Fi, first setup ---- */
  const wifi = go(async (port) => {
    const w = await work('Opening the owner Wi-Fi', 'owner-wifi', { port }, 'If the guest Wi-Fi is on, guests lose their connection for now.');
    const url = `http://${w.address}/`;
    show(w.owner ? 'Owner Wi-Fi' : 'Connect your phone', box('warn', p('This page is private. Whoever sees it can get into the owner Wi-Fi.')),
      box('', el('ol', null, el('li', null, 'Scan the first code with your phone, or join this Wi-Fi by hand.'), el('li', null, 'If the phone says that there is no internet, stay connected.'), el('li', null, w.owner ? 'Scan the second code and sign in with your passphrase.' : 'Scan the second code and choose your own passphrase. Write down the recovery code that the Mini shows you.')),
        el('div', { className: 'codes' }, el('figure', null, el('img', { src: w.wifi_code, alt: 'Code to join the owner Wi-Fi' }), 'Wi-Fi'), el('figure', null, el('img', { src: w.page_code, alt: 'Code to open ' + url }), 'Page')),
        facts([['Wi-Fi name', el('code', null, w.ssid)], ['Wi-Fi password', el('code', null, w.password)], ['Address', el('code', null, url)]])),
      w.replaced === true ? box('good', p('The first password has been replaced. The Wi-Fi password above is new.')) : w.replaced === false ? box('bad', p('The first password is still in use. Finish the setup on your phone.')) : null,
      button('I finished the setup on my phone', () => check(port)), button('Print cards', () => cardsPage(port), true), home());
  }, () => start());
  const check = go(async (port) => {
    const h = await work('Checking the setup', 'hello', { port });
    if (h.answers && h.owner) show('Your Mini has its owner', box('good', p('The setup is closed. The first password no longer opens it.'), p('Now join the guest Wi-Fi with another phone and open http://liferaft/.')), button('Print cards', () => cardsPage(port)), home());
    else show('The setup is not finished yet', box('warn', p(h.answers ? 'The Mini still has no owner. Finish the steps on your phone, then check again.' : 'The Mini does not answer. Unplug it, plug it in again and check once more.')), button('Check again', () => check(port)), button('Show the Wi-Fi password', () => wifi(port), true), home());
  }, () => start());

  /* ---- Manage, health ---- */
  const seen = (h) => box(h.answers ? 'good' : 'bad', h.answers ? facts([['Answers', 'Yes'], ['Name', 'Mini ' + h.label], ['Version', h.version + (h.newest && h.newest !== h.version ? ` (this installer has ${h.newest})` : '')], ['Owner', h.owner ? 'Set up' : 'None yet'], ['Wi-Fi', { guest: 'Guest Wi-Fi is on', owner: 'Owner Wi-Fi is on', off: 'Off' }[h.network] || h.network], ['Address', `http://${h.address}/`]]) : p(h.fault ? 'The board reports a fault while starting. Install the program again. Your settings can stay.' : 'No Life Raft Mini answers. Unplug the board, plug it in again, wait 10 seconds and try once more.'));
  async function manage(d) {
    const h = await work('Asking your Mini', 'hello', { port: d.port });
    show('Your Mini', seen(h), h.answers ? [button(h.owner ? 'Open the owner Wi-Fi' : 'Set it up with my phone', () => wifi(d.port)), h.owner ? null : button('It is for somebody else', () => gifted(d.port, h), true), button('Print cards', () => cardsPage(d.port), true)] : null, button('Install the program', () => pick('install'), true),
      h.answers ? box('', el('h2', null, 'On the Mini\'s own page'), p('Name and password of the guest Wi-Fi, notices, power, a backup of the settings, the self-test and updates are on the owner page. Open the owner Wi-Fi, then sign in there.')) : null, home());
  }
  async function health(d) {
    const h = await work('Checking your device', 'hello', { port: d.port });
    show('Device health', seen(h), h.answers ? p('Memory, storage and the self-test are on the Mini\'s own page, after you sign in.') : null, h.answers ? button('Open the owner Wi-Fi', () => wifi(d.port), true) : button('Install the program', () => pick('install'), true), home());
  }

  /* ---- Backups ---- */
  async function backup(d) {
    if (!d.flash_mb) return show('A backup is not possible', about_device(d), box('bad', p('The size of the flash memory could not be read, so a copy might miss a part.')), home());
    const r = await work('Backing up your device', 'save', { device: d.device }, 'This takes two to ten minutes, depending on the USB connection. Leave the cable connected.');
    const { folder } = await ask('backups');
    show('Your backup is saved', box('good', p(`${r.mb} MB, compared with the board byte by byte.`), p('It is in: ', folder), p('It may hold Wi-Fi passwords. Do not send it to anybody or put it in the cloud.')), p('This proves that the copy is right. It does not prove that a board starts after the copy is put back.'), home());
  }
  async function restore(d) {
    const { backups } = await ask('backups');
    const fit = backups.filter((b) => b.mb === d.flash_mb);
    if (!fit.length) return show(backups.length ? 'No matching backup' : 'No backup found', box('warn', p(backups.length ? 'None of the listed backups matches the detected flash memory size.' : 'The installer could not find any backups on this PC.')), home());
    const radios = fit.map((b) => el('label', null, el('input', { type: 'radio', name: 'copy', value: b.name }), el('span', null, el('strong', null, when(b.created)), el('br'), `${b.was || 'Program not recognized'}, ${b.mb} MB${b.known ? '' : '. Made by an earlier installer, so check yourself that it is from this board.'}`)));
    show('Which backup?', about_device(d), box('', radios), p('Before anything is replaced, the installer saves what is on the board now.'), button('Continue', go(async () => {
      const name = main.querySelector('input[name=copy]:checked')?.value; if (!name) return main.querySelector('input[name=copy]').focus();
      const plan = await work('Saving what is on the board now', 'plan-restore', { device: d.device, name }, 'This takes two to ten minutes, depending on the USB connection. Leave the cable connected. Nothing is written to the board yet.'), b = fit.find((x) => x.name === name);
      sure('Put the backup back?', [p(`The board at ${d.port} becomes what it was on ${when(b.created)}: ${b.was || 'program not recognized'}.`), p(`What it runs now (${label(d)}) is replaced. A copy of it was saved just now.`)], 'Yes, replace everything on this board.', 'Restore now', async () => {
        const r = await work('Restoring your device', 'restore', { plan: plan.plan, yes: true }, 'Do not unplug the board until this is done.');
        show('The backup is back on the board', box('good', p('Every byte was checked.'), p(r.running ? `Life Raft Mini ${r.running} started.` : 'The board does not answer as a Life Raft Mini. That is normal if the backup holds another program. Check yourself that it works.')), home());
      }, () => pick('restore'));
    }, () => pick('restore'))), home());
  }
  function sure(title, text, yesText, doText, then, again) {
    const yes = el('input', { type: 'checkbox' }), ok = button(doText, go(then, again));
    ok.disabled = true; yes.addEventListener('change', () => { ok.disabled = !yes.checked; });
    show(title, box('warn', text, el('label', null, yes, el('span', null, yesText))), ok, home());
  }

  /* ---- Lost access ---- */
  async function recover(d) {
    show('Recover access', about_device(d),
      box('', el('h2', null, 'I need the owner Wi-Fi password'), p('The Mini shows it over the cable. Nothing is erased.'), button('Show the owner Wi-Fi', () => wifi(d.port))),
      box('', el('h2', null, 'I forgot my passphrase, but I have the recovery code'), p('Open the owner Wi-Fi, go to the sign-in page and choose "Use recovery code". Nothing is erased.')),
      d.running ? box('warn', el('h2', null, 'I lost both'), p('Nobody can read your passphrase, not even this installer. It can erase the owner and the settings, so that you set the Mini up again. The program, the guides and a memory card stay.'), button('Save a copy and continue', go(async () => {
        const plan = await work('Saving what is on the board', 'plan-forget', { device: d.device });
        sure('Erase the owner and the settings?', [p('Erased: passphrase, guest Wi-Fi name and password, notices, approvals and the log.'), p('A copy was saved just now. It needs the old passphrase, so it does not help with a lost one.')], `Yes, erase the settings of the Mini at ${d.port}.`, 'Erase settings', async () => {
          const r = await work('Erasing the settings', 'forget', { plan: plan.plan, yes: true }, 'Do not unplug the board until this is done.');
          show('Ready for a new owner', box('good', p(`Life Raft Mini ${r.version} started without an owner.`)), button('Show the first Wi-Fi password', () => wifi(d.port)), home());
        }, () => pick('recover'));
      }, () => pick('recover')))) : null,
      box('', el('h2', null, 'The Mini does not start'), button('Install the program again', () => pick('install'), true)), home());
  }

  /* ---- Cards ---- */
  function cardsPage(port) {
    const name = el('input', { type: 'text', maxLength: 22, value: 'Life Raft Mini', 'aria-label': 'Name on the label' });
    const code = el('input', { type: 'checkbox', id: 'label-code' });
    const print = (kind) => go(async () => {
      const { html } = await ask('card', { kind, name: name.value, code: code.checked });
      printed(html);
    }, () => cardsPage(port))();
    show('Print cards', box('', el('h2', null, 'Label for the device'), p('A name, and if you like a code that opens the guest page on its Wi-Fi. It never shows a password.'), name, el('label', { className: 'check' }, code, 'Add the code for the guest page'), button('Print the label', () => print('label'))),
      box('', el('h2', null, 'Getting back in'), p('What to do after a forgotten passphrase or Wi-Fi password, in English and Spanish. It holds no password or code, so it can stay with the device.'), button('Print the recovery card', () => print('recovery'))),
      box('', el('h2', null, 'Welcome card for guests'), p('The Mini prints this one itself, because only its owner knows the guest password. Open the owner page, then "Guest card".'), button('Open the owner Wi-Fi', () => wifi(port), true)),
      box('warn', el('h2', null, 'Private card for you'), p('With empty lines for the owner Wi-Fi and the place of your recovery code. Fill it in by hand and keep it away from the device.'), button('Print the private card', () => print('owner'))), home());
  }

  /* ---- What this version can't do yet, said plainly ---- */
  const cardPage = () => window.liferaftCard();
  function giftPage() {
    show('A device for somebody else', box('', p('A fresh installation erases everything of yours from the board and gives it a new identity. The next person chooses the passphrase. After that, nobody else can get in, not even you.'), p('It does not connect to you, to your other devices or to the internet.')),
      box('warn', el('h2', null, 'A Raspberry Pi'), p('Never pass on your own memory card or a copy of it. A clean card for somebody else cannot be made here yet.')),
      about.channel === 'development' ? box('warn', p('This installer holds a test version, signed with a test key. Use it to try the steps, but do not give the device away yet.')) : null,
      button('Continue with a Mini', () => pick('gift')), home());
  }
  const piPage = (what) => window.liferaftPi(what);
  Object.assign(window, { liferaftUi: { el, p, box, button, facts, show, ask, work, go, sure, home, when, start: () => start(), about: () => about } });
  start();
})();
