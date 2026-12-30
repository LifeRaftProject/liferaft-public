'use strict';
window.liferaftCard = () => {
  const { el, p, box, show, home } = window.liferaftUi;
  show('Memory card for a Mini',
    box('warn', el('h2', null, 'Memory card writing is paused.'),
      p('The installer cannot verify that the selected card stays the same. No documents are staged on this PC or written to a card.')),
    p('The Mini’s built-in guides work without a memory card.'), home());
};
