# Install and first start

Created by Robel.

## Choose your hardware

| You want | Get |
| --- | --- |
| A library, maps, guest Wi-Fi and a dashboard | Raspberry Pi 4 (2 GB or more), a good memory card (64 GB or more for a useful library), its power supply |
| A small, cheap hotspot with guides | An ESP32 board with 4 MB of flash (original ESP32, revision 3 or newer), or a Seeed XIAO ESP32-S3 Sense |
| Messages over long distances | Optionally, a LoRa radio with Meshtastic or MeshCore on a USB cable to the hub |

The exact boards, and how far each has been tried, are on the [hardware page](liferaft-docs/DEVICE_COMPATIBILITY.md). The USB adapter of a board does not tell which chip it has.

Check the [published prereleases](https://github.com/LifeRaftProject/liferaft-public/releases) for the matching Classic Mini, Android, Windows or Command preview and follow its documented requirements. The Full Hub has no listed bootable Pi card pack or signed Hub update package; use its [source preparation instructions](liferaft-pi/README.md) if building from source. For other source builds, see [Build the software](BUILDING.md).

## Life Raft Mini

1. Read [the installer's notes](liferaft-installer/README.md) before you connect a board. The installer saves a private copy of the board before it writes anything. Those copies can hold passwords: keep them to yourself.
2. Start the installer and connect the board. Check that the board it names is the one you mean.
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
