# Recovery

What to do when something doesn't work any more. The installer shows the owner the same steps.

For the source-tree versions and dated prerelease evidence, see the [Offline quick start and printable recovery reference](offline-quick-start/README.md).

## Life Raft Mini

**Written and tested without a real board.**

| Problem | What to do | What is lost |
|---|---|---|
| Portal doesn't open by itself | Type `http://liferaft/` or `http://192.168.219.1/` (0.1.0-alpha.1: `http://192.168.50.1/`) | Nothing |
| Hotspot doesn't appear | Press the button once, if the board has one. Then unplug and plug in again. | Nothing |
| Hotspot password forgotten | Open the owner network and look at the guest card page | Nothing |
| Owner Wi-Fi needed, no button and no computer | From 0.1.0-alpha.4: plug in for about 3 seconds and unplug, three times in a row, then leave it plugged in | Nothing |
| Owner network key forgotten | Connect by USB, open the installer, "Recover access", then "Show the owner Wi-Fi" | Nothing |
| Passphrase forgotten, recovery code at hand | Sign-in page, "Use recovery code" | Nothing |
| Passphrase and recovery code lost | Open the installer, "Recover access", then "I lost both" | Hotspot settings, notices, approvals, log |
| An update doesn't start | Wait two minutes. The Mini goes back to the version before. | Nothing |
| The Mini doesn't start at all | Open the installer and install again. Settings stay if the board can still be read. | Nothing |
| The installer says "The board stopped answering." | Read what it says about the board. "Nothing was written": use another cable or a USB port directly on the PC and try again. "Changed, but not completely": install again, or restore the backup. | Nothing, as long as the backup is kept |
| The installer doesn't find the Mini | Hold BOOT, plug in the cable, release BOOT. Try another cable, many carry only power. | Nothing |
| The card is damaged | Take it out. The Mini works without it. Prepare a new one. | The card's packages, until they are copied again |

### Rules for recovery tools

1. They name the port, the chip and what will be lost, and wait for an answer.
2. They never pick a device by themselves when more than one is connected.
3. "Keep settings" writes only the bootloader, the partition table and the application.
4. They never format a card.
5. They never touch fuses.

## Raspberry Pi

Keep the memory card that worked before, and try a new version on another card. The hub also keeps the version before an update and goes back to it by itself when the new one doesn't start. The steps are in the README of the hub.

## The key that signs updates

Whoever builds the firmware makes a key and keeps it outside of every repository and every folder that a cloud copies. If it is lost, the Minis that trust it accept no more updates over Wi-Fi. They can still be installed over USB.
