# Area selection · Proposed native UI contract

This standalone Java model represents one draft. The UI described here is a proposal. No map data, search, persistence, connection or preparation service is included.

## Choose a place

- Use a large map above an always visible text summary. Distinguish the selected pin and radius circle from the map’s centre. Panning and zooming call only moveViewport. Offer **Return to pin** to move the camera without changing the selection.
- Start with **Choose a centre** and no draft. Never infer a location. A future ZIP or postal search must show the country and region for each candidate. Require an explicit choice before constructing a draft. A postal centre is approximate.
- Support a tap followed by **Use this point** and an equivalent labelled latitude and longitude form. Dragging is optional. If a map is unavailable, retain the form and the text summary. Read out the coordinates, radius, units and review status. Keep controls at least 48 dp square with visible focus and logical navigation order.

## Edit the radius

- Start at 10 mi, exactly 16,093.44 m. Offer miles and kilometres. Format for display only. Switching units updates setDisplayUnit without submitting the rounded text. Apply a deliberate edit in its original unit with chooseRadius. Resolve pending edits before switching units.
- Latitude accepts −90 to 90 and longitude −180 to 180 inclusive. The radius must be finite and greater than zero. The model’s upper bound is half the circumference of a sphere of radius 6,371,008 m. This geometric limit does not promise coverage or capacity.
- Disable confirmation while an edit is incomplete or invalid. Never confirm the older valid value behind invalid text. Applying a new centre or radius clears prior results. Cancelling an unapplied edit restores the current summary.

## Review each selection independently

- Own one AreaSelection and one displayed Review per draft. Call beginReview and use only its immutable area snapshot. Clear the previous summary and any partial acceptance. Pass that same Request to finishReview. A null result means discard this callback. Compute responses separately from UI rendering.
- Use explicit UNKNOWN coverage and null size for unavailable evidence. Show **Coverage unknown** or **Size unknown**. Zero bytes is distinct from missing size. A failed refresh stays unconfirmed. These are estimates, never an installation status.
- Proposed conservative rule: require known size and full coverage, or partial coverage with a separate explicit acknowledgement for that review. Block no coverage and unknowns. Call canConfirm with the displayed review. Confirm using that same token and handle rejection with **Review this area again**. A successful confirmation returns one immutable area, consumes the review and does nothing else.
- Freshness here means latest request for this exact draft. No clock or expiry interval is assumed. Call invalidateReview when source, policy or freshness changes, or a draft is discarded. On a review screen reopening, request fresh evidence if currency cannot be established. Never carry a partial acknowledgement between results or drafts.
