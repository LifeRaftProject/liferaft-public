# Choosing local catalog entries

The registry prepares review cards for a future owner wizard. Select sources
explicitly. No selection returns no cards. Review the exact edition, rights
and reader requirements before making a separate acquisition decision.

| Source | Listing formats | Check before use |
| --- | --- | --- |
| Kiwix | ZIM | Confirm the dated edition, checksum and a compatible ZIM reader. |
| Kolibri | Channel | Review lessons in Kolibri. The size covers the whole channel. |
| Protomaps | PMTiles | Check tile type, zoom range, style, fonts and viewer support. |
| Geofabrik | OSM PBF | Convert raw OpenStreetMap data into a supported map archive first. |
| Project Gutenberg | TXT, EPUB | Check local jurisdiction and the specific translation and illustrations. |
| Wikisource | EPUB, PDF | Check revision, contributors, source work and export rights. |
| OpenStax | PDF | Check edition terms, attribution and third-party inclusions. |
| PhET | HTML | Review simulation rights and separate runtime safety. Never run catalog content. |

Formats describe accepted metadata only. Availability, installation, file
validity and permission to redistribute remain unknown. Native notes belong
in tools. Flatnotes is an optional separate service outside this registry.

## Local contract

Use plain parsed JSON with no executable properties. Limit input size before
parsing. The host supplies the approved source identity and renders labels
as plain text. Do not pass addresses, personal queries, raw feeds or secrets.

```js
const { browse } = require('./provider-registry');
const cards = browse([{
  provider: 'protomaps', title: 'Example region', subject: 'Maps',
  edition: 'example-region', version: '2026-04', region: 'Example',
  languages: ['es'], format: 'pmtiles'
}], { providers: ['protomaps'], language: 'es', region: 'Example' });
```

Each page accepts up to 1,000 rows. Order is stable. Language tags match
case-insensitively without guessing aliases. Region and subject match exactly.
Omit missing tags. Unknown languages never satisfy a language filter.

Use title and subject on every row. Supply languages, coarse region and a
declared license only if known. Supply format for multi-format sources.
For Kiwix use one existing discovery acquisition link in links and an optional
filename-bound checksum. Size may be omitted without a checksum. The date is
the filename month. The edition includes its ZIM directory to avoid collisions.
For Kolibri use public, id, version and published_size from the public listing.
Other projections require edition and optionally version, bytes and sha256.

The output schema is `liferaft.provider-card/1`. Unknown scalar values are null.
A declared digest is unverified. A channel total appears only in channelBytes.
All cards require rights review and prohibit update and publication. Never
pass a card to transfer, the subscription planner or the signed catalog as
authorization. Validate the original source, signed package and owner decision
independently. No feed, reader, service or wizard is activated by this module.

Run `node --test liferaft-depot/provider-registry.test.js` from the project root.
