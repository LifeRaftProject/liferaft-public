'use strict';
/* The page for a Mini's memory card. */
window.liferaftCard = () => {
  const { el, p, box, button, show, ask, work, go, home } = window.liferaftUi, again = () => window.liferaftCard();
  const look = go(async () => {
    show('Looking for memory cards', p('One moment...'));
    const { drives } = await ask('card-drives'), good = drives.filter((d) => !d.problem), name = (d) => `${d.id} ${d.name || 'Memory card'}, ${d.gb} GB`;
    const about = box('', p('The guides are inside the Mini and need no card. A card adds your own documents, for example a map of your town as a PDF.'), p('Only a Mini with a card slot can read it, such as the XIAO ESP32-S3 Sense. The original ESP32 has none.'));
    if (!good.length) return show('Memory card for a Mini', about, drives.length ? drives.map((d) => box('warn', el('h2', null, name(d)), p(d.problem))) : box('warn', p('No memory card was found. Put one in, then look again.')), button('Look again', again), home());
    const title = el('input', { type: 'text', maxLength: 80, value: 'Our documents', 'aria-label': 'Name of the collection' }), files = el('input', { type: 'file', multiple: true, accept: '.pdf,.txt,.png,.jpg,.jpeg,.webp,.epub,.csv,.gpx,.mp3,.mp4', 'aria-label': 'Documents' }), yes = el('input', { type: 'checkbox' });
    const warning = el('p', { id: 'card-warning', role: 'alert' });
    const driveInputs = good.map((d) => el('input', { type: 'radio', name: 'drive', value: d.id }));
    for (const input of driveInputs) input.addEventListener('change', () => {
      if (driveInputs[0].hasAttribute('aria-invalid')) clearWarning();
    });
    function clearWarning() {
      warning.textContent = '';
      for (const field of [driveInputs[0], title, files, yes]) {
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-describedby');
      }
    }
    title.addEventListener('input', clearWarning);
    const estimate = el('p', { role: 'status' });
    files.addEventListener('change', () => {
      clearWarning();
      yes.checked = false;
      const bytes = [...files.files].reduce((sum, file) => sum + file.size, 0);
      estimate.textContent = files.files.length
        ? `Allow ${Math.ceil(bytes / 1048576) + 4} MiB on the card, including 4 MiB of extra space.`
        : '';
    });
    yes.addEventListener('input', clearWarning);
    function warn(field, message) {
      warning.textContent = message;
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', warning.id);
      field.focus();
    }
    show('Memory card for a Mini', about,
      el('div', { className: 'box ', role: 'radiogroup', 'aria-labelledby': 'card-heading' }, el('h2', { id: 'card-heading' }, 'Which card?'), good.map((d, i) => el('label', null, driveInputs[i], el('span', null, el('strong', null, name(d)), el('br'), `${d.free_mb} MiB free`)))),
      drives.filter((d) => d.problem).map((d) => box('warn', p(name(d) + ': ' + d.problem))),
      box('', el('h2', null, 'Name of the collection'), title), box('', el('h2', null, 'Documents'), files, estimate, p('Documents: PDF, TXT, PNG, JPG, JPEG, WebP. Download only: EPUB, CSV, GPX, MP3, MP4. GPX does not add an interactive map. File names become titles.'),
        p('Choose up to 60 local files you may copy and share with guests. Each must be under 2 GiB. Allow at least 4 MiB of extra space on the card beyond their total size. This picker cannot import a Depot plan or download files.')),
      box('', el('label', null, yes, el('span', null, 'I looked through these documents today, and guests may see them.'))),
      p('Nothing on the card is erased or replaced.'),
      warning, button('Write to the card', go(async () => {
        clearWarning();
        const drive = document.querySelector('input[name=drive]:checked'); if (!drive) return warn(driveInputs[0], 'Choose a memory card.'); if (!title.value.trim()) return warn(title, 'Enter a name for the collection.'); if (!files.files.length) return warn(files, 'Choose at least one document.'); if (!yes.checked) return warn(yes, 'Confirm that you reviewed the documents and guests may see them.');
        if (files.files.length > 60) return warn(files, 'Choose at most 60 documents.');
        if ([...files.files].some(f => f.size >= 2 * 1024 ** 3)) return warn(files, 'Each document must be under 2 GiB.');
        const chosen = [...files.files], called = title.value;
        const allowed = files.accept.split(',');
        for (const file of chosen) {
          const name = file.name.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim();
          if (!allowed.includes(/\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase())) return warn(files, `"${name.slice(0, 60)}" cannot go on the card. Choose a listed file type.`);
          if (!file.size) return warn(files, `"${name.slice(0, 60)}" is empty. Choose a file with content.`);
        }
        let n = 0; const { collection } = await ask('card-drives');
        for (const f of chosen) {
          show('Reading your documents', p(`${++n} of ${chosen.length}: ${f.name}`));
          try { await ask('card-file', f, collection); }
          catch (e) {
            if (e.title === 'The installer is no longer running.') throw { title: 'The document upload was interrupted.', help: 'Return to memory-card setup and choose the documents again.' };
            throw e;
          }
        }
        const r = await work('Writing to the card', 'card-write', { drive: drive.value, title: called, yes: true, collection }, 'Do not take the card out until this is done.');
        show('The card is ready', box('good', p(`"${r.title}" with ${r.count} ${r.count === 1 ? 'document' : 'documents'}. The installer read back and compared the documents and their index.`)),
          r.cleanup_pending ? box('warn', p('The card is ready, but some temporary documents on this PC could not be removed. Choose Add another collection to retry cleanup.')) : null,
          box('', el('h2', null, 'Next'), el('ol', null, el('li', null, 'Eject the card in Windows and put it into the Mini.'), el('li', null, 'Open the owner page, then "Content".'), el('li', null, `Publish "${r.title}". Before that, guests can't see it.`))), button('Add another collection', again, true), home());
      }, again)), home());
  }, again);
  look();
};
