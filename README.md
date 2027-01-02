# Life Raft

Open-source software for keeping information available when the internet is not. Designed for emergencies, outages, travel and community use. Created by Robel.

Run Life Raft on your own hardware. Guests can use the local Wi-Fi network and a web browser to access the guides, maps and other resources the owner has prepared and shared, without an internet connection or a Life Raft account. Available features depend on the edition and hardware. The public website provides information, setup guides and download links; its browser demo uses fictional data and does not connect visitors to one another.

**[Choose your edition](liferaft-docs/EDITION_COMPARISON.md) · [Setup and downloads](INSTALL.md) · [User guides](https://liferaft.page/docs/) · [Try the browser demo](https://liferaft.page/demo/)**

**Joining a local Life Raft as a guest?** [Open the guest quick guide](liferaft-docs/GUEST_QUICK_START.md).

| Product | Folder | What it is |
| --- | --- | --- |
| Life Raft | `liferaft-pi` | Raspberry Pi 4 hub: local library, street maps, guest page, owner dashboard, optional LoRa radio |
| Life Raft Mini | `liferaft-mini` | ESP32 hotspot with offline guides, content packages on a memory card where supported (also added from the owner's phone), the owner's notices and home page, an optional message board and its own setup |
| Life Raft Installer | `liferaft-installer` | Windows program that installs, backs up and restores a Mini |
| Life Raft Command | `liferaft-command` | Optional server for your own network that looks after several hubs |

Every hub and Mini works on its own. Command is never required.

**Choose → Set up → Prepare content → Connect offline.** Start with the [hardware guide](liferaft-docs/DEVICE_COMPATIBILITY.md), follow [installation and first start](INSTALL.md), and use the [regional content checklist](liferaft-docs/REGIONAL_CONTENT_CHECKLIST.md) before sharing resources with guests. Check [current availability and limitations](#state-of-the-project) before choosing a build.

## Explore Life Raft

**From book list to offline reading**

These web app screens show the book download and reading workflow. When **Downloads** is available in your build, check a book's size and **Source and rights** before saving it. Open the saved book in **Library**, then check a later chapter offline before relying on it.

<img src="tour/books.png" width="240" alt="Treasure Island and The Secret Garden with file sizes and Source and rights buttons"> <img src="tour/reader.png" width="222" alt="The reader showing the last chapter of Treasure Island">

*Web app screens from local testing.* [Web app](https://liferaft.page/app/) · [Compare editions](liferaft-docs/EDITION_COMPARISON.md) · [Read the guides](https://liferaft.page/docs/) · [Check downloads and requirements](INSTALL.md)

Try the [interactive browser demo](https://liferaft.page/demo/) to see the guest and owner experiences before choosing hardware.

- **Full Hub:** [prepare offline street maps](liferaft-docs/OFFLINE_STREET_MAPS.md) and [load books and learning resources](liferaft-docs/OFFLINE_LEARNING.md).
- [LoRa and Heltec details](liferaft-docs/DEVICE_COMPATIBILITY.md#relay) — check the board and radio role before choosing firmware.

**Full Hub: offline text reader** — actual local source preview with an original fictional sample book (not a deployed device).

![Full Hub source preview showing a fictional three-page book in the offline text reader](liferaft-docs/images/readme/full-hub-reader-preview.jpg)

**Full Hub: offline street maps** — actual local source preview of Utrecht using the built-in map-picture fallback, not a deployed device or interactive-renderer validation. The map shows a local place-search result and zoom and movement controls.

![Full Hub native offline map picture of Utrecht with street names, a Domplein search result, map scale and navigation controls](liferaft-docs/images/readme/full-hub-street-map-preview.jpg)

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0; regional extract from [Protomaps](https://protomaps.com/).

The two examples below show the website simulator with fictional content, not deployed devices.

| Mini: guest information | Command: optional management |
| --- | --- |
| ![Mini simulator showing guest search and sample notices](liferaft-docs/images/readme/mini-guest.png) | ![Command simulator showing a fictional fleet](liferaft-docs/images/readme/command-practice.png) |

[Compare editions](liferaft-docs/EDITION_COMPARISON.md) · [User guides](https://liferaft.page/docs/) · [Details & setup](INSTALL.md#choose-a-prerelease) · [GitHub releases and test builds](https://github.com/LifeRaftProject/liferaft-public/releases).

## Where to start

- [Install and first start](INSTALL.md): which hardware to buy and how the first start goes.
- Use the [regional content checklist](liferaft-docs/REGIONAL_CONTENT_CHECKLIST.md) to prepare resources and check what guests can open offline.
- [Build from source](BUILDING.md): how to build and test each part.
- [Supported hardware](liferaft-docs/DEVICE_COMPATIBILITY.md): what each program may be installed on, and how far it has been tried.
- [Compare editions](liferaft-docs/EDITION_COMPARISON.md): choose by documented capabilities, hardware and current limitations.
- [Architecture](liferaft-docs/ARCHITECTURE.md), [security model](liferaft-docs/SECURITY_MODEL.md) and [threat model](liferaft-docs/THREAT_MODEL.md).
- [Security policy](SECURITY.md) and [how to contribute](CONTRIBUTING.md).
- [Third-party notices](THIRD_PARTY_NOTICES.md) and [redistribution of content](liferaft-docs/LICENSING_AND_REDISTRIBUTION.md).

## State of the project

This is development software. **Android Host 0.3.0-alpha.5 · [Test build on hold](INSTALL.md#android-host).** Use fictional test files only.

Other listed test builds include experimental Classic Mini firmware, a portable Windows desktop bundle and a Command container preview. The Full Hub remains a source preview: no bootable Pi card pack or signed Hub update package is listed. Check each release's requirements and limits before installing. Much of it has only been tried with test programs and emulators, not on real devices; the [hardware page](liferaft-docs/DEVICE_COMPATIBILITY.md) says which. Life Raft does not replace emergency services. Do not rely on a development build as your only source of important information.

The hub's and the Mini's pages are in English and Spanish. Other languages are planned.

## Privacy

Nothing about anybody is built in: language, country, time zone, units, emergency numbers, passwords and integrations are chosen on your own device. Nothing is collected or sent anywhere. Keep your backups, recovery codes, private QR cards, keys and local data out of shared copies.

## License

The Life Raft source code and artwork are licensed under the [Apache License 2.0](LICENSE), see also [NOTICE](NOTICE). The license gives no right to use the Life Raft name or logo as a trademark. Third-party parts keep their own licenses, see [Third-party notices](THIRD_PARTY_NOTICES.md).

## Checking a source archive

With Node.js, `node tools/verify-source.mjs` in an unpacked source archive compares every file with the list it came with. This checks that the files are complete and unchanged. It is not a signature. A Git clone or a changed folder is not such an archive.
