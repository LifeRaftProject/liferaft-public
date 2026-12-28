# Mini static UI translation drafts (local only)

This development tool exports only the checked-out, fixed English Mini UI dictionaries: admin, common, guest, owner and setup. It does not read guide content, user messages, device records, owner data, credentials, pages, or arbitrary input paths. Creator/attribution fields and attribution-like text are excluded; no attribution literals from templates are read. Review the export as public static source before sharing it anywhere.

From the repository root (Node.js, no dependencies or network):

```sh
node liferaft-mini/frontend/tools/locale-pack.js export fr > fr.draft.json
# Edit only each entry's translation field (null = not yet translated).
node liferaft-mini/frontend/tools/locale-pack.js validate < fr.draft.json
node --test liferaft-mini/frontend/tests/locale-pack.test.js
```

Use standard language tags such as `fr`, `pt-BR`, `ar`, or `zh-Hant`. Export canonicalizes the tag; validation requires its canonical spelling. The draft records stable surface:key identifiers, the English text and SHA-256 for each source, and a deterministic source-set digest. A changed source, missing/unknown/duplicate identifier, extra JSON field, malformed UTF-8, malformed placeholder, unsafe control or markup is rejected. Placeholder occurrences must match exactly, regardless of order; the existing build-time `{{address}}` macro is distinct from runtime `{address}`. Input and output are bounded. Canonical syntax does not establish that a tag is registered or that a translation is supported; nonlanguage and reserved private-use primary codes are rejected. Validation reports filled, missing and excluded counts, not language quality or coverage in the deployed device.

All translations remain **drafts**, including human-written entries. A filled field is not verified or approved. No runtime import, firmware installation, network translation, glossary enforcement, semantic or medical review, plural/RTL rendering support, or redistribution rights assessment is implemented. Critical safety, recovery, medical and authentication language needs separate competent review before publication; do not use this file as an emergency interface. Never add private content, owner information or personal data to the draft. Keep the file local unless separately approved. If the source changes, export a new draft and review the changed source rather than overriding its hash. A hash identifies the exact static source set, not its provenance or signature.

The tool does not modify source catalogs or write output files itself; shell redirection is your explicit local choice. It has no provider adapter or credentials and performs no outbound requests.
