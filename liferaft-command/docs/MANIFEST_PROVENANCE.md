# What travels with a managed collection

**Review collection names and relative file paths before assigning a collection.** Command sends those labels to compatible receivers. Use neutral labels and keep personal details out of file names, folder names and the files themselves.

In **Content library → Change**, **License and source** is one text field. Record the publisher, edition, public source and applicable license. Avoid private links and access codes. Clean packages can include this text in `LICENSES.txt`. **Look at it again on** sets a reminder. A date or a filled-in source cannot establish permission to share.

The [managed sync](MANAGED_SYNC.md) manifest omits the license text, local source identifier and review date. There are no separate source URL or edition fields in this form. Keep required notices with the material and confirm distribution rights separately. A collection version can stay the same after a metadata edit.

## Compatibility proposal for maintainers

This proposal is inactive. Command’s managed reply and the shared package schema both use `liferaft.content-manifest/1`. The managed reply includes `profile` and file `bytes`. The package schema requires publisher and compatibility details and file `size`. Choose the parser by protocol context. Keep the existing signed reply unchanged.

- Store structured metadata locally by file ID and SHA-256. Keep the review date local. Treat absent information as unknown and require fresh review after a digest change.
- Only consider a separate versioned response after explicit receiver support and administrator approval for that exact digest, metadata revision and recipient. Recheck the active request and file eligibility before responding. Omit private or withdrawn entries. Older receivers continue with the existing reply.
- Allow only reviewed license identifiers, edition codes and vetted public HTTPS source pages. Reject credentials, query strings and fragments. Review hostnames and paths for personal information. Never copy free text or local paths into the new fields. Display sources as text without fetching them.
- Keep metadata approval independent of publication. No metadata change grants guest access or recalls earlier copies.
