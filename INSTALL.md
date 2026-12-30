# Install and first start

Created by Robel.

## Choose your hardware

| You want | Get |
| --- | --- |
| A library, maps, guest Wi-Fi and a dashboard | Raspberry Pi 4 (2 GB or more), a good memory card (64 GB or more for a useful library), its power supply |
| A small, cheap hotspot with guides | For Mini 0.1.3, an original ESP32 with 4 MiB flash, revision 3 or newer. The Seeed XIAO ESP32-S3 Sense has a separate emulator-tested source profile. |
| Messages over long distances | Optionally, a LoRa radio with Meshtastic or MeshCore on a USB cable to the hub |

The exact boards, and how far each has been tried, are on the [hardware page](liferaft-docs/DEVICE_COMPATIBILITY.md). The USB adapter of a board does not tell which chip it has.

## Choose a prerelease

**Joining someone else's network?** Use the [guest quick guide](liferaft-docs/GUEST_QUICK_START.md).
You only need a browser.

Choose **Details & setup** to check requirements and first steps. **Download**
opens the matching GitHub test release. Under **Assets**, find the exact
file named below. GitHub’s automatic source archives are repository snapshots.
Check the supplied checksum before use. Stop if verification fails or the
hardware differs. Check [GitHub releases and test builds](https://github.com/LifeRaftProject/liferaft-public/releases)
for changes.

**Android Host 0.3.0-alpha.5 · Test build on hold.** Use fictional test files only.
If a sharing change fails to save, stop guest hosting. Restarting alone
does not confirm that files are private. [Read the guest visibility warning](liferaft-server/android/README.md#guest-visibility-in-android-host-030-alpha5).

### Host or manage a network

**Windows packages** — The Desktop ZIP and the complete Mini Installer folder are separate.
For either product, we recommend a Windows release that still receives security updates.
Standard [Windows 10 support](https://learn.microsoft.com/en-us/windows/release-health/release-information/) ended on October 14, 2025.
Long-term servicing editions have separate schedules. PCs enrolled in Extended Security Updates may still receive updates.
[Windows 11 Home and Pro](https://learn.microsoft.com/en-us/lifecycle/products/windows-11-home-and-pro) support dates vary by version.

| Product | Requirements | Details & setup | Download or status |
| --- | --- | --- | --- |
| Desktop | Windows x64 | [Windows host or manager](#desktop-for-windows) | [Download Desktop ZIP](https://github.com/LifeRaftProject/liferaft-public/releases/tag/desktop-v0.1.0-alpha.1) |
| Android Host | Android 8 or later | [Android sharing risk](#android-host) | **Test build on hold** |
| Command | Docker or Unraid | [Private server setup](#command-container) | [Download Command container files](https://github.com/LifeRaftProject/liferaft-public/releases/tag/command-container-v0.2.0-alpha.1-2) |
| Full Hub | Raspberry Pi 4, 2 GB RAM or more | [Full Hub source setup](liferaft-pi/README.md) | Source preview only |
| Classic Mini | Original ESP32, revision 3 or newer, 4 MiB flash | [Check the board and choose firmware](#choose-the-classic-mini-firmware) | [Download Classic Mini firmware](https://github.com/LifeRaftProject/liferaft-public/releases/tag/mini-0.1.3) |
| Mini Installer | Windows 10 or 11, USB data cable | [Prepared Installer setup](#use-a-prepared-windows-mini-installer) | Separate complete folder required |

#### Desktop for Windows

Desktop alpha.1 · `LifeRaft-Desktop-0.1.0-alpha.1-win-x64.zip`

Compare the ZIP with `SHA256SUMS.txt`. The bundle has no code signature.
Extract the entire ZIP, run `Verify files.cmd`, then choose `Start Windows Host.cmd`
to host or `Start Command.cmd` to manage devices. Both start locally.
Keep the Admin address and setup code private. Share the host only on a
trusted network because guest traffic uses HTTP.

The Mini Installer is separate. Desktop’s `Full Hub card tool.cmd` requires a
separate verified card pack. No bootable Pi card pack or signed Hub update
package is listed.

#### Android Host

**Test build on hold** · [Historical Android 0.3.0-alpha.5 release notes](https://github.com/LifeRaftProject/liferaft-public/releases/tag/android-v0.3.0-alpha.5)

The affected test file is `LifeRaft-Android-0.3.0-alpha.5.apk`. In a JVM test,
a failed visibility save left a fictional private file accessible to guests.
Use fictional test files only. If saving fails, stop guest hosting.
Restarting alone does not confirm privacy. Physical Wi-Fi pairing and
end-to-end transfers remain unverified.

#### Command container

Command container preview 2 · `LifeRaft-Command-0.2.0-alpha.1-container2.zip`

The ZIP contains Docker source and a first-install template. Follow the
[Command guide](liferaft-command/README.md) or [Unraid instructions](liferaft-command/docs/UNRAID.md).
Keep Command on a private management network. Live device pairing remains
unverified.

## Life Raft Mini

### Choose the Classic Mini firmware

Mini 0.1.3 is experimental. Use only the original ESP32 specified above.
The release excludes S3, C3, display boards, radios and locked boards.
**Do not use these files on the XIAO.** Check the [Mini hardware profiles](liferaft-docs/DEVICE_COMPATIBILITY.md#life-raft-mini)
and [LoRa and Heltec details](liferaft-docs/DEVICE_COMPATIBILITY.md#relay) before choosing a file.

Before any write, keep a private backup and ensure stable power.

| Your Mini | Release file and limits |
| --- | --- |
| Blank compatible board | `liferaft-mini-0.1.3-factory.bin` for first USB installation. **This replaces the entire flash.** Follow the release instructions. |
| Older compatible Mini using the production key | Save `liferaft-mini-0.1.3-app.bin` while online. Use **Admin → Update** on the private Wi-Fi. Never choose the factory file here. |

The detached signature `manifest.sig` authenticates `manifest.json`. A checksum alone does not authenticate the publisher. Follow the release verification instructions and check the installed version after restart.

### Use a prepared Windows Mini Installer

The [Mini Installer](liferaft-installer/README.md) is separate from Desktop. These steps apply only if you already have the complete Installer folder and matching signed firmware package. Loose firmware files cannot be used here. For source builds, see [Build the software](BUILDING.md).

1. Read [the installer's notes](liferaft-installer/README.md) before you connect a board. The installer saves a private copy of the board before it writes anything. Those copies can hold passwords: keep them to yourself.
2. On Windows 10 or 11, extract the entire Installer ZIP if needed. Open `Install Life Raft.cmd` in the extracted folder and connect the board with a USB data cable. Check that the board it names is the one you mean.
3. After installing, the Mini shows its own Wi-Fi name and password over the USB cable and, with the installer, on a printed card. Connect to it and open the page it names.
4. Choose your own administrator passphrase, your country and language. Emergency numbers are suggested only where one number reaches every service, and you can always change them.
5. Turn on guest access when you are ready, and put up the guest card. Never put up the owner card.

A reusable [setup file](liferaft-mini/frontend/SETUP_PROFILES.md) can fill in the choices of a new Mini. It never holds passwords of other people's devices.

## Life Raft (Raspberry Pi 4)

See [the hub's own page](liferaft-pi/README.md). In short: build the card, start the Pi, connect to its private Wi-Fi with the passwords from the printed sheet, open `http://liferaft/`, and answer the first-start questions: language, country, time zone, units, emergency numbers, radio region and who may use the guest Wi-Fi.

## Life Raft Command (optional)

Only for people who want to look after several hubs from a server in their own home. See [Command](liferaft-command/README.md) and [Command on an Unraid server](liferaft-command/docs/UNRAID.md). Never make it reachable from the internet; use your own VPN.

## Keep safe

- The passwords and the recovery codes of your devices.
- A backup of the hub and of the Mini. The dashboard and the installer can make them.
- Your signing keys, if you build updates yourself. Whoever has them can change your devices.
