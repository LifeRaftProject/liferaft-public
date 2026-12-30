# Which Life Raft fits your plans?

**Joining as a guest?** [Open the guest quick guide](GUEST_QUICK_START.md).

**Mini** is the small hotspot for an offline guide library. **Life Raft (Full Hub)** is the Raspberry Pi source preview for a larger local library, maps and media. **Command** is an optional server for managing hubs on your own network; Mini and Full Hub are designed to work without it. Installer is a separate Windows setup tool, not another hub.

The table describes current documented features and limits, not fully qualified releases. Optional features depend on hardware, content and configuration. “Not established” means this comparison does not identify support for that use. See [published prereleases](https://github.com/LifeRaftProject/liferaft-public/releases) and [device compatibility](DEVICE_COMPATIBILITY.md) before choosing hardware or relying on a feature.

| Capability or choice | Mini | Full Hub (Life Raft) | Command |
|---|---|---|---|
| Intended role | Compact offline resource hotspot | Larger local information hub | Optional multi-hub management server |
| Current status | Experimental Classic firmware prerelease; XIAO ESP32-S3 Sense profile emulator-tested, not physically qualified | Raspberry Pi 4 source preview; no listed bootable Pi card pack or signed Hub update package | Alpha; container preview listed; live pairing unverified |
| Access | Guest page on the Mini's hotspot; separate initial setup and admin pages | Documented guest Wi-Fi and private dashboard; PC preview uses local pages with simulated Wi-Fi and radio | Local server interface on your own network; documented Windows start opens a same-PC address |
| Offline reference | Built-in guides; compatible packages on supported card-slot profiles | Locally prepared documents and archives; appropriate local Kiwix server for ZIM archives | Content and device status management described; independent guest library not established |
| Maps | Package image maps documented | Source-preview street-map reader: PMTiles v3, gzip-compressed index and gzip-compressed vector tiles | Map file inventory described; no interactive map viewer documented |
| Music and video | Downloads and image maps documented; guest media playback not established here | Supported audio/video formats documented; playback subject to device limits and unavailable in power-saving mode | Guest media playback not established |
| Guest notices and local messages | Owner notices/home page and optional message board documented | Guest page and owner dashboard documented; optional LoRa features depend on hardware and configuration | Screens show server data; does not itself transmit radio messages |
| Additional content | Compatible structured packages where the Mini profile supports a card; FAT32 package format | Compatible local document, archive and map folders; optional readers and text preparation | Local content library management documented, not automatic verified delivery to hubs |
| Hardware to check | ESP32 Classic revision and flash profile, or XIAO ESP32-S3 Sense profile; Classic profile has no supported card slot | Raspberry Pi 4; source-preview PC requirements and initial dependency download | PC source start requires Node.js 22.13 or newer; separate container preview |
| Device management and optional integrations | Local setup/admin; released Mini firmware does not provide Command check-in | Local dashboard; optional wired check-in described in Pi source, physical pairing unverified | Optional management and integration screens described; live device pairing and integrations require their own verification |

## Before you decide

**Android Host 0.3.0-alpha.5 · Test build on hold.** Use fictional test files only.
If a sharing change fails to save, stop guest hosting. Restarting alone
does not confirm privacy. [Read the guest visibility warning](../liferaft-server/android/README.md#guest-visibility-in-android-host-030-alpha5).

- Repurposing a PC? The [portable Windows x64 preview](https://github.com/LifeRaftProject/liferaft-public/releases/tag/desktop-v0.1.0-alpha.1) has checksums but is not code-signed and does not include a bootable Pi card image.
- Need a small offline guide hotspot? Read the [Mini hardware profiles](DEVICE_COMPATIBILITY.md#life-raft-mini) and [content package format](CONTENT_FORMAT.md). Additional content does not work the same way on both profiles.
- Need documents, archives, maps or media? Read the [Full Hub source preview](../liferaft-pi/README.md), [regional preparation](../liferaft-pi/README.md#prepare-regional-resources) and [candidate resource sources](REGIONAL_RESOURCE_SOURCES.md). Test a compatible local sample offline on the intended setup. The source preview is not a released bootable Pi card.
- Need to look after several hubs? Read [Command's current status and limitations](../liferaft-command/README.md) and the [documented screen scope](../liferaft-command/docs/SCREENS.md). It is not required for a standalone Mini or hub. Do not assume released firmware supports check-in.
- Preparing a Mini? [Installer](../liferaft-installer/README.md) documents Windows 10/11 setup, backup and restore with a data-capable USB connection. Check the exact profile and package requirements; the Installer is not the device people browse during an outage.

Once you choose an edition, use the [regional content checklist](REGIONAL_CONTENT_CHECKLIST.md) to check file formats and storage before downloading.

These are development projects, not a guarantee of emergency communications, support, or local service availability. The informational public website is separate from a deployment; it does not provide emergency assistance. Do not rely on a development build as your only source of important information.
