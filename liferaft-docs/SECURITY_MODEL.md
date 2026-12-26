# Security model

The rules for every product, then what each of them does about it.

## Rules for every product

- Nothing is allowed unless a rule allows it.
- The device decides, never the page. Hiding a button is not protection.
- New content is private until the owner publishes it.
- Every installation makes its own identity, keys and passwords.
- No developer access, no shared password, no activation, no telemetry.
- Diagnostics never contain passwords, keys, network names, notice texts or board messages.
- Established cryptography only: mbedTLS on the Mini, the platform's library elsewhere.

## Life Raft Mini

### Who can do what

| Person | Reaches | Can do |
|---|---|---|
| Guest | The guest hotspot | Read published information. When the owner turns on the message board: post, reply and report. Nothing else. |
| Owner without sign-in | The owner network, after touching the device or with its key | See the sign-in page |
| Owner signed in | The owner network | Everything in the administration |
| Somebody with the board and a cable | USB | Read or replace the whole flash. See "What it doesn't protect". |

The Mini has no household or operator role. Those belong to the Pi and Command.

### Two networks that never run together

| | Guest hotspot | Owner network |
|---|---|---|
| Name | Life Raft Guest, or the owner's choice | Life Raft Owner plus four characters |
| Password | On by default, chosen by the owner, or open | Always, 16 random characters for each device |
| Runs | In normal use | After a 10 second button hold, by USB, or when the Mini has no owner |
| Ends | Never by itself in emergency mode | After 15 minutes without a signed-in owner |
| Serves | Guest files and the public API | Guest files, and either setup or administration |

Both use WPA2 with WPA3 where the phone supports it. There is no route to any other network, because the Mini never joins one.

### Files and addresses

Each file and each API address belongs to exactly one surface: `guest`, `setup` or `admin`. The build makes the lists from `liferaft-mini/frontend/tools/surfaces.json`. The device picks the surface from the network that is running and whether it has an owner. Anything that isn't on the active list answers 404, with the same text whether it exists or not.

### Setup

1. A new Mini starts only the owner network. Its key appears on the USB port and in the installer. Knowing it is the proof of possession.
2. The owner chooses a passphrase of at least 12 characters and the hotspot settings.
3. The Mini stores them, reads them back, and only then reports success with a recovery code, shown once.
4. Setup closes for good. Only an erase opens it again.
5. The owner network gets a new key at the end of setup, so whoever handed the Mini over doesn't keep a working one.

### Sign-in

- The passphrase is stored as PBKDF2-HMAC-SHA256 with a random salt. The number of rounds is set for about half a second on the device and never goes below 60,000.
- A session is a random 256-bit value in a cookie that scripts can't read and that other sites can't send. The Mini keeps only its hash, in memory. A restart ends all sessions.
- 15 minutes without use or 4 hours in total end a session. Up to three can exist.
- Every change needs a second token in a header, the right host name and the right origin.
- After three wrong tries the Mini waits: 5 seconds, then doubling to 5 minutes. The wait survives a restart.
- Erasing, installing an update, changing the passphrase and making a new recovery code ask for the passphrase again.

The cookie can't carry the "secure" mark, because the Mini has no HTTPS. A self-signed certificate would teach people to click through warnings, and guests must never install one. The owner network's own encryption protects this traffic.

### Requests

Fixed limits for headers, address length, body size and number of connections. JSON is read by a strict reader with fixed memory. Paths are checked piece by piece, so `..`, backslashes and hidden names never reach the card. The guest pages get a content policy that allows only the Mini itself.

### Message board

The board is the only thing a guest can write, and it starts off.

- Everything a guest types is shown with the page's own text functions, never as HTML. Control characters are refused.
- Posting needs the own header, host and origin, so another web page can't post through a guest's phone.
- Fixed limits for size, number, age and speed keep the memory and the flash from filling. See `DEVICE_PROTOCOL.md`.
- Names are whatever people type. The page says so, and says that nothing reaches emergency services.
- No phone address is stored or shown. The guest's phone keeps only the name it chose, never messages.
- The owner can approve messages first, hide, delete, empty the board, stop a phone until the next restart, and turn the board off.

### Notices and the home page

Only the signed-in owner writes them. They are plain text and fixed choices, shown with the page's own text functions, and no markup, style or script from the owner is run. Guests get a notice only between its start and end, and learn a featured package's ID only while that package is published.

### Content packages

- A package has a manifest with the size and SHA-256 of every file. Files that aren't in it don't exist for the Mini.
- Publishing checks every file first and stores the manifest's SHA-256 with the approval. A changed package is private again.
- A valid publisher signature is shown to the owner. It doesn't replace the owner's approval.
- Package pages run in a browser sandbox without scripts, so they can't use the owner's session.
- Only the signed-in owner can delete a package from the card or look inside one that isn't public, and only on the owner network. The page shows what is inside as plain text.
- Deleting removes the files. It does not overwrite them, so a card must not be given away with the thought that deleted files are gone.
- A `.lrpack` upload is accepted only from the signed-in owner on the owner network, with the request token, like every change. Its names follow the same rules as on the card, it is written to a folder of its own, and nothing from it is listed or served until every file has been read back and matched its SHA-256. A wrong signature refuses the upload. Some of the card always stays free, and nothing in a package is ever run.

### Updates

- Two application slots. The new one is written, checked and tried. If it doesn't prove itself within its first start, the old one returns.
- The image needs a valid RSA-3072 signature from the publisher, the right product and board, and a higher version.
- Only the owner can start an update. The Mini never looks for one.

### Log

The Mini keeps the last 64 security events: sign-in, wrong tries, changes, publishing, updates and resets. No contents, no passwords. Only the owner can read it.

### Lost passphrase

| What is left | What happens |
|---|---|
| Recovery code | The owner sets a new passphrase and gets a new code. Nothing is lost. |
| Neither passphrase nor code | Nobody can open the administration, not even the people who made Life Raft. The Mini can be erased and set up again over USB. Hotspot settings, notices and approvals are lost. Files on the card stay. |

There is no master password, on purpose.

### What it doesn't protect

- **A thief with a cable.** Without the chip's permanent fuses, flash can be read and replaced. The hotspot password and notices can be read. The passphrase is stored only as a slow hash. Don't use the same passphrase elsewhere.
- **The card.** It is an ordinary card. Anybody who takes it out can read it. Never put private documents on a Mini card.
- **Guests seeing each other.** Isolation between phones on the hotspot isn't proven on this chip.
- **Radio jamming or a copycat hotspot.** Anybody can start a network with the same name. The portal never asks a guest for a password or personal data, and the guest card says so.

## Life Raft on the Raspberry Pi

The hub follows the same rules. What it does about them is in its README and in the comments of its source.

## Life Raft Command

Optional. It runs on the owner's own computer or server, and every Life Raft works without it.

- The first person with the private code from its window becomes the owner. There is no default account.
- Devices call Command, never the other way. Each one signs what it says with its own key, and it joins only with a code that the owner made.
- People open it over HTTPS as soon as it is reachable from another computer.
- Home Assistant and other sources are off until the owner enters them. They are only read. Their secrets are encrypted and never shown again.
- A package for somebody else is built from nothing, and it is searched for the owner's data before it is finished.
