# Public GitHub gate

Before changing repository visibility: freeze all remote writes, inventory
all remote heads/tags and open/closed PRs, audit a fresh isolated mirror
including commit messages, identities and all historical blobs; inspect
release assets, action artifacts/logs, wiki, issues, PR comments and
metadata. Compare remote refs before and after the audit. Do not publish
if anything changes or cannot be accessed. Use the owner-held private
canaries with the approved privacy scanner. Check both content and history;
an approved source snapshot alone does not make all branches safe.

A commit identity outside the approved public identity is a blocker, not
permission to rewrite another agent's history. Ask the relevant agent to
coordinate a reviewed replacement or preserve the private working repo
and use a separate clean public export with fresh history. Do not force-push,
delete a branch or expose an unreviewed PR; never copy private Git history.
Protect main before inviting public contributions. Build and sign release
artifacts separately, verify license obligations, and never expose release
keys, device data or private integration details.

Network access to the origin must work for an authoritative remote audit.
Local tracking refs can be stale and are not proof of remote contents.

Owner decision: the original development repository stays private. A separate
`LifeRaftProject/liferaft-public` repository is reserved, initially private
and empty. Create a fresh reviewed source projection with no copied Git history,
then publish only after the content and host-metadata gate passes. All public
package and release downloads must use this release repository, not development.
`node tools/public-ref-gate.mjs MIRROR "PROJECT NAME <PROJECT EMAIL>"` checks
full bare-mirror ref equality, approved commit/tagger identities and remote
ref stability without printing identities. It is an identity/ref preflight only.
