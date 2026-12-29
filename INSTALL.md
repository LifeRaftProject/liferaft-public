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

Guests joining a running Life Raft use a browser. If you only want to read guest resources, you can stop here.

These are test builds. Check the [published prereleases](https://github.com/LifeRaftProject/liferaft-public/releases) for changes. Open the matching release and look under **Assets** for the exact filename. GitHub’s automatic source archives are repository snapshots. Check the supplied checksum before use. Stop if verification fails or the hardware differs.

### Host or manage a network

- **Windows x64** — [Desktop alpha.1](https://github.com/LifeRaftProject/liferaft-public/releases/tag/desktop-v0.1.0-alpha.1) provides `LifeRaft-Desktop-0.1.0-alpha.1-win-x64.zip`. Compare it with `SHA256SUMS.txt`. The bundle has no code signature. Extract the entire ZIP, run `Verify files.cmd`, then choose `Start Windows Host.cmd` to host or `Start Command.cmd` to manage devices. Both start locally. Keep the Admin address and setup code private. Share the host only on a trusted network because guest traffic uses HTTP.
- **Android 8 or later** — [Android alpha.5](https://github.com/LifeRaftProject/liferaft-public/releases/tag/android-v0.3.0-alpha.5) provides the signed test app `LifeRaft-Android-0.3.0-alpha.5.apk`. For pairing on Android 8–9, join the network in Settings first. Physical Wi-Fi pairing and end-to-end transfers remain unverified in this release.
- **Docker or Unraid** — [Command container preview 2](https://github.com/LifeRaftProject/liferaft-public/releases/tag/command-container-v0.2.0-alpha.1-2) provides `LifeRaft-Command-0.2.0-alpha.1-container2.zip` with Docker source and a first-install template. Keep Command on a private management network. Live device pairing remains unverified.
- **Raspberry Pi 4** — Follow the [Full Hub source instructions](liferaft-pi/README.md). Desktop’s `Full Hub card tool.cmd` requires a separate verified card pack. No bootable Pi card pack or signed Hub update package is listed.

## Life Raft Mini

### Choose the Classic Mini firmware

[Mini 0.1.3](https://github.com/LifeRaftProject/liferaft-public/releases/tag/mini-0.1.3) is experimental. Use only the original ESP32 specified above. The release excludes S3, C3, display boards, radios and locked boards. **Do not use these files on the XIAO.** Its 8 MiB Sense profile lacks physical validation.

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
