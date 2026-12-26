#!/bin/bash
# For the day when the dashboard password and all recovery codes are gone. It shows a one-time password, and the file that
# makes the hub take it goes onto a USB drive that is named MEDIA. "Forgot the password.cmd" starts it from Windows.
#
#     tools/new-password.sh [FOLDER]
#
# With a FOLDER, the file goes there instead. Nothing else on the drive or in the folder changes. The file alone is of no use
# to anybody, because the password isn't in it.
set -euo pipefail
cd "$(dirname "$0")/.."
key=keys/updates.private name=new-password.liferaft
work=$HOME/.cache/liferaft
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="$work/target"

if [ ! -f "$key" ]; then
    echo "This computer can't help, because $key isn't here. The computer that made the hub's card has it."
    exit 1
fi

windows() { "$(command -v powershell.exe || echo /mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe)" -NoProfile -NonInteractive -Command "$1" | tr -d '\r'; }

# The hub only opens a drive with exactly this name.
if [ $# = 0 ]; then
    while :; do
        drives=$(windows "(Get-Volume | Where-Object { \$_.FileSystemLabel -ceq 'MEDIA' -and \$_.DriveLetter }).DriveLetter")
        case $(wc -w <<< "$drives") in
            1) break ;;
            0)
                echo "Plug a USB drive that is named MEDIA into this computer, and press Enter."
                echo "To give a drive that name, right-click it in File Explorer, choose Rename and type MEDIA. Its files stay."
                ;;
            *) echo "More than one drive is named MEDIA. Leave only one plugged in, and press Enter." ;;
        esac
        read -r _ || { echo "Nothing was changed."; exit 1; }
    done
fi

# The program from the last time is good enough if a new one can't be built now.
( . tools/dev/alone.sh; cargo build --offline --quiet -p liferaft ) || echo "Going on with the program from before."

made=$(mktemp -d)
trap 'rm -rf "$made"' EXIT
code=$("$work/target/debug/liferaft" new-password --key "$key" --out "$made")
if [ $# = 0 ]; then
    # Read again afterwards, because a full or write-protected drive doesn't always say so.
    if ! windows "Copy-Item -LiteralPath '$(wslpath -w "$made/$name")' -Destination '$drives:\\' -ErrorAction Stop" ||
        ! windows "Get-Content -LiteralPath '$drives:\\$name' -Raw" | cmp -s - <(cat "$made/$name" && echo); then
        echo "The file didn't get onto the drive $drives:. Is it full or write-protected? Nothing else was changed."
        exit 1
    fi
    where="the drive $drives:"
else
    cp "$made/$name" "$1/$name"
    where=$1
fi

cat <<END

Your one-time password for the dashboard:

    $code

Write it down now. It isn't kept anywhere, and it works once.

1. The file $name is on $where. Eject the drive in File Explorer, then plug it into the hub.
2. Join the private Wi-Fi and open http://liferaft/. After some seconds the page says that the one-time password works.
3. Type it there instead of your password, within a day, and choose a new password.
4. Print new recovery codes under Settings, and delete $name from the drive.
END
