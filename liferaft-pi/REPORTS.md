# Everyday activities and local reports

Guests can open **Everyday activities** on the Full Hub home page. Reading, a fractions exercise, a map-reading question and a household checklist work without scripts. Links follow the existing Hub catalog, map guide and offline pack. Browser bookmarks point back to the hub. They do not copy a page for use away from it.

**Local notices** remains the public board. The source, time observed, posting time and display deadline have different meanings. Urgent notices still appear first. Reopen the page to see additions and removals. A missing or expired post says nothing about conditions outside the hub.

## Optional review before writing a notice

On the owner’s **Local notices** page, expand **Review a service or weather snapshot**. Select one prepared UTF-8 JSON file up to 64 KiB. The browser reads it locally. It does not upload, publish, remember or refresh the file. Closing the panel clears the review. Reopen a file to recompute age using the device clock. Check the device time first.

A file is a claim by its author. Review the original source separately. The panel does not authenticate issuers, contact services, evaluate danger, detect local connectivity or provide live warnings. No information from the file fills the post form. To share a manually reviewed summary, enter the intended public information in the existing notice form. Use a source such as `[Service] Example desk` or `[Weather] Example desk` to label its topic on the guest board. Include uncertainty, location and source time in the message. The board does not retain an expired notice as a public archive.

## File examples

These are fictional historical examples. Times are integer milliseconds since the Unix epoch in UTC. Each file covers one component or one area. Prepare data separately. Raw provider feeds and raw CAP documents are not supported.

```json
{
  "schema": "liferaft-report-v1",
  "type": "service",
  "enabled": true,
  "component": "Paper Link",
  "maxAge": 3600000,
  "feeds": {
    "Example desk": {
      "prior": {
        "component": "Paper Link", "source": "Example desk",
        "status": "limited", "incident": "resolved",
        "reportedAt": 1704067200000, "retrievedAt": 1704067260000
      },
      "latest": {"kind": "failed", "at": 1704067320000}
    }
  }
}
```

Service display is off unless enabled is true. Up to 12 source names identify separate reports. Supply the previous report in prior when available. For a successful retrieval use latest with kind set to received and a report object with the same fields as prior. Status values are normal, limited, interrupted and unknown. Incident values are ongoing, resolved and unknown. Resolving one incident does not establish service recovery. An optional expiresAt sets a deadline. The default stale threshold is one hour. Only recent received reports inform the summary. A failed retrieval keeps a supplied previous report and never advances its timestamp.

```json
{
  "schema": "liferaft-report-v1",
  "type": "weather",
  "area": "Paper Bay",
  "coverage": "partial",
  "retrievedAt": 1704068100000,
  "maxAge": 900000,
  "messages": [
    {"sender": "Example desk", "identifier": "a", "sent": 1704067200000,
     "kind": "Alert", "refs": [], "summary": "Exercise only", "expiresAt": 1704069000000},
    {"sender": "Example desk", "identifier": "b", "sent": 1704067800000,
     "kind": "Cancel", "refs": [{"sender": "Example desk", "identifier": "a", "sent": 1704067200000}],
     "summary": "Exercise cancellation"}
  ]
}
```

Coverage describes the supplied query only (complete, partial or unknown). Set failedAt to record a later failed attempt. No retrieval time or age limit means unknown freshness. Supply up to 64 messages with 16 references each. Names and summaries are at most 96 UTF-16 code units. Keep sender, identifier and sent together. Do not round timestamps or combine different source contexts. Optional effectiveAt and expiresAt describe the report period.

Alert, Update and Cancel are historical message types. References describe explicit relationships only. A cancellation does not close other messages based on a matching place, headline or identifier alone. Missing references, including products with exceptional flood-warning behavior, do not justify guessing a relationship. Never infer an all-clear. See the [NWS alerts documentation](https://www.weather.gov/documentation/services-web-alerts) and [CAP guide](https://www.weather.gov/media/alert/CAP_v12_guide_03-07-2017.pdf) for source terminology.

Run the local fixtures from liferaft-pi with `node --test tests/service-report.test.mjs tests/report-review.test.cjs`.
