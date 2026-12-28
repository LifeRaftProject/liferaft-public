# Join a Mini · Android preview 39

This source patch adds a guest session to the Android Host alpha.5 app. It is separate from Manage a Life Raft and never sends an Admin password, check-in or message. Existing hosting and management code stays in place. No APK or firmware is distributed here.

## Using the screen

Choose **Join a Mini** on the start screen. Enter the guest Wi-Fi name and leave the password blank for an open Mini. For automatic retries enter the access point BSSID from trusted guest network details. Do not enter the phone MAC. Android can repeat its connection prompt when only a network name is supplied.

Accept Android’s Wi-Fi prompt and keep the screen open. The screen loads public notices and **Read essential guides** opens the bilingual Mini guide document. Disconnect or leave the screen to release the connection. The first request plus three retries are allowed. Each loss waits four seconds. Android cancellation or refusal ends the session. Older Android 8 and 9 devices get manual connection guidance.

**Fire and other devices with a broken system prompt.** Join the trusted Mini guest network in Wi-Fi Settings first. Return to Join a Mini and tap **Already joined in Settings? Use current Mini Wi-Fi**. The form fields are ignored. This mode watches Wi-Fi with the Mini default gateway and waits up to 30 seconds for a matching network per attempt. Android controls rejoining. If the network stays disconnected, reselect it in Settings and restart reading. Ending reading leaves that Wi-Fi connected.

Both the network name and BSSID can be imitated. They are selection hints. The catalog schema and product checks reject unexpected data but cannot establish the identity of a Mini. Guest traffic uses the Mini local HTTP interface. Use only trusted boards. No extra permissions are added to the host manifest. Android 13 uses nearby Wi-Fi permission and older supported Android versions may require location permission.

## Reproduce

1. Download [Android alpha.5 source](https://github.com/LifeRaftProject/liferaft-public/releases/download/android-v0.3.0-alpha.5/LifeRaft-Android-0.3.0-alpha.5-source.zip). Verify SHA-256 1f29f6d8cf24d01d33730f0f03079e16f76105a37d8b3fdc30a87464027f36df. The release archive contains more code than the corresponding Git tree.
2. Extract it to a fresh directory and run `git -c core.whitespace=cr-at-eol apply --check /path/to/Android39.patch` followed by `git -c core.whitespace=cr-at-eol apply /path/to/Android39.patch` there.
3. Set JAVA_HOME to JDK 17 and ANDROID_HOME to an SDK with platform 35 and build tools 35.0.0. From the extracted root run `node liferaft-server/android/tests/offline/run.js` and `node liferaft-server/android/tools/local-build.js`. Use a debug signing key for testing. The patch leaves the host version and application ID to the release owner. Use a distinct test ID and provider authority for side-by-side trials.


## Physical results · December 28, 2026

Two V3 boards ran Mini 0.1.5-alpha.34 on open guest Wi-Fi. The isolated debug package retained the Preview 38 label for in-place testing. The source patch is cumulative against the clean archive. Do not stack it on preview 38.

| Test | Observed |
| --- | --- |
| Samsung, Android 13, Mini A | Accepted the system dialog for the exact network and access point. Three physical restarts recovered without another tap in 10.4, 10.3 and 10.5 seconds. The final fallback build repeated this in 10.6, 10.4 and 10.4 seconds. Times include polling delay. |
| Samsung guest controls | Guide WebView exposed the Mini title and English control. Disconnect and Home released the temporary network. Declining Nearby Wi-Fi left it disconnected with Settings guidance, visible after hiding the keyboard. |
| Fire, Android 11, Mini B | The system Settings process crashed inflating its network request dialog. A short reset produced no observable loss. Holding reset for 11 seconds forced a disconnect. Automatic recovery missed the observation window. |
| Fire, already joined mode | Three 11-second outages hid the guide action. After explicit Android Wi-Fi rejoin over USB each time, the action returned following catalog validation. Separate portal reads succeeded. The guide WebView opened. Its page text was not independently inspected. Home retained the OS-managed connection. |
| Cleanup | Both previews uninstalled, both original alpha.4 installations present, lab profiles absent, Samsung Wi-Fi enabled and Fire Wi-Fi disabled as before. Both Minis remained in guest mode. |

## Build and release checks

The previous Windows debug APK contained backslashes in nested asset paths. Both devices failed to open the English portal text on startup. The local build now adds assets with forward slashes and checks every source asset name inside the signed APK. Two clean builds matched. The offline suite passed 149 tests across 21 classes.

Remaining checks include protected guest sessions, device substitution, competing networks, long outages, weak signal, Fire guide content and a release-owner build. Keep the Fire path labeled manual. These tests cover foreground reads only.

The separate V3 signing audit matched all 207 inventory entries and rejected 14 mutations. Disposable signing rehearsals passed. Production signatures, independent review and physical production installer tests remain pending.
