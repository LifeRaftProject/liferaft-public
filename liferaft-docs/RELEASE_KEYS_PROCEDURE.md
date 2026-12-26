# Release signing

Firmware and software release verification keys may be distributed with the
program. Private signing keys must never be included in source, build contexts,
firmware or deployment profiles.

Keep production signing material in owner-controlled private storage. Use
separate test keys for development and clearly identify development artifacts.
Verify release manifests, artifact sizes, signatures and digests against the
trusted release key before installation. Fail closed when verification fails.

Keep a protected offline backup of the production key and documented recovery,
rotation and revocation procedures. Test key rotation on disposable test
devices before updating the trust roots of installed devices. Do not replace
keys or modify irreversible hardware security settings as part of ordinary
installation.

Fresh and gift devices have independent local owner credentials and no inherited
enrollment secrets. The public verification key does not grant access to a
device. Never include a private owner backup in a distribution.

Production release signing is a separate release gate. A development build
must not be represented as production-signed.
