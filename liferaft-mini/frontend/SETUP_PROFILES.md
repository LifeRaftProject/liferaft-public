# Mini setup profiles

A setup profile is a small YAML file with the settings of a Life Raft Mini.
Use it to set up several Minis the same way, or to write the settings before
you have the board. It never holds a password.

## Use one

1. Connect to the Mini's private owner Wi-Fi and open the setup page.
2. Open **Import setup YAML**, then choose your file or paste its contents.
3. If the profile names secrets, open your secrets file too.
4. Press **Review imported settings**, check the normal setup steps and finish.

Nothing is saved until the last step. The files are read by your phone or PC
and are not sent anywhere else. Creating or importing a profile never flashes
a board.

For the quickest setup press **Use secure defaults**: the Mini makes a new
owner passphrase and guest password. Save the owner passphrase before you go on.

## Make one

- **Life Raft Installer:** choose *Create a reusable setup profile*. Start from
  a preset, pick the board and download the file. It can also open an earlier
  profile and tells you what is wrong with it.
- **A Mini that is set up:** on the owner page, *Security*, choose *Save setup
  file*. The file holds that Mini's guest settings, region and power mode.
- **By hand:** start from the example below.

## The format (version 2)

```yaml
schema_version: 2
device:
  hardware: auto            # auto, xiao-esp32s3-sense or esp32-classic-4mb
owner:
  password_mode: generate   # or: password: !secret owner_passphrase
guest:
  ssid: "Community Hub"     # leave out to use the Mini's suggestion
  access: password          # password or open
  password_mode: generate   # or: password: !secret guest_password
  max_guests: 4             # 1 to 10
  session_minutes: 60       # 0 to 1440, 0 is no limit
region:
  country: null             # two capital letters
  emergency_number: null    # 2 to 6 digits, "000" keeps its zeros
power_mode: EMERGENCY       # EMERGENCY, CONSERVATION or TRAVEL
```

Only `schema_version` is required. With nothing else, both passwords are made
on the Mini.

`EMERGENCY` keeps the guest Wi-Fi on. `CONSERVATION` turns it on for part of
each hour. `TRAVEL` starts it for 30 minutes at a press of the button; a board
without a button starts it when it is plugged in.

## Your own passwords

Name them in the profile and keep the values in a separate secrets file:

```yaml
schema_version: 2
owner:
  password: !secret owner_passphrase
guest:
  password: !secret guest_password
```

```yaml
# liferaft-secrets.yaml - private, never share it
owner_passphrase: "your own long passphrase"     # 12 characters or more
guest_password: "another one"                    # 8 to 63 characters
```

A password written into a profile is refused.

## What is checked

The file may only use groups with two spaces per level, `name: value`, comments
and `!secret name`. Lists, anchors and aliases are refused, and so is any name
the first setup does not know. A profile for one board is refused on another.
The messages name the line and the setting.

Check a file on a PC without a Mini:

```powershell
node liferaft-shared/tools/check-profile.js liferaft-mini.yaml --secrets liferaft-secrets.yaml --board esp32-classic-4mb
```

## Older profiles

Version 1 files (`password_mode: custom` with `secret_ref`) still work. The
installer saves them as version 2, and so does:

```powershell
node liferaft-shared/tools/check-profile.js old.yaml --upgrade new.yaml
```

## Not in a profile

The Mini names and protects its owner Wi-Fi itself. The radio channel, notices
and content are set on the owner page after setup. A profile cannot change a
Mini that already has an owner.

## ESPHome

The format uses `!secret` the way ESPHome does, but it is not an ESPHome
configuration. The Mini runs its own firmware, built with ESP-IDF. It was not
rewritten for ESPHome, because that would lose its signed updates, the split
between owner and guests, and the card content.
