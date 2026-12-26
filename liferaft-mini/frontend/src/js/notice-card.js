/* A notice as guests see it. The owner's page shows the same card as a preview. */

/* Urgent first, then what the owner pinned, then important, then the rest; the newest first within each. */
function orderNotices(list) {
  function rank(notice) { return notice.level === 'urgent' ? 0 : notice.pinned ? 1 : notice.level === 'important' ? 2 : 3; }
  return list.slice().sort(function (a, b) { return rank(a) - rank(b) || (b.starts || b.posted || 0) - (a.starts || a.posted || 0); });
}

function noticeCard(notice, short) {
  var meta = [];
  var from = notice.starts || notice.posted;
  if (notice.source) { meta.push(t('notice.from', { name: pick(notice.source) })); }
  if (from) { meta.push(t('notice.posted', { time: formatTime(from) })); }
  if (notice.expires && !short) { meta.push(t('notice.until', { time: formatTime(notice.expires) })); }
  var kind = t('notice.' + notice.level) + (notice.category ? ' · ' + t('board.category.' + notice.category) : '');
  return el('article', { 'class': 'notice ' + notice.level + (short ? ' short' : ''), 'data-notice': notice.id }, [
    el('p', { 'class': 'notice-kind', text: kind }),
    el(short ? 'h2' : 'h3', { text: pick(notice.title), lang: pickLanguage(notice.title) }),
    el('p', { 'class': 'notice-text', text: pick(notice.message), lang: pickLanguage(notice.message) }),
    meta.length ? el('p', { 'class': 'hint', text: meta.join(' · ') }) : null,
    short ? el('a', { href: '#view=notices', text: t('notice.read') }) : null
  ]);
}
