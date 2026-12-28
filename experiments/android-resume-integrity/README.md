# Android transfer resume integrity · source preview

This cumulative source patch includes [Android preview 39](https://github.com/LifeRaftProject/liferaft-public/tree/p0-preview.39/experiments/p0-39) and one transfer correction. A file provider may report that a skip succeeded beyond the actual end of a selected file. The Android sender now reads the staged prefix in bounded blocks, rejects missing or non-progressing data, and checks for trailing bytes even when the Hub already reports the entire file staged. A correctly sized complete resume can finish without sending duplicate chunks.

The user must still select the same file to resume; checking the local file length does not authenticate the staged prefix. This does not change the transfer protocol or the guest connection workflow.

## Reproduce

1. Download [Android alpha.5 source](https://github.com/LifeRaftProject/liferaft-public/releases/download/android-v0.3.0-alpha.5/LifeRaft-Android-0.3.0-alpha.5-source.zip). Verify SHA-256 `1f29f6d8cf24d01d33730f0f03079e16f76105a37d8b3fdc30a87464027f36df`.
2. Verify this directory's `AndroidResume.patch` SHA-256 `fe8d13efa26ccf9fc1fd066537f42f3b3bcca9021ede028d674149945a84112d`. Extract the source archive to a fresh directory and run:

   ```sh
   git -c core.autocrlf=false -c core.whitespace=cr-at-eol apply --check /path/to/AndroidResume.patch
   git -c core.autocrlf=false -c core.whitespace=cr-at-eol apply /path/to/AndroidResume.patch
   ```

   This patch is cumulative against the clean alpha.5 archive; do not apply it over preview 39 or earlier previews.
3. Set JAVA_HOME to JDK 17 and ANDROID_HOME to an SDK with platform 35 and build tools 35.0.0. From the extracted root run:

   ```sh
   node liferaft-server/android/tests/offline/run.js
   node liferaft-server/android/tools/local-build.js
   ```

   Use a disposable debug signing key for test builds. The source retains the existing version and application ID; side-by-side device testing requires a distinct test ID and provider authority. This preview contains no APK, signing key, or production release.

## Checks and limits

The new tests cover short seekable files, trailing bytes, zero-progress streams and successful complete resumes. A local native build of the exact source passed 153 offline tests across 21 classes with JDK 17, and built a debug package with Android SDK 35. APK alignment, v2/v3 debug signature, compiled DEX and packaged portal assets were verified. A separate cloud replay passed the same offline tests using the available JDK 21 compiler with Java source and target compatibility flags; this was not an Android SDK build. QR checks matched 223 shared-generator cases and decoded 124 independently.

The earlier preview's physical guest tests are documented separately; the transfer correction has not been tested on a physical Android device. Gradle lint and physical transfer acceptance are pending. No production signing or release approval is implied.
