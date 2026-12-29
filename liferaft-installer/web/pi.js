'use strict';
/* The pages for a Life Raft on a Raspberry Pi. */
window.liferaftPi = (what) => {
  const { el, p, box, button, facts, show, ask, work, go, sure, home, when } = window.liferaftUi, again = () => window.liferaftPi(what);
  const titles = { install: 'Install Life Raft on a Raspberry Pi', update: 'Update your Life Raft', backup: 'Back up your Life Raft', restore: 'Restore your Life Raft', recover: 'Recover your dashboard password', health: 'Check your Life Raft' };
  const password = (name) => el('input', { type: 'password', autocomplete: 'off', 'aria-label': name, maxLength: 256 });
  const condition = (h) => box(h.condition.some((c) => c.level === 'bad') ? 'bad' : h.condition.some((c) => c.level === 'look') ? 'warn' : 'good', facts([['Version', h.version], ...h.condition.map((c) => [c.what, c.text])]));
  const leave = () => button('Sign out and go back to the start', go(async () => { await ask('pi-forget'); window.liferaftUi.start(); }), true);

  if (what === 'install') return show(titles.install, box('warn', p('This version cannot make a card for a Raspberry Pi yet. A card holds the whole system and is made on the owner\'s PC with the Raspberry Pi project.')), p('If your Life Raft already runs, you can update it here.'), button('Update an existing Raspberry Pi Life Raft', () => window.liferaftPi('update')), home());
  if (what === 'recover') return show(titles.recover,
    box('', el('h2', null, 'With a recovery code on paper (from version 2.0.0-beta.5)'), p('Connect to the private Wi-Fi of your Life Raft and open http://liferaft/. Type one code in place of the password. Then choose a new password. Each code works once.')),
    box('', el('h2', null, 'With the PC that made the memory card (from version 2.0.0-beta.5)'), p('On that PC, open the Life Raft folder and start "Forgot the password.cmd". It shows a one-time password and puts a small file on a USB drive that is named MEDIA. Plug that drive into your Life Raft. The one-time password works once, within a day. Then choose a new password.')),
    box('', el('h2', null, 'With a monitor and a keyboard (only up to version 2.0.0-beta.4)'), p('Connect both to the Raspberry Pi. Press R, then Y. The screen shows a one-time code. Type it in place of the password, then choose a new password.')),
    box('', el('h2', null, 'With none of these'), p('This installer cannot open your Life Raft. Nobody can read your password. If you have a backup and remember its password, set up a new card and restore the backup there.')), home());

  const start = go(async () => {
    show(titles[what], box('', el('h2', null, 'Connect this PC first'), el('ol', null, el('li', null, 'Switch on your Life Raft and wait two minutes.'), el('li', null, 'On this PC, join its private Wi-Fi. The name and password are on your private card.'), el('li', null, 'Stay in that Wi-Fi until this is done. It has no internet, and that is fine.'))),
      button('Continue', go(async () => signIn(await work('Finding your Life Raft', 'pi-find', {})), again)), home());
  }, again);
  function signIn(f) {
    const word = password('Dashboard password'), next = go(async () => { if (!word.value) return word.focus(); const h = await work('Signing in', 'pi-signin', { password: word.value }); await steps[what](h); }, again);
    word.addEventListener('keydown', (e) => { if (e.key === 'Enter') next(); });
    show('Your Life Raft was found', f.other ? box('bad', p('This is not the Life Raft that this PC knew before, or it was set up again. If you did not expect that, stop here.')) : f.first ? box('warn', p('This PC sees this Life Raft for the first time. It remembers it from now on.')) : null,
      box('', el('h2', null, 'Dashboard password'), word, p('It goes from this PC to your Life Raft, encrypted. The installer forgets it when you are done.')), button('Sign in', next), home());
    word.focus();
  }
  const steps = {
    health: (h) => show('Your Life Raft', condition(h), h.trial ? box('warn', p('A new version is on trial. Look again in two minutes.')) : null, h.waiting ? box('warn', p(`Version ${h.waiting} starts with the next restart.`)) : null, h.failed ? box('bad', p(`Version ${h.failed} did not pass its own check, so your Life Raft went back to the one before.`)) : null, h.asleep ? box('bad', p(`After several interrupted starts, your Life Raft left out version ${h.asleep} and started with the version of its card. Restart it on the Hub page of the dashboard to try ${h.asleep} again.`)) : null, leave()),
    backup: async () => { const r = await work('Backing up your Life Raft', 'pi-backup', {}); show('Your backup is saved', box('good', p(`Version ${r.version}, ${r.kb} KB. The file was opened again to be sure.`), p(r.vault ? 'It includes your vault.' : 'There was no vault on your Life Raft, so there is none in the backup.'), p('Write down which dashboard password you use today. Only that password opens this backup.')), p('Guides and media are not in it. They are on the memory card.'), leave()); },
    update: (h) => {
      if (!h.takes) return show('This Life Raft cannot take updates', box('bad', p('It was not started from a Life Raft card.')), leave());
      const file = el('input', { type: 'file', accept: '.liferaft', 'aria-label': 'Update file' }), err = el('p', { id: 'file-error', role: 'alert' });
      file.addEventListener('change', () => { file.removeAttribute('aria-describedby'); file.removeAttribute('aria-invalid'); err.textContent = ''; });
      show('Choose the update', box('', p(`Your Life Raft runs ${h.version}.`), p('Choose the update file. Its name ends in .liferaft.'), file, err), button('Continue', go(async () => {
        if (!file.files[0]) { err.textContent = 'Choose a .liferaft update file.'; file.setAttribute('aria-describedby', 'file-error'); file.setAttribute('aria-invalid', 'true'); return file.focus(); }
        const chosen = file.files[0]; show('Reading the file', p('One moment...')); await ask('pi-file', chosen);
        const u = await work('Preparing the update', 'pi-plan-update', {});
        sure(`Update to ${u.version}?`, [p(`Your Life Raft runs ${u.from}. The settings were saved on this PC just now.`), u.news.length ? el('ul', null, u.news.map((n) => el('li', null, n))) : null, p('It restarts, so guests lose their connection for some minutes. Then it tests the new version for two minutes. If the test fails, it goes back by itself.'), p('Windows may go to another Wi-Fi in the meantime. If so, join the private Wi-Fi again.')], 'Yes, update my Life Raft now.', 'Update now', async () => {
          const r = await work('Updating your Life Raft', 'pi-update', { plan: u.plan, yes: true }, 'Do not switch off your Life Raft or this PC.');
          show('Your Life Raft is up to date', condition(r), p(`Updated from ${r.from}. It passed its own test.`), leave());
        }, again);
      }, again)), leave());
    },
    restore: async () => {
      const { backups } = await ask('pi-backups'); if (!backups.length) return show('No backup found', box('warn', p('There is no Life Raft backup from this installer on this PC. A file that you saved on the dashboard can be restored there, on the Hub page.')), leave());
      const word = password('Password of that day');
      const err = el('p', { role: 'alert' }), choices = box('', backups.map((b) => el('label', null, el('input', { type: 'radio', name: 'copy', value: b.name }), el('span', null, el('strong', null, when(b.created)), el('br'), `Version ${b.version}${b.vault ? ', with vault' : ', without vault'}`))), err);
      choices.addEventListener('change', () => { err.textContent = ''; });
      show('Which backup?', choices, box('', el('h2', null, 'The dashboard password from the day of the backup'), word), button('Continue', go(async () => {
        const name = document.querySelector('input[name=copy]:checked')?.value; if (!name) { err.textContent = 'Choose a backup before continuing.'; return document.querySelector('input[name=copy]').focus(); } if (!word.value) return word.focus();
        const r = await work('Preparing the restore', 'pi-plan-restore', { name, password: word.value });
        sure('Put the backup back?', [p(`Passwords, Wi-Fi, choices, notices and vault become what they were on ${when(r.chosen.created)}.`), p('What is there now was saved on this PC just now.'), p('If the Wi-Fi password was different then, this PC has to join with the old one after the restart.')], 'Yes, replace the settings of my Life Raft.', 'Restore now', async () => { const h = await work('Restoring your Life Raft', 'pi-restore', { plan: r.plan, yes: true }, 'Do not switch off your Life Raft or this PC.'); show('Your settings are back', condition(h), leave()); }, again);
      }, again)), leave());
    }
  };
  return start();
};
