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
    show('Memory card for a Mini', about,
      el('div', { className: 'box ', role: 'radiogroup', 'aria-labelledby': 'card-heading' }, el('h2', { id: 'card-heading' }, 'Which card?'), good.map((d) => el('label', null, el('input', { type: 'radio', name: 'drive', value: d.id }), el('span', null, el('strong', null, name(d)), el('br'), `${d.free_mb} MB free`)))),
      drives.filter((d) => d.problem).map((d) => box('warn', p(name(d) + ': ' + d.problem))),
      box('', el('h2', null, 'Name of the collection'), title), box('', el('h2', null, 'Documents'), files, p('PDF, pictures, text, books, tables, tracks, sound and film. Names of files become titles.')),
      box('', el('label', null, yes, el('span', null, 'I looked through these documents today, and guests may see them.'))),
      p('Nothing on the card is erased or replaced.'),
      button('Write to the card', go(async () => {
        const drive = document.querySelector('input[name=drive]:checked'); if (!drive) return document.querySelector('input[name=drive]').focus(); if (!title.value.trim()) return title.focus(); if (!files.files.length) return files.focus(); if (!yes.checked) return yes.focus();
        const chosen = [...files.files], called = title.value; let n = 0; const { collection } = await ask('card-drives');
        for (const f of chosen) {
          show('Reading your documents', p(`${++n} of ${chosen.length}: ${f.name}`));
          try { await ask('card-file', f, collection); }
          catch (e) {
            if (e.title === 'The installer is no longer running.') throw { title: 'The document upload was interrupted.', help: 'Return to memory-card setup and choose the documents again.' };
            throw e;
          }
        }
        const r = await work('Writing to the card', 'card-write', { drive: drive.value, title: called, yes: true, collection }, 'Do not take the card out until this is done.');
        show('The card is ready', box('good', p(`"${r.title}" with ${r.count} ${r.count === 1 ? 'document' : 'documents'}. Everything was read back and compared.`)),
          r.cleanup_pending ? box('warn', p('The card is ready, but some temporary documents on this PC could not be removed. Choose Add another collection to retry cleanup.')) : null,
          box('', el('h2', null, 'Next'), el('ol', null, el('li', null, 'Eject the card in Windows and put it into the Mini.'), el('li', null, 'Open the owner page, then "Content".'), el('li', null, `Publish "${r.title}". Before that, guests can't see it.`))), button('Add another collection', again, true), home());
      }, again)), home());
  }, again);
  look();
};
