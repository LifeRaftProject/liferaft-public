# Join a Mini · Android integration preview

This source patch adds a guest session to the Android Host alpha.5 app. It is separate from Manage a Life Raft and never sends an Admin password, check-in or message. Existing hosting and management code stays in place. No APK or firmware is distributed here.

## Using the screen

Choose **Join a Mini** on the start screen. Enter the guest Wi-Fi name and leave the password blank for an open Mini. For automatic retries enter the access point BSSID from trusted guest network details. Do not enter the phone MAC. Android can repeat its connection prompt when only a network name is supplied.

Accept Android’s Wi-Fi prompt and keep the screen open. The screen loads public notices and **Read essential guides** opens the bilingual Mini guide document. Disconnect or leave the screen to release the connection. The first request plus three retries are allowed. Each loss waits four seconds. Android cancellation or refusal ends the session. Older Android 8 and 9 devices get manual connection guidance.

Both the network name and BSSID can be imitated. They are selection hints. The catalog schema and product checks reject unexpected data but cannot establish the identity of a Mini. Guest traffic uses the Mini local HTTP interface. Use only trusted boards. No extra permissions are added to the host manifest. Android 13 uses nearby Wi-Fi permission and older supported Android versions may require location permission.

## Reproduce

1. Download [Android alpha.5 source](https://github.com/LifeRaftProject/liferaft-public/releases/download/android-v0.3.0-alpha.5/LifeRaft-Android-0.3.0-alpha.5-source.zip). Verify SHA-256 1f29f6d8cf24d01d33730f0f03079e16f76105a37d8b3fdc30a87464027f36df. The release archive contains more code than the corresponding Git tree.
2. Extract it to a fresh directory and run `git apply --check /path/to/Android38.patch` followed by `git apply /path/to/Android38.patch` there.
3. Set JAVA_HOME to JDK 17 and ANDROID_HOME to an SDK with platform 35 and build tools 35.0.0. From the extracted root run `node liferaft-server/android/tests/offline/run.js` and `node liferaft-server/android/tools/local-build.js`. Use a debug signing key for testing. The patch leaves the host version and application ID to the release owner. Use a distinct test ID and provider authority for side-by-side trials.

## Evidence and limits

The integrated app and a separately named preview compiled and passed debug signature verification. All 149 offline tests passed including seven new session tests. Samsung on Mini A and Fire on Mini B each retrieved two matching public catalogs and two exact 56,135-byte guide documents through a USB-directed HTTP test. Those checks did not exercise the new Activity. The preceding 3/3 restart result was a temporary Samsung prototype.

Still required on both systems are first consent, in-app guide rendering, unattended recovery, explicit disconnect, permission denial, password mode and verifying the existing host remains unchanged. Confirm that leaving the screen releases Wi-Fi and no requests are replayed. Test under weak signal, device replacement and competing access points before release.

The separate V3 review audit matched four firmware segments, the seven partition entries, rollback and update signing settings, the application public key and embedded content. Fourteen altered inputs or invalid sizes were refused. Independent review and production signatures remain outstanding.
