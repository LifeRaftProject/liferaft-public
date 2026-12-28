# Android guest reconnection · Mini V3

## What was tested

One Samsung on Android 13, one physical V3 running 0.1.5-alpha.34, an open Mini guest network and a competing saved network. A disposable test app used Android's temporary Wi-Fi request dialog. The operator approved the initial connection. No network selection or other phone input occurred during the measured restart cycles. The app issued read-only HTTP requests through the specific Network returned by Android. It checked for a successful response and the hotspot field. No message was posted.

A name-only Wi-Fi request displayed another Connect prompt after reboot. Left untouched, the request expired after 45 seconds. The second test used the same app identity and an updated test build. It supplied the exact SSID and BSSID of the already approved access point. This tests reuse of prior approval on this handset. It does not test a new user's first join or establish that every Android version remembers approval.

## Integration proposal for the Android owner

1. Offer **Stay with this Mini** only after an explicit choice. Explain the Nearby Wi-Fi permission and keep ordinary browser use available. Use a supported pairing flow for the exact guest SSID and BSSID. The bench supplied the radio address through USB. Production needs a verified source, such as an owner-generated guest QR. Avoid ambient scans or uploading identifiers.
2. Issue a Wi-Fi-only NetworkRequest with the internet capability removed and an exact WifiNetworkSpecifier. Open guest mode uses no passphrase. Qualify a protected network separately. Route only the guest client's requests through Network.openConnection. Keep the phone's default network untouched.
3. On loss, show disconnected state, release the stale callback and retry after four seconds. Limit the session to four requests with a 45-second timeout each. Stop on cancellation, refusal, disconnect or leaving the session. A reconnect must never replay messages or check-ins.
4. Fetch fresh public data and verify the intended Mini before enabling guest actions. A network name and BSSID alone do not authenticate a Mini. Never send owner credentials in this flow. Provide manual Wi-Fi instructions when Android requests confirmation or the access point changes.
5. Before rollout test clean pairing, permission denial, protected access, multiple nearby Minis, device replacement, screen lock, app backgrounding, Fire OS and handoff back to normal Wi-Fi. Verify the real guest UI can load guides and messages. A successful native request does not guarantee that a separate browser tab follows it.

This is an engineering handoff. It does not change Android host code, Mini firmware, the website or the public installer.
