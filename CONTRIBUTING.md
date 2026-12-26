# Contributing

Created by Robel. Thank you for helping.

## Before you start

- Life Raft has to work without the internet, without an account and without any server elsewhere. Command stays optional.
- No telemetry, no analytics, no required cloud service, and guests never have to install a certificate.
- Simple words. The owner of a hub may not be a computer person, and may be in a hurry.

## Never commit anything private

No passwords, keys, tokens, backups, QR cards with passwords, personal documents, names, addresses, coordinates of real homes, serial numbers of your devices, or logs from your network. In tests and examples use made-up people and places, documentation addresses such as `192.0.2.1` or `example.com`, and made-up keys. Keep your own settings in files that Git ignores, such as `liferaft-pi/tools/dev/here.sh`.

## Test your change

[BUILDING.md](BUILDING.md) says how to build and test each part. Run the tests of the parts you changed, and say in your change what was tried only with test programs or an emulator, and what on a real device. A simulated test is never a hardware result.

## Changes that need care

- Anything about sign-in, passwords, updates and their signatures, the guest network or the radio.
- Text that people read in an emergency: give the official source for health and safety advice.
- Third-party code, fonts, pictures, maps and documents: name the source, the version and the license in [Third-party notices](THIRD_PARTY_NOTICES.md), and keep its notices.

## Versions

Every built version has its own number. Never reuse one.

## Pick a first contribution

| Interest | First small change | Evidence |
| --- | --- | --- |
| Languages | Translate one screen and its accessibility labels | Native speaker review and narrow layout test |
| Hardware | Try setup on a supported spare board | Model, version, power source and outcome without device identifiers |
| Education | Propose a small offline lesson | Source, license, attribution, size and offline test |
| Maps | Check a regional pack | Public region, attribution and missing layers, no home location |
| Code | Reproduce an issue with a failing test | Minimal fix and passing regression test |
| Accessibility | Test a screen without touch input | Steps, expected result and platform |

Start with an issue describing one outcome. Ask the maintainers to confirm scope before large changes. Fork the repository, branch from main, test and open a pull request. Only maintainers assign official tasks. External contributors can propose work without membership. Review medical changes with qualified reviewers before release. Follow SECURITY.md for private reports. No live device access is needed to contribute.
# Life Raft shared development

Read CONTRIBUTING.md, SECURITY.md and BUILDING.md. Check the current branch and status before editing. Claim one issue with an owner, base revision, test plan and exclusive paths. Work in a separate clone or worktree on a short branch per issue. Never share a writable checkout, build directory, serial port or deployment session. If paths overlap, stop and coordinate.

| Lane | Exclusive paths |
| --- | --- |
| Hub | liferaft-pi/ |
| Mini | liferaft-mini/ |
| Installer | liferaft-installer/ |
| Command | liferaft-command/ |
| Contracts and packages | liferaft-shared/ and examples/ |
| Integration | Root documents, tools/, .github/, liferaft-docs/ and liferaft-hardware/ |

Merge contract changes before consumers. Keep old readers working. Use a separate change for generated content. Stage exact paths, inspect the staged diff and use a private Git email. Never merge private development history. Open a pull request against main. The integration owner reviews, runs the complete private privacy gate on the proposed changes before upload, and reconciles pending device work before tagging. Keep release manifests tied to snapshots. Regenerate both integrity files from the reviewed list at release time. Never edit checksums to clear a failure.

Run node tools/check-workspace.mjs plus the component tests. Report commands, failures, skipped checks and hardware evidence separately. Record remaining work on the issue. No secrets, raw device logs, private inventories, real deployment profiles or private QR codes. No automatic publishing, flashing, radio transmission or infrastructure changes. Require owner approval for downloads and live operations. Keep the offline emergency experience functional without additional services.
