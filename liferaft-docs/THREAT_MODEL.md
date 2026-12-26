# Threat model: Life Raft Mini

Written on December 24, 2026, before the firmware ran on a board. Each protection is a claim until a test shows it. The last column names the requirement behind it. Tests carry the same names where there is one.

## What is worth protecting

1. Correct emergency information. A wrong instruction can hurt somebody.
2. Availability. The Mini has to answer when nothing else does.
3. The owner's control over the device.
4. The privacy of guests, who may be anybody.
5. The owner's settings and notices.

## Who might attack or cause damage

| | Who | Can |
|---|---|---|
| A | A guest on the hotspot | Send any request, open many connections |
| B | Somebody in radio range | Listen, jam, imitate the network |
| C | Somebody with the device in hand | Press the button, take the card, connect USB |
| D | The maker of a bad package or update | Offer files to the owner |
| E | A web page open on the owner's phone | Send requests to local addresses |
| F | Nobody: power loss, worn card, full memory, mistakes | Everything breaks at the worst moment |

## Threats and answers

| ID | Who | Threat | Answer | Requirement |
|---|---|---|---|---|
| T-01 | A | Opens administration or setup pages | They aren't on the guest list, and the owner network isn't running | MINI-02, FW-04 |
| T-02 | A | Reads private packages or the card's other files | Only published packages, only files in the manifest | FW-07 |
| T-03 | A | Path tricks such as `..%2f` or `\` | Paths are decoded once and checked piece by piece | FW-04 |
| T-04 | A | Uses all connections, or downloads without end | Limits for connections, downloads, speed and time for each phone | FW-02 |
| T-05 | A | Sends broken or huge requests | Fixed buffers, strict reading, tested with random input | FW-04 |
| T-06 | A | Looks at other phones on the hotspot | Not solved. Written in the guide until a test proves isolation | FW-02 |
| T-07 | B | Guesses the hotspot password | Random by default. WPA3 where possible | FW-02 |
| T-08 | B | Runs a copycat hotspot with false information | Can't be prevented. The guest card shows what the real portal never asks | BRAND-04 |
| T-09 | C | Opens the owner network and guesses the passphrase | Growing wait times that survive restarts, entries in the log | FW-09 |
| T-10 | C | Reads or replaces the flash over USB | Not prevented without permanent fuses. Written in the guide | FW-12 |
| T-11 | C | Swaps files on the card | Files are checked against the approved manifest | FW-07 |
| T-12 | D | A package with false information or scripts | Owner approval, signature shown, no scripts, source and date shown | FW-07 |
| T-13 | D | An altered, old or wrong update | Signature, product, board and version checks, and rollback | FW-12 |
| T-14 | E | Uses the owner's open session from another page | Strict cookie, extra token, host and origin checks | FW-09 |
| T-15 | E | Points its own name at the Mini's address | Only the Mini's own names are accepted for setup and administration | FW-04 |
| T-16 | F | Power is lost while settings are saved | Two copies with a sequence number and a checksum | FW-08 |
| T-17 | F | The card is missing, damaged or pulled out | Guides live in the firmware, the state is shown, nothing is formatted | FW-06 |
| T-18 | F | An old notice looks current | Expiry times, "time unknown" when the clock isn't set | FW-15 |
| T-19 | F | The page shows invented data after a failure | No fixtures in production, a checked schema, a visible degraded state | MINI-01 |
| T-20 | F | Somebody installs over a smart home device | Existing firmware is shown, a warning and a backup come first | INST-05 |
| T-21 | A | A phone keeps wrong name answers after it leaves | Name answers are valid for 10 seconds only | FW-03 |
| T-22 | C | A previous owner keeps access after a handover | The erase removes identity and keys, and setup makes a new network key | FW-13 |
| T-23 | A | Floods the message board | Off by default, a speed limit for each phone and for all, 48 places, the owner can stop a phone or approve first | MINI-06 |
| T-24 | A | Puts scripts or markup into a message to take over another phone or the owner's page | Messages are only ever shown as text, both pages have strict content policies, tested with script-like text | MINI-06 |
| T-25 | A | Pretends to be the owner or an official, or posts false information | Names are shown as typed and said to be unchecked, notices are separate and only the owner's | MINI-06 |
| T-26 | F | A reader learns which phone wrote a message | No address is stored or sent; only the Mini's memory knows it, until a restart | MINI-06 |

## Accepted risks

T-06, T-08 and T-10 stay open. T-10 could be closed with secure boot and flash encryption, which can't be undone on a chip. That needs the owner's explicit approval, a spare board and a tested recovery.
