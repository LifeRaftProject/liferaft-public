# Regional emergency information sources

Use this directory to check **who covers a selected area** and what a saved
copy can tell you. These are candidate sources. No entry grants Life Raft
access, confirms a download or establishes current conditions.

- **Link only** opens an official page online. No offline reuse is assumed.
- **API** means a documented read interface. No integration is approved here.
- **Hold** means a requirement remains unresolved. Do not copy or publish
  material with unknown rights. Check the exact edition and credit its source.

## Check coverage for each area

Start with US sources. Wider international coverage is planned. The
European and global links below are leads to check individually.
A worldwide event feed cannot confirm local services.

For example, keep these fictional areas separate.

- **North Bay** — A county bulletin dated 6 May expired on 7 May.
  A copy saved on 8 May is still expired.
- **South Ridge** — A facility list covers only the eastern district.
  Its source date is unknown. Mark the west **coverage unknown** and
  each facility’s opening status **unconfirmed**.

## United States

Choose New York City and Arlington County, Virginia independently. Neither
is a default. A nearby point or overlapping radius cannot establish which
authority covers a location.

| Area and authority | What the source describes | Freshness and access |
| --- | --- | --- |
| [USAGov state emergency management agencies](https://www.usa.gov/state-emergency-management) | Official directory of state and selected territory agency websites. Select the jurisdiction, then confirm the responsible local authority separately. | Link only. No structured API or update interval stated; verify the link and record the review date. |
| NYC Emergency Management · [Hurricane evacuation centers](https://data.cityofnewyork.us/Public-Safety/Hurricane-Evacuation-Centers/p5md-weyf) | Processing locations for people seeking shelter. No evidence of opening or available beds. | SODA API `p5md-weyf`. Check revision and incident instructions separately. |
| NYC Emergency Management · [Hurricane evacuation zones](https://data.cityofnewyork.us/City-Government/Hurricane-Evacuation-Zones/epne-qv9x) | Storm surge planning boundaries. A zone is never itself an evacuation order. | SODA API `epne-qv9x`. Record the boundary version. For both NYC datasets review the [city open data policy](https://opendata.cityofnewyork.us/open-data-law/) and applicable terms before reuse. |
| [Notify NYC](https://a858-nycnotify.nyc.gov/notifynyc/Home/FAQ) | Official city notices and subscription information. | Link only. Check the issuing authority and message time online. |
| [Arlington County facility points](https://arlgis.arlingtonva.us/arcgis/rest/services/Open_Data/od_County_Facility_Points/FeatureServer/0) | County facilities. Do not classify them as shelters. | Hold at layer `/FeatureServer/0`. Schema, rates, refresh schedule and redistribution rights remain unverified. |
| [Arlington Alert](https://www.arlingtonva.us/Government/Public-Safety/Arlington-Alert) | Official county alert service. | Link only. Check the latest county notice online. |
| [National Weather Service](https://www.weather.gov/documentation/services-web-alerts) | CAP weather alerts by state or forecast zone. Check affected areas within the selected region. | API. Redistribution encouraged under service guidance. Respect the 30-second minimum polling interval. Process updates, cancellations and expiry. |
| [FEMA OpenShelters](https://gis.fema.gov/arcgis/rest/services/NSS/OpenShelters/MapServer) | Reported US shelter snapshot. Confirm admission and capacity independently. | ArcGIS API. Morning Red Cross sync, then checks for database changes every 20 minutes. Neither guarantees a recent report. Hold reuse pending source terms. |
| [CMS Hospital General Information](https://data.cms.gov/provider-data/dataset/xubh-q36u) | Medicare-registered hospital directory. No evidence of current services or beds. | [Catalog API](https://data.cms.gov/provider-data/docs). Check release date and reuse terms for the exact dataset. |

## Europe

| Area and authority | What the source describes | Freshness and access |
| --- | --- | --- |
| [EU 112](https://digital-strategy.ec.europa.eu/en/policies/112) · [France civil protection](https://www.securite-civile.interieur.gouv.fr/actualites/actualites/journee-internationale-du-112-numero-gratuit-accessible-partout-en-europe) · [Germany BBK](https://www.bbk.bund.de/EN/Prepare-for-disasters/Recommendations/Other-dangerous-situations/Behavior-explosion/behavior-explosion.html) | 112 is free from fixed and mobile phones across the EU. Verify national alternatives and countries outside the EU separately. | Link only. Date each human review. The Hub cannot place calls. |
| [France FINESS Structures](https://www.data.gouv.fr/datasets/finess-structures-1) | Health and social directory. Select relevant geographic facilities and exclude closed entries. No real-time availability. | Daily JSON. [Open Licence 2.0](https://www.data.gouv.fr/pages/legal/licences/etalab-2-0) requires source and last update date. |
| [Helsinki civil defence](https://turvallisuus.hel.fi/en/making-the-city-safe/emergency-preparedness/civil-defence/) · [public shelters](https://palvelukartta.hel.fi/en/service/815) | Municipal locations only. A shared facility may have restricted access. | Link only. Activation, occupancy, feed rights and update interval unknown. |
| [MeteoAlarm](https://api.meteoalarm.org/) · participating European services | Weather warnings. A bounding box indicates possible overlap. Check the original CAP area, issuer and validity. | [Public gateway](https://api.meteogate.eu/warnings/) and [EDR API](https://api.meteoalarm.org/edr/v1/faq?f=html). REST has a documented 10-minute delay. Direct redistribution access needs approval and a token. Check [dataset terms](https://meteogate.eu/faq/) and CC BY 4.0 attribution per warning. Hold pending clearance. |

## Wider coverage

| Authority | Scope and limits | Freshness and access |
| --- | --- | --- |
| [USGS earthquakes](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php) | Worldwide reported events. No local damage assessment. | GeoJSON feeds refresh every minute. Keep event ID, event time and latest revision. [Credit USGS and check third-party rights](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits). |
| [Copernicus EMS](https://mapping.emergency.copernicus.eu/about/how-to-harvest-cems-mapping-data/emergency-response-data/) | Public rapid mapping activations worldwide. Event context only. | JSON API. Separate event, imagery and product dates. Exclude restricted layers and follow [product terms](https://mapping.emergency.copernicus.eu/terms-and-conditions/) and [citation rules](https://mapping.emergency.copernicus.eu/about/citation-guidelines/). |
| [UN OCHA HDX](https://hdx-hapi.readthedocs.io/en/latest/) | Aggregate humanitarian indicators. Coverage varies by country, topic and administrative level. | [HAPI](https://hdx-hapi.readthedocs.io/en/latest/getting-started/) requires an app identifier. Record reporting period and source update. Check [each dataset’s license](https://docs.humdata.org/about/data-licenses) and sensitivity before use. |
| [OpenStreetMap community data](https://wiki.openstreetmap.org/wiki/Amenity) | Separate reference layer. Hospitals and pharmacies may be incomplete. Generic shelters can be weather cover. | Record extract date. Credit © OpenStreetMap contributors, retain [ODbL terms](https://www.openstreetmap.org/copyright) and review database share-alike duties. [No offline prefetch of public tiles](https://operations.osmfoundation.org/policies/tiles/). |

## How to label a saved copy

Keep each area and source separate. Show the source date, last successful
check, time zone and expiry when supplied. A failed refresh never advances
the last successful check. Exclude personal records and sensitive locations.

- **No verified source for this area.** Local conditions are unknown.
- **Partial coverage.** List the places or categories covered and the gaps.
- **Saved copy only.** Offline information may have changed. Never label it live.
- **Validity unknown.** Use when the clock or warning validity is uncertain.
  Expired, cancelled and superseded warnings belong outside current notices.

Missing or stale information never establishes that there is no danger.
