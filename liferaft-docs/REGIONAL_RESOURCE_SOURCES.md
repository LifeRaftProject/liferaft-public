# Regional resource sources

These links are starting points for finding information in the languages and regions relevant to your deployment. They are not included downloads, a package catalog, or a list of files verified to work with Life Raft.

[Choose a source by what you want to open offline](PROVIDER_CHOICES.md) before comparing individual editions.

## Before preparing a resource

- Choose the region, language, subject and date needed. Prefer the original publisher; keep the source URL, version and date with the content.
- Check the precise item's license, any additional terms, required attribution and whether your intended use and sharing are permitted. See the [redistribution guide](LICENSING_AND_REDISTRIBUTION.md). Do not assume that a free download permits redistribution.
- Check the exact format, expected reader, file size and storage available. Try a sample on the intended deployment while offline. A readable sample is not proof that a whole collection works.
- Keep locally saved information dated. Maps and reference statistics are not live alerts, navigation assurances or a substitute for current instructions from local authorities.

## Candidate sources

| Source | What to look for | Before using it |
|---|---|---|
| [Kiwix catalog](https://get.kiwix.org/en/solutions/catalog/) | Reference and educational archives in ZIM format; select language and subject. | Verify the individual archive's rights and compatible Kiwix reader. The [Kiwix FAQ](https://get.kiwix.org/en/faq/) explains ZIM reading. |
| [FreeDict](https://freedict.org/downloads/) | Dictionary files for different language pairs and dictionary readers. | Each dictionary has its own license; see the [documentation](https://freedict.org/documentation/). A compatible dictionary reader is not established here. |
| [OpenStax textbooks](https://openstax.org/subjects) | Education references; check the listed web and PDF editions. | Current [publisher guidance](https://help.openstax.org/s/article/Licensing-information-of-OpenStax-textbooks) describes CC BY-NC-SA. Confirm the particular edition's terms and restrictions; do not assume permission for commercial distribution. PDF reader compatibility needs a separate check. |
| [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) | Generalized global raster and vector maps. | Published Natural Earth map data are described as public domain. Check relevant source notes and format; it is not a verified navigation map or a direct Life Raft street-map package. |
| [Geofabrik regional extracts](https://download.geofabrik.de/) | OpenStreetMap data by region, including raw OSM PBF. | See [OpenStreetMap terms](https://www.openstreetmap.org/copyright/en) for attribution and ODbL. Raw `.osm.pbf` files cannot open directly in the Full Hub street-map reader. |
| [Protomaps basemap documentation](https://docs.protomaps.com/basemaps/downloads) | PMTiles basemap metadata and regional extraction options. | Check the particular data and attribution terms, archive version and compression. The exact archive suitable for the Full Hub has not been verified. [Prepare and test a local street map](OFFLINE_STREET_MAPS.md). |
| [World Bank data catalog](https://datacatalog.worldbank.org/) | Country and regional development statistics. | The [summary terms](https://data.worldbank.org/summary-terms-of-use) describe a conditional CC BY 4.0 baseline, additional terms and third-party restrictions. Check each dataset or indicator, date, format and attribution. Do not assume all entries can be shared. |

## Find more local information

National and regional catalogs can help locate the original publisher. Check each dataset's own metadata and license; some entries may be restricted, incomplete or out of date. Examples of catalog starting points:

- Americas: [United States](https://data.gov/), [Canada](https://open.canada.ca/data/), [Brazil](https://www.gov.br/governodigital/pt-br/dados-abertos/portal-brasileiro-de-dados-abertos).
- Europe: [European Data Portal](https://data.europa.eu/en), [United Kingdom](https://www.data.gov.uk/).
- Asia: [India](https://data.gov.in/), [Japan](https://data.e-gov.go.jp/info/en/).
- Africa: [Statistics South Africa](https://www.statssa.gov.za/?page_id=1417) (statistical data).
- Oceania: [Australia data portal information](https://architecture.digital.gov.au/design/datagovau), [New Zealand topographic data](https://www.linz.govt.nz/products-services/data/types-linz-data/topographic-data).

For places not listed, look for the relevant government, local authority, university or public library's open-data or resource catalog. Avoid personal or restricted datasets. For local emergency instructions, prefer the relevant authority's dated publication; this page does not verify the accuracy or suitability of individual resources.

## Check the deployment

Found a resource? Follow the [regional content checklist](REGIONAL_CONTENT_CHECKLIST.md) to prepare a sample and test it offline.

- **Mini:** Built-in guides do not require a memory card. Extra content uses compatible structured packages on a memory card where supported by the matching Mini profile. The documented package format uses FAT32. The ESP32 Classic profile does not support a card slot; the XIAO ESP32-S3 Sense profile is emulator-tested, not physically qualified. Review [device compatibility](DEVICE_COMPATIBILITY.md) and the [content format](CONTENT_FORMAT.md) for allowed item kinds and file types. A file extension alone does not establish that the file will open.
  - The current Windows Installer source pauses Mini card writing and offers no package export. **Do not use a write button in an older Installer.** Use the built-in guides or, on supported hardware, follow the [phone package steps and card warning](REGIONAL_CONTENT_CHECKLIST.md#mini-with-a-card-slot).
- **Configured Full Hub:** Use **Library** → **Add your own files** or **Your own files** for supported documents and books. Prepare maps separately for the Pi. Keep real files out of the [computer demo](../liferaft-pi/README.md#try-it-on-your-computer). Use empty folders or fictional samples only. Older downloads may behave differently and saved choices can persist. Review **What Guests See**. ZIM archives require the appropriate local Kiwix server. Street maps require PMTiles v3 with a gzip-compressed index and gzip-compressed vector tiles. Raw OSM PBF and generalized map data are not direct street-map inputs.
- **Depot:** Its [package planner](../liferaft-depot/README.md) is separate from acquiring or installing content. This directory does not approve a package, establish its license or populate any device.
