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

1. Keep a separate record of the app name, purpose, platform, minimum OS,
   version, file size, publisher, source and [permission to redistribute](LICENSING_AND_REDISTRIBUTION.md).
   Compare the file’s SHA-256 with a trusted publisher value if available.
   Mark the comparison unverified if unavailable. Stop on a mismatch.
2. Check the terms for that exact release. For Meshtastic, meet the GPLv3
   license and corresponding source requirements. The Hub’s MeshCore note
   describes keeping a copy offline. It leaves permission to pass it on
   unclear. Keep it off shared systems unless you establish permission.
3. In Command, leave **Everyone may see and get this file** off while reviewing.
   To allow sharing, fill in **License and source**, confirm **I checked that
   the license allows sharing it** and select **Everyone may see and get this file**.
   Review replacements even if the filename and size look familiar.

## Check a prepared Full Hub

1. On the dashboard, open **Connect a phone to a radio** (`/radios/phone`).
   Check the radio description, Android requirement, version, size and source
   against your record. The [card preparation tool](../liferaft-pi/tools/make_apps.py)
   checks known packages and signers. A listing alone cannot prove those checks ran.
2. Open **What Guests See** (`/share`). Review individual entries under
   **Phone apps for radios**, then choose **Save what guests see**.
   Avoid **Tick all**. Recheck after every update because the Hub uses
   the same selection key across versions of an app.
3. On Guest Wi-Fi, follow the [guest check](GUEST_OFFLINE_CHECK.md).
   **Phone apps for radios** (`/en/apps` in English) should list only shared
   apps. With none shared, the page may be unavailable. If an unexpected
   app appears, untick it, save and check again on Guest Wi-Fi.

**Download for Android** saves an APK. Installation is a separate manual
decision. Keep Android protections on and stop if the phone warns or blocks
the file. An iPhone needs the App Store and internet access.
