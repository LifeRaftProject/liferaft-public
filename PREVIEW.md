# Life Raft · Mini recovery practice preview 12

In [Mini Admin](https://liferaft.page/demo/#mini/admin), choose Security to save a practice copy. Change the fictional guest Wi-Fi name, return to Security and restore the copy. Generate a replacement recovery code or use Update to see a damaged sample rejected. These exercises use the released frontend with simulator-only file handling. No real files, devices, credentials or firmware are needed. Reset or reload clears the session.

Try the [setup exercise](https://liferaft.page/demo/#mini/setup) for an open guest YAML example in advanced setup. The [proposed Quick Setup](https://liferaft.page/demo/?review=1#mini/setup) starts with open guest access and offers a password. The released 0.1.3 Quick Setup still starts protected.

## Connecting a device

[Existing-device help](liferaft-preview/GUEST-WIFI.md) · [Open profile](https://raw.githubusercontent.com/LifeRaftProject/liferaft-public/p0-preview.12/liferaft-preview/mini-open.yaml) · [Protected profile](https://raw.githubusercontent.com/LifeRaftProject/liferaft-public/p0-preview.12/liferaft-preview/mini-password.yaml)

Anyone nearby can see guest content while open. Keep Admin and owner Wi-Fi protected. Android supplies its own hotspot name and key.

## Source and limits

This includes [preview 11](https://github.com/LifeRaftProject/liferaft-public/releases/tag/p0-preview.11) and earlier previews. See [offline tools](liferaft-preview/OFFLINE.md), [package review](liferaft-depot/README.md), [guide references](liferaft-intelligence/README.md) and [build instructions](BUILDING.md).

Use the [named Mini 0.1.3 source asset](https://github.com/LifeRaftProject/liferaft-public/releases/download/mini-0.1.3/LifeRaft-Mini-0.1.3-source.zip) for liferaft-preview/mini.patch. The older Mini tree in this distribution predates the asset. The website patch is relative to its original baseline. Do not replace newer live release listings with it.

To inspect the demo locally, serve liferaft-preview/public on loopback and open /demo/. Website simulations are separate from the device patch. This release contains no new signed firmware, APK, Pi image or installer. CYD tests cover input and navigation only. No physical installation or live integration is implied.
