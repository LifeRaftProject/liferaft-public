# Private local file intake

This Linux helper is for a trusted owner process. It stores one explicitly
selected regular file as inert bytes. It has no HTTP endpoint, package reader,
network client, installer, automatic updater or guest access. Run the fictional
tests with Node 24 from the repository root.

```sh
node --test liferaft-depot/artifact-intake.test.js
```

## Owner action

After authenticating the owner and confirming the selected file, a local
worker calls `intake(root, sourceDir, options)` from `artifact-intake.js`.
Use the worker outside an interactive server event loop. This synchronous
operation reads the whole file twice across the source and staged copy.

- Configure both absolute canonical directories locally. Never accept roots
  from a request. Keep the existing dedicated root mode 0700 outside the
  source, shared library, preview and all web roots. Use an owner-controlled
  source folder and trusted ancestors. No symlinks or concurrent changes
  to directory paths. This assumes trusted local storage without other
  writers under the same account.
- Supply one basename as `file`, exact positive `bytes`, an owner-confirmed
  `approved: true`, and trusted integer `maxBytes` and `reserveBytes` from the
  storage policy. Approval here authorizes only a private copy. Never spread
  remote input into the options. Include other outstanding reservations
  in the reserve. The helper serializes its own writers, checks available
  filesystem space plus headroom and rechecks during copying. Other storage
  services must coordinate separately. This is not a filesystem quota.
- Supply `metadata` with name, platform, type, version, description, publisher,
  source, license, rights and architecture as bounded plain text. Use
  "Unknown" for missing information. Type is software, book, media or file.
  An EXE is just software bytes. Treat all descriptions as unverified and
  escape them on display. Never include credentials or private links.
- Supply `expectedSha256` as 64 hexadecimal characters only when available.
  A mismatch stops intake. Otherwise omit it. The receipt distinguishes
  measured bytes from a match to the supplied value. Neither establishes
  authenticity. Source, signer, scan and redistribution status stay unknown.

## Storage and future subscription handoff

Each successful call creates a fresh opaque ID with exclusive 0600 payload
and record files. The private commit marker is `record.json`, created by a
no-replace hard link after exact size, hash, readback and sync checks. Only
the record is returned. No source path or filename is used as a destination.
Treat directories without the marker as incomplete. Never scan this root as
a public catalog. On later use independently verify identity, size and full
digest before trusting stored bytes.

A future Command subscription can record the returned ID, size and measured
digest privately after success. A version change or new file requires fresh
owner selection, a separate ID, independent source and rights checks and a
new publication decision. Never pass a provider URL, subscription event or
prior approval as authority to initiate intake. No Command routes change.

## Failure boundary

Requires local Linux hard links, no-follow opens and directory sync. Windows
and network storage are unqualified. An interruption may leave a lock or
incomplete folder. Stop writers and inspect privately before recovery.
Never reclaim by age alone. A failure after linking the record reports its
ID and uncertainty. Leave that object intact for reconciliation and do not
assume rollback or retry automatically. No power-loss guarantee is made.
