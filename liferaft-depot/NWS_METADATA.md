# Offline CAP metadata acceptance

Run `python3 liferaft-depot/test_nws_cap.py -v`. This isolated test uses
fictional XML and a simulated trusted host. Nothing runs in Depot or the Hub.

The [NWS Alerts Web Service](https://www.weather.gov/documentation/services-web-alerts)
describes CAP 1.2 messages and alert indexes. Its reference notes describe
series containing all prior messages or just the previous message. An index
can help locate a message. Absence from an index does not establish a
cancellation. This fixture reads individual XML messages only.

[OASIS CAP 1.2 section 3.2](https://docs.oasis-open.org/emergency/cap/v1.2/CAP-v1.2-os.html)
defines identifier, sender, sent, msgType, references and info timing.
Keep the initial identifier as a local series key within the exact trusted
sender and jurisdiction. Updates and cancellations have their own message
IDs. Require a matching sender, identifier and sent time for each reference,
including the last accepted message. Reject conflicting reuse of an ID.
An identical replay cannot refresh the source time or original receipt.

The fixture accepts only a narrow projection with one public Actual message,
one info block, one exact UGC and explicit expiry. It supports a fixed sender,
numeric CAP time offsets and second precision. It rejects unknown fields,
complex coverage, incomplete references, future effective times, declarations
other than the supported UTF-8 header, and messages over 32 KiB. The test
limits history to 64 messages and references to 16. Full NWS products may
contain additional fields, languages, polygons and many areas. This is not
a full CAP validator or a deployment-ready feed reader.

Source issuance, effective time, expiry and authenticated host receipt are
distinct. The ten-minute age limit is a conservative fixture decision.
Active describes the latest retained message within that limit. Expired
and cancelled describe that specific information, never safety conditions.
Offline, stale, absent and unresolved observations cannot imply clearance.
A failed chain requires independent reconciliation. Unrelated messages
cannot clear that hold.

The fixture pins exact bytes, sender, jurisdiction and receipt time in a
test-only host table. XML labels and digests alone cannot authenticate a
source. A real integration would require independent source authentication,
clock and coverage checks, durable replay handling and separate rights review.
