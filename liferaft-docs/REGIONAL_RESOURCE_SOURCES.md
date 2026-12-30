# Regional resource sources

Start with one place and one task. [Choose what you want to open](PROVIDER_CHOICES.md)
and check the reader before downloading. Automatic regional downloads remain
a proposal. Choosing a place or searching a catalog does not transfer files.

## Before preparing a resource

1. **Check coverage.** [Find the local publisher](#find-more-local-information).
   Record the area, subject, language, edition, source URL and source date.
   A recent download can contain old information.
2. **Check rights.** Confirm permission to copy and to share separately.
   Keep the license, credits and required notices. A free or DRM-free file
   can still restrict redistribution. If copying rights are unclear, stop.
   If guest sharing is unclear, keep the file out of the guest library.
   See the [redistribution guide](LICENSING_AND_REDISTRIBUTION.md).
3. **Check the copy.** [Check space on both devices](CONTENT_STORAGE.md)
   before saving an authorized file while online. [Compare its byte count
   and SHA-256](MANUAL_RESOURCE_PREPARATION.md#check-the-copy) with trusted
   values for that edition. Stop on a mismatch. Without a trusted checksum,
   treat the file as unverified.

## Candidate sources

### Books and lessons

- [Project Gutenberg](OFFLINE_LEARNING.md#find-a-book-by-subject-or-genre).
  The [local catalog](../liferaft-depot/BOOKS.md) supplies metadata. Check
  the translation, illustrations and terms where you will share the book.
  US public-domain status may differ elsewhere. Choose a permitted PDF or
  EPUB if available. Guests need a compatible reading app for EPUB.
- [OpenStax textbooks](https://openstax.org/subjects). Check the exact PDF and
  [publisher guidance](https://help.openstax.org/s/article/Licensing-information-of-OpenStax-textbooks).
  If CC BY-NC-SA applies, give credit, use it only for noncommercial
  purposes under that license and share adaptations under the same terms.
  Check exceptions for third-party figures. Open a page with diagrams.
- [NASA’s International Space Station Activity Book](https://www.nasa.gov/stem-content/international-space-station-activity-book/)
  is listed for grades K–4 and 5–8 (April 18, 2023, PDF, 2.5 MB).
  Keep this as a link until you check [NASA’s usage guidance](https://www.nasa.gov/nasa-brand-center/images-and-media/),
  confirm rights for the exact file and third-party material, check branding
  and credit requirements, and test the PDF offline in your reader.
- [Khan Academy through Kolibri](OFFLINE_LEARNING.md#practice-with-khan-academy-in-a-separate-player).
  Check the channel and lesson terms. If offered and permitted, import
  a small topic in Kolibri and test a video and exercise offline there.
  The Hub file picker cannot import a Kolibri channel or KA Lite course.
- [FreeDict](https://freedict.org/downloads/). Each dictionary has its own license.
  Check its [documentation](https://freedict.org/documentation/) and reader.
  Life Raft has no verified reader for these files.

### Wikipedia and medical references

Choose a dated Wikipedia `.zim` from the [Kiwix catalog](https://get.kiwix.org/en/solutions/catalog/).
Check the subject, language, included images and rights for each archive.
For a [WikiProject Med reference](LEARNING_RESOURCE_CHECK.md#choose-the-reader-first),
look for a separate ZIM edition if available. An Android app cannot replace it.
Use medical material for general reference only. It cannot replace qualified care.

On a configured Full Hub, a local [Kiwix reader](https://get.kiwix.org/en/faq/)
must be running. In **Books and Wikipedia**, open an article and follow an
internal link. Check the edition date even if the title opens.

### Street maps and reference maps

- For interactive streets, use the [Protomaps basemap documentation](https://docs.protomaps.com/basemaps/downloads)
  to select an authorized regional extract. Check the extract’s terms and display the required
  OpenStreetMap credits. The Full Hub expects PMTiles v3
  with gzip internal compression and gzip-compressed MVT vector tiles.
  For street search, check that maximum zoom is at least 12 and that
  the place index covers your area.
  [Prepare the map separately](OFFLINE_STREET_MAPS.md). Check street detail
  and search independently. Neither check establishes navigation accuracy.
- [Geofabrik regional extracts](https://download.geofabrik.de/) in raw `.osm.pbf`
  require conversion outside the Hub. Check [OpenStreetMap terms](https://www.openstreetmap.org/copyright/en),
  visible contributor credits, ODbL obligations and additional source terms.
  Never bulk-download public OpenStreetMap tiles.
- [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) describes its
  generalized map data as public domain. Check the source notes. Its raster
  and vector data cannot go straight into the Hub street-map reader.

## Find more local information

- **United States.** Start with [Data.gov](https://data.gov/) and check the
  issuing city, county or state. For example, keep [New York City and
  Arlington County, Virginia](REGIONAL_EMERGENCY_SOURCES.md#united-states)
  separate. An evacuation zone and a facility list answer different questions.
- **Europe.** Search the [European Data Portal](https://data.europa.eu/en) or
  [United Kingdom catalog](https://www.data.gov.uk/). Check the national or
  municipal publisher’s terms and geographic boundaries. For example,
  [French facility listings](REGIONAL_EMERGENCY_SOURCES.md#europe) can
  include closed sites. Exclude those entries. Credit the FINESS source
  and last update date under Open Licence 2.0. A listing cannot confirm
  current availability.
- **Other regions.** Look for government, university and public library
  catalogs. Examples include [Canada](https://open.canada.ca/data/),
  [Brazil](https://www.gov.br/governodigital/pt-br/dados-abertos/portal-brasileiro-de-dados-abertos),
  [India](https://data.gov.in/), [Japan](https://data.e-gov.go.jp/info/en/),
  [Statistics South Africa](https://www.statssa.gov.za/?page_id=1417),
  [Australia](https://architecture.digital.gov.au/design/datagovau) and
  [New Zealand topographic data](https://www.linz.govt.nz/products-services/data/types-linz-data/topographic-data).
- **Worldwide statistics.** The [World Bank data catalog](https://datacatalog.worldbank.org/)
  has [conditional CC BY 4.0 terms](https://data.worldbank.org/summary-terms-of-use).
  Check each indicator’s date, attribution and third-party restrictions.

Exclude personal and restricted records. [Date each saved copy](REGIONAL_EMERGENCY_SOURCES.md#how-to-label-a-saved-copy).
Offline references cannot establish live conditions. Check current local
authority instructions separately.

## Check the deployment

Follow the [regional content checklist](REGIONAL_CONTENT_CHECKLIST.md).

### Mini

Built-in guides need no card. The Classic ESP32 profile has no card slot.
The XIAO ESP32-S3 Sense profile has emulator evidence only. Check
[device compatibility](DEVICE_COMPATIBILITY.md) and use a complete
[compatible package](CONTENT_FORMAT.md) on supported FAT32 cards.
A file extension alone cannot confirm compatibility.

The current Windows Installer source pauses Mini card writing and offers
no package export. **Do not use a write button in an older Installer.**
On a supported model, review the [phone package steps and card warning](REGIONAL_CONTENT_CHECKLIST.md#mini-with-a-card-slot)
before deciding whether to publish.

### Configured Full Hub

Keep real files out of the [computer demo](../liferaft-pi/README.md#try-it-on-your-computer).
Use empty folders or fictional samples only. Older downloads may behave
differently and saved choices can persist.

Use **Library** → **Add your own files** or **Your own files** for supported
documents and books. Prepare street maps separately for the Pi.

For a [configured Hub upload](WHERE_TO_LOAD_CONTENT.md#full-hub-where-owner-uploads-are-available),
check that the new file is **private**. If authorized, review all selections
in **What Guests See** and choose **Save what guests see**. [Test as a
guest without internet](GUEST_OFFLINE_CHECK.md). One readable sample
does not verify the whole collection.

### Depot

The [package planner](../liferaft-depot/README.md) does not acquire or
install content. A plan cannot establish licensing or approval.
