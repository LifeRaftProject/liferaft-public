# Life Raft Android Host — development prototype

Created by Robel. This is a separate optional host, not a replacement for the
ESP32 firmware and not an Android guest-only application. No Command required.
**Development source:** the published [Android 0.3.0-alpha.5 prerelease](https://github.com/LifeRaftProject/liferaft-public/releases/tag/android-v0.3.0-alpha.5) includes a signed Android 8+ test APK. For the matching build source, use the release's attached source ZIP; this repository snapshot is not a new released APK. Native Wi-Fi pairing and end-to-end transfers on physical devices remain unverified.

## Target experience

1. Visit liferaft.page/android on the spare phone.
2. The published alpha.5 release provides a signed test APK for Android 8+. The system must
   authorize installation. Never bypass Android's consent or security screens.
3. Choose a preset and languages, download signed packages while online, and
   verify storage and contents before starting the offline hub.
4. Start local-only hotspot. Show Wi-Fi and local-page QR separately. Admin
   stays in the native app; guests only see explicitly published content.
5. Join from a second phone and test with internet disconnected.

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
