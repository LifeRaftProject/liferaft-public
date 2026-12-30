# Review resources locally

Run this from the repository root using Node. The example uses fictional
metadata. It makes no network requests and saves nothing.

```sh
node liferaft-depot/prepare-resources.js <<'JSON'
{
  "selection": {"providers":["protomaps","kolibri"],"language":"es","region":"example"},
  "availableBytes": 5000,
  "rows": [
    {"provider":"protomaps","title":"Area map","subject":"Maps","languages":["es"],
     "region":"example","edition":"example","version":"2026-04","bytes":6500},
    {"provider":"kolibri","title":"Science","subject":"Learning","languages":["es"],
     "region":"example","id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","public":true,
     "version":6,"published_size":700}
  ]
}
JSON
```

Use a UTF-8 JSON object up to 256 KiB. Choose providers explicitly. See
[the provider registry](PROVIDERS.md) for exact names, formats, fields and
optional language, subject and coarse region filters. Use at most 1,000 rows.
An empty provider list shows no content. Kolibri sizes describe whole channels.
A map still needs a compatible viewer and style. Check rights for every item.

Software is a separate opt-in list. Set appSources to an array containing
`fdroid`, `github` or both. Supply up to 100 releases. Each release has a
provider and either a version object for F-Droid or repositoryId, releaseId
and asset for GitHub. Use only the fields accepted by release-metadata.js.
Content filters do not filter software. No installation or download is offered.

## Private owner process

Catalog input cannot establish local state. The command reports unknown and
can only flag a payload larger than supplied space. Never send receipts,
credentials or storage snapshots through stdin.

For a trusted owner host use `ownerPreparation(target)` from prepare-resources.js.
Its planner starts off and follows [the subscription contract](SUBSCRIPTIONS.md).
Pass authenticated evidence to that planner separately. Call `inspect(row, context)`
for structured output or `describe(row, context)` for text. Both are read-only.
Supply now in UTC milliseconds, availableBytes excluding existing reservations
and, for Protomaps, the independently trusted exact PMTiles source URL.
Use the planner provider `pmtiles` for Protomaps and the Kiwix edition stem
without directory or month. Language aliases are never inferred.

| Status | Meaning for this exact listing |
| --- | --- |
| unknown | No matching evidence, metadata only, or a blocked replacement |
| not prepared | First private stage planned, no completed copy |
| private verified | Current planner receipt matches the edition, size, source and digest |
| update available | A newer candidate passed planning and its attempt has time remaining |
| last working | Prior completed receipt retained while freshness or replacement is unresolved |

Last working describes the private index and readback receipt. It cannot prove
that a reader still works or that guests have access. The host must verify
reader results. Space for another copy includes payload, index workspace and
reserve. A deadline is distinct from the next planned check. No background
scheduler, live source, reader switch or guest publication runs here.
Command's existing local folder checks are unchanged.
