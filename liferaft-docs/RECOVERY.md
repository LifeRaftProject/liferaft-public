# Recovery

Before any erase, reinstall or restore, confirm the device and keep a verified private backup. **Data can be lost even with a backup.** If the device, version or consequences are unclear, stop and get help.

For the source-tree versions and dated prerelease evidence, see the [Offline quick start and printable recovery reference](offline-quick-start/README.md).

## Life Raft Mini

**Written and tested without a real board.**

| Problem | What to do | What is lost |
|---|---|---|
| Portal doesn't open by itself | Type `http://liferaft/` or `http://192.168.219.1/` (0.1.0-alpha.1: `http://192.168.50.1/`) | Nothing |
| Hotspot doesn't appear | Press the button once, if the board has one. Then unplug and plug in again. | Nothing |
| Guest Wi-Fi password forgotten | Sign in on the owner network. On **Overview**, under **Card for your guests**, choose **Show the card**. | Nothing |
| Owner Wi-Fi needed, no button and no computer | From 0.1.0-alpha.4: plug in for about 3 seconds and unplug, three times in a row, then leave it plugged in | Nothing |
| Owner Wi-Fi password forgotten | In the Windows installer, choose **Recover access**, confirm the intended USB device and choose **Show the owner Wi-Fi**. | Nothing |
| Passphrase forgotten, recovery code available | On the Mini sign-in page choose **I forgot the passphrase**. On **Use the recovery code**, fill in the form and choose **Set the new passphrase**. Save the replacement code privately. | The old code works only once. |
| Passphrase and recovery code lost | **Reset erases the owner and settings.** The installer shows **I lost both** under **Recover access** only for a running Mini. The saved copy still needs the old passphrase. Read the confirmation before deciding. | Hotspot settings, notices, approvals, log |
| An update fails to start | Keep power stable for two minutes while the Mini attempts to return to the previous version. Check the version and owner access. If either check fails, get help. | Rollback can fail. |
| The Mini won’t start | Check the installer’s **Ready to install** screen. **Keep the owner and settings** may be unavailable. Stop if you need the data and cannot keep it. | **Start fresh** erases everything on the board. |
| The board stops answering during installation | Read the installer status. If nothing was written, check the data cable and USB port. If the write was incomplete, stop and check the backup and board before considering a restore. | A partial write can leave the Mini unusable. Recovery is not guaranteed. |
| The installer doesn't find the Mini | Hold BOOT, plug in the cable, release BOOT. Try another cable, many carry only power. | Nothing |
| The card is damaged | Take it out. The Mini works without it. Prepare a new one. | The card's packages, until they are copied again |

### Rules for recovery tools

1. They name the port, the chip and what will be lost, and wait for an answer.
2. They never pick a device by themselves when more than one is connected.
3. **Keep the owner and settings** is intended to replace only the program. Verify your settings afterward.
4. They never format a card.
5. They never touch fuses.

## Raspberry Pi

Keep the working card and test changes on a spare. This [source preview](../README.md#state-of-the-project) lists no bootable Pi card pack or signed Hub update package. After any attempted rollback, check the version and dashboard access.

Forgot the dashboard password? Enter an unused recovery code in “Dashboard password”, choose “Sign in” and set a new password. Dashboard recovery cannot unlock the vault or Incident Desk notebook. See the [hub recovery limits](../liferaft-pi/README.md#if-you-forget-a-password).

## The key that signs updates

Whoever builds the firmware makes a key and keeps it outside of every repository and every folder that a cloud copies. If it is lost, the Minis that trust it accept no more updates over Wi-Fi. They can still be installed over USB.
