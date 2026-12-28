# Local draft adapter contract (developer fixture only)

Depends on the [static UI draft tool](LOCALE-DRAFTS.md). This module does not register or activate translation engines. It has no endpoint, credentials, model, network client, CLI, or runtime install. Only the checked-out English static Mini UI catalogs may be supplied to the adapter. No guides, user messages, private documents, device/household records or attribution text belong in this workflow.

`tools/locale-draft-adapter.js` exports `runDraftAdapter(draftBytes, provider, signal?)`. Supply the bounded UTF-8 JSON bytes made by `locale-pack.js export LOCALE`, or an earlier valid draft for the same exact static source. The full draft is validated against these fixed catalogs before any call. The canonical selected locale comes from the validated pack. The optional AbortSignal is from the local caller.

The injected provider is a local test function, called sequentially once for each null translation, with an immutable record: `id`, `source`, `sourceSha256`, `sourceLocale` (en), `targetLocale`, plus the signal as its second argument. Return a Buffer of UTF-8 JSON (maximum 32 KiB) with exactly:

- `{id, targetLocale, status: "translated", translation: "..."}`
- `{id, targetLocale, status: "missing"}`
- `{id, targetLocale, status: "error"}`

The id and target must match the request; malformed, oversized, extra-field, duplicate-field, unsafe or mismatched responses are invalid. Returned text must pass the same exact source/placeholder/build-macro checks as the existing draft validator. No error or provider-specific content is echoed. Each item receives one explicit status: existing, translated, missing, error, invalid, or cancelled. Failed, missing and cancelled results remain null; existing choices stay unchanged. The output contains a deterministic bounded JSON draft Buffer and a separate local report (draft status, exact source-set digest, locale, per-item states and counts). Both remain drafts. Retrying the returned draft submits only null entries; source changes require a new export.

Cancellation stops waiting for a pending asynchronous call and skips remaining null entries. Late replies cannot change the returned draft. It does not terminate a synchronous function or sandbox injected code; a caller must not inject untrusted code or use a provider that sends data away. There is no automatic provider discovery, retry, background work or service permission. The supplied `fakeDraftProvider` is a test fixture that prefixes unchanged source with a conspicuous FICTIONAL DRAFT marker. It is not a translator and must never be treated as a deployable language pack.

```sh
node --test liferaft-mini/frontend/tests/locale-draft-adapter.test.js
```

Future real engine selection, direct language-pair capability, per-model and splitter license/version review, budget, offline preparation, human language/domain review, plural/RTL/rendering and verified runtime installation are separate changes. In particular a validator pass says nothing about semantic or medical accuracy. No critical strings become approved or installed through this interface.
