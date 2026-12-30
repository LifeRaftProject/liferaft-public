'use strict';

const { searchBooks } = require('./book-catalog');
const { MAX_BYTES } = require('./gutenberg-csv');

const usage = 'node liferaft-depot/preview-books.js [--gutendex] [--search words] [--topic religion|children|education|fiction] ' +
  '[--genre heading] [--tradition term]... [--translation words] [--language code] [--format epub|pdf|txt] [--page N] < catalog';

async function main(args) {
  if (args.length === 1 && args[0] === '--help') return console.log(usage);
  const filters = Object.create(null);
  const json = args[0] === '--gutendex';
  if (json) args.shift();
  let page;
  while (args.length) {
    const flag = args.shift();
    const value = args.shift();
    if (!/^--(search|topic|genre|language|format|translation|tradition|page)$/.test(flag) ||
        !value || value.startsWith('--')) throw Error();
    if (flag === '--page') {
      if (page || !/^[1-9][0-9]{0,3}$/.test(value)) throw Error();
      page = Number(value);
    } else if (flag === '--tradition') {
      (filters.tradition ??= []).push(value);
    } else {
      if (Object.hasOwn(filters, flag.slice(2))) throw Error();
      filters[flag.slice(2)] = value;
    }
  }
  if (!json && filters.format) {
    console.error('The weekly CSV does not list formats. Remove --format or use --gutendex with local JSON.');
    process.exitCode = 1;
    return;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > (json ? 4 * 1024 * 1024 : MAX_BYTES)) throw Error();
    chunks.push(chunk);
  }
  const result = searchBooks(Buffer.concat(chunks), filters, json ? 'gutendex' : 'gutenberg-csv');
  const { scanned, excluded, invalid, books } = result;
  const start = ((page || 1) - 1) * 25;
  console.log('Local preview · ' + books.length + ' matches in ' + scanned + ' supplied records.');
  console.log((json ? 'Gutendex · Texts declared US public domain.' : 'Gutenberg CSV · Rights and formats unknown.') +
    ' Excluded ' + excluded + ' other records. Skipped ' + invalid + ' invalid records.');
  console.log('Check each edition’s rights, local law and DRM status. Size and checksum unknown. Nothing downloaded or shared.');
  if (!books.length) return console.log('No matching books. Try fewer filters or supply more catalog records.');
  if (start >= books.length) return console.log('No results on this page. Try --page 1.');
  for (const book of books.slice(start, start + 25)) {
    console.log('\n#' + book.id + ' · ' + book.title);
    console.log((book.authors.join(' / ') || 'Author unknown') + ' · ' +
      (book.languages.join(', ') || 'Language unknown') + ' · ' +
      (book.formats ? book.formats.join(', ').toUpperCase() || 'No supported format listed' : 'Format unknown'));
    if (book.display_adjusted) console.log('Display adjusted. Confirm wording on the edition page.');
    if (book.issued) console.log('Issued · ' + book.issued);
    if (book.translators.length) console.log('Translators · ' + book.translators.join(' / '));
    console.log('Headings · ' + ([...book.subjects, ...book.shelves].join(' | ') || 'Unknown'));
    console.log('Review this edition · ' + book.landing_page);
  }
  if (books.length > start + 25) console.log('\nNext results · use --page ' + (start / 25 + 2));
}

main(process.argv.slice(2)).catch(() => {
  console.error(usage + '\nCheck filters, catalog format and size. Use local Gutenberg CSV or --gutendex with JSON.');
  process.exitCode = 1;
});
