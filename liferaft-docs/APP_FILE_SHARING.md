# Who can download a phone app?

**Full Hub owners should check permissions before putting an app on the card.**
Anyone on the Hub’s private Wi-Fi can use the local `/apps` page without a
dashboard password, even when the app is hidden from Guest Wi-Fi.

## Choose the right workflow

| Product | What the current controls do |
| --- | --- |
| Full Hub | Lists prepared Meshtastic and MeshCore Android files for compatible radios. The regular Library upload does not accept APKs. |
| Mini with card storage | **Content** → **Add a package from this phone** takes a compatible `.lrpack`. **Publish** applies to the [whole eligible package](CONTENT_FORMAT.md). There is no individual app upload form. |
| Command | A newly imported APK is a private file of kind `other`. **Change** opens file permissions. Making it public in Command does not create a Hub app listing. |

None of these screens lets you enter a new app’s name, platform, version and
description to create a guest download page.

## Review each version before sharing

1. For each release, keep a private record of the publisher, app name,
   short description, platform, minimum OS, version, filename, size, release
   URL and [permission to redistribute](LICENSING_AND_REDISTRIBUTION.md).
   Record the file’s full SHA-256 and compare it with the publisher’s
   checksum for that exact file. If none is available, mark the comparison
   unverified. Stop on a mismatch.
2. Check the terms for that exact release. For Meshtastic, meet the GPLv3
   license and corresponding source requirements. The Hub’s MeshCore note
   describes keeping a copy offline. It leaves permission to pass it on
   unclear. Keep it off shared systems unless you establish permission.
3. In Command, leave **Everyone may see and get this file** off while reviewing.
   To allow sharing, fill in **License and source**, confirm **I checked that
   the license allows sharing it** and select **Everyone may see and get this file**.
   Review replacements even if the filename and size look familiar.

## Prepare Android files privately on a computer

The Full Hub [catalog](../liferaft-pi/content/apps.toml) lists **Meshtastic**
(Android 8 or later) and **MeshCore** (Android 7 or later). Check the exact
release’s requirements. No specific app version is pinned. While online,
use [Meshtastic Android releases](https://github.com/meshtastic/Meshtastic-Android/releases)
or the Downloads link at [MeshCore](https://meshcore.io/). Download only
an APK you have permission to keep. If you cannot confirm the source or
the right to share it, keep it off the Hub.

1. Keep candidates outside the Hub and any shared folder. The
   [preparation tool](../liferaft-pi/tools/make_apps.py) requires both apps
   in its input and rejects unknown packages. If either is missing, stop.
2. From `liferaft-pi` with Python 3.11+ and OpenSSL, run
   `python3 -I tools/make_apps.py INPUT OUTPUT`. Replace INPUT with the
   candidate folder and OUTPUT with a new folder name outside INPUT.
   Its parent must already exist. Use a trusted private local folder without
   links or junctions and run only one preparation at a time. The tool keeps
   earlier output folders untouched. It checks the APK signature and
   matches the signer against the catalog. Use the printed `sha256` for the
   file comparison. The `certificate` value identifies the signing certificate.
   Neither check grants permission to redistribute.
3. For each app it selects the highest Android version code supplied.
   The first word of the version must start with a digit and contain only
   ASCII letters, digits, dots or hyphens. The complete output filename
   must fit in 200 bytes. On any error, keep the output off the Hub.
4. Compare each output with your record and keep it in private storage.
   Preparation ends here. Keep real APKs out of the
   [computer demo](../liferaft-pi/README.md#try-it-on-your-computer).
   Use empty folders or fictional samples only. A fresh preview from this
   source selects no optional library items for guests by default.
   Review **What Guests See** because older choices can persist.

## Check a prepared Full Hub

These controls apply only to apps already included on a configured Hub.
The dashboard cannot add an APK. If the app is missing, stop here.

1. On the dashboard, open **Connect a phone to a radio** (`/radios/phone`).
   Check the radio description, Android requirement, version, size and source
   against your record. A listing alone cannot establish authenticity.
2. Open **What Guests See** (`/share`). Review individual entries under
   **Phone apps for radios**. The current source ties approval to the filename
   and complete file contents. After a change is detected, **Review before
   sharing** flags a previous choice. The short revision shown is different
   from the APK’s own checksum. Leave unapproved files unticked.
   Avoid **Tick all**. If you decide to allow guest access, tick only the
   approved revision and choose **Save what guests see**. Repeat the review
   for every replacement, even if its name, size and version look unchanged.
3. On Guest Wi-Fi, follow the [guest check](GUEST_OFFLINE_CHECK.md).
   **Phone apps for radios** (`/en/apps` in English) should list only shared
   apps. With none shared, the page may be unavailable. If an unexpected
   app appears, untick it, save and check again on Guest Wi-Fi.

**Download for Android** saves an APK. The Hub does not run the APK,
install it on a phone or automatically update it. Installation is a separate
manual decision. Keep Android protections on and stop if the phone warns
or blocks the file. An iPhone needs the App Store and internet access.
