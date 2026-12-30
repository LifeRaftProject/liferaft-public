# Cancelling private verification

A queue that supports cancellation or expiring approval must supply
`finishGuard` when creating every transfer session, including after restart.
Existing callers that omit it retain the original one-time approved ID check.

```js
const controller = new AbortController();
const transfer = session(privateRoot, {
  ...signedSelection,
  finishGuard: {
    signal: controller.signal,
    authorize: scope => ownerStillApprovesExactEdition(scope)
  }
});
```

Use a trusted, synchronous, side-effect-free owner check. Match the signed
catalog SHA-256, revision, package ID, version, payload digest and byte count.
The scope fields are catalog, revision, id, version, digest and bytes. Verify
current owner authority, grant identity, expiry and rights. Only literal true
passes. Denial ends that session's ability to finish. Abort the controller on
cancellation or revocation, even if the owner later regains access.

The guard runs before readback and after the hash matches, immediately before
private rename or a new verification result for an existing archive. An abort
during readback prevents promotion but may still consume local read I/O.
The queue must separately stop the source and gate each append. Keep both
staging and verified storage private, outside served and indexed directories.
Serialize writers per digest in a trusted local directory.

| Owner status | Next step |
| --- | --- |
| Cancelled before commit | Keep the private partial file or discard it with fresh approval. |
| Approval expired | Review the exact edition again in a new guarded session. |
| All bytes present | Recheck the full checksum. No additional payload is needed. |
| Checksum failed | Keep the previous archive. Review and discard the damaged partial file before retrying. |
| Already committed | Cancellation cannot recall the private archive. Hold further use for owner review. |

After interruption, reopen the exact signed selection under fresh approval.
Use status only for the byte offset and storage location. Always call finish
to reverify a complete file. A successful finish grants no access, activation,
publication or proof of durable indexing. The host must check authorization
again at those separate boundaries. The last synchronous check cannot order
external changes atomically with the rename. No power-loss guarantee is added.
