# Life Raft Android Host — development prototype

Created by Robel. This is a separate optional host, not a replacement for the
ESP32 firmware and not an Android guest-only application. No Command required.

## Guest visibility in Android Host 0.3.0-alpha.5

**Test build on hold. Use fictional test files only.** Keep private files off
this test host, including when testing local copies.

In a JVM test with fictional files, a change to guest visibility failed to save.
A private test file was accessible to guests until the test reopened the saved
state. This result has not been confirmed on a physical phone.

**If a sharing change fails to save, stop guest hosting.** Restarting alone
does not confirm that files are private.

[Historical Android 0.3.0-alpha.5 release notes](https://github.com/LifeRaftProject/liferaft-public/releases/tag/android-v0.3.0-alpha.5) describe the signed Android 8+ test APK.
The matching source is in the release’s attached source ZIP. This development
snapshot is a different build. Physical Wi-Fi pairing and end-to-end transfers
remain unverified.

**Joining as a guest?** [Open the guest quick guide](../../liferaft-docs/GUEST_QUICK_START.md). You only need a browser and the guest connection details.

## First launch from this source tree

These steps cover **0.1.0-dev** on Android 8 or later. The alpha.5 APK is a
different build. Follow Android's installation and permission prompts.

1. Open **Life Raft Host (development)** and tap **Start offline hotspot**.
2. On Android 8 through 12L, this build asks for **Location** for the hotspot.
   On Android 13 or later, it asks for **Nearby devices**, then **Notifications**
   for the sharing notice. This build waits for both grants on Android 13 or later.
3. Wait for **Join Wi-Fi** and the local address. Keep the host screen private.
   On the guest phone, join the displayed Wi-Fi network and enter the key if asked.
4. Stay connected even if the guest phone reports no internet. In the browser,
   enter the full address shown on the host, including `http://` and `:8080/`.
   Only a sample page is available offline. There is no library or messaging.
5. On the host, tap **Stop sharing** when finished.

If you declined a permission, tap **Start offline hotspot** to try again. If no
prompt appears, review the app's permissions in Android settings and retry.
If the host reports **Sharing stopped**, wait for a new **Join Wi-Fi** message
after restarting sharing. Use the address shown there instead of a saved address.

## Prototype limits

The first prototype contains a native, no-dependency Activity, foreground
service, Android local-only hotspot reservation and bounded read-only guest
HTTP server. It targets Android 8+ (API 26), with modern permission branches
and Android 15 target SDK pending toolchain validation. It cannot serve packs,
send messages, generate QR, or update itself yet. There is no captive portal,
auto boot, mesh radio, battery guarantee, or internet bridge. The endpoint
binds only to a newly observed private IPv4 address, and fails if zero or
multiple addresses appear; this heuristic does not prove hotspot identity
on every OEM. Do not ship before testing strict hotspot interface isolation,
including concurrent VPN/Wi-Fi transitions and stopping on interface loss.
No network-facing admin interface or private documents exist in this prototype.

## Toolchain / acceptance gate

Use approved Android SDK platform 35, Android Gradle Plugin 8.7.3, Gradle
8.9 and JDK 17. No wrapper or dependencies downloaded in this session.
After approval, validate these versions against official documentation,
run Gradle assembleDebug and lint, then verify with emulator and on physical
Android 8, 12, 13 and 15+ devices with different OEMs. Test Wi-Fi permission
denials, notification permissions, hotspot failure, concurrent connectivity,
screen off, battery saver, stop/restart, reboot, iOS/Android guest browsers,
and saturation. Verify no listener on mobile/Wi-Fi/VPN/loopback interfaces,
no owner data, no unapproved outbound requests, no logging credentials,
bounded RAM and request timing. Fix each failure before a signed APK release.
Record measured power and storage. Start with essential guides and messages,
then check-ins, map and language packages, all as owner-selected additions.
Use Android Keystore for device secrets, app-private storage, existing
signed Depot catalog and lrpack verification, verified staging and rollback.
Add signed release manifests and a repeatable distribution/signing workflow
before any public APK. Never put debug keys or household configuration in it.

Official API references:
- https://developer.android.com/reference/android/net/wifi/WifiManager
- https://developer.android.com/develop/connectivity/wifi/wifi-permissions
- https://developer.android.com/develop/background-work/services/fgs/service-types
- https://developer.android.com/distribute/marketing-tools/alternative-distribution
