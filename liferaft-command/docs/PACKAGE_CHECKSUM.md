# Check a Command ZIP before sharing it

**Done** records a successful build. The ZIP can change or disappear later. Even a file with the expected size can have different contents.

1. In **Clean and gift packages**, find the completed entry by its note, product and time. Expand **Checksum**. Use the checksum from that exact entry, even if another package has the same filename.
2. Wait for the download to finish. Open a terminal in the folder containing the downloaded ZIP. Run the command for your system, replacing `life-raft-gift.zip` with the exact filename on your computer. Keep the file local.
3. Compare all 64 characters of the SHA-256 result with **Checksum**. Uppercase and lowercase letters are equivalent.

| System | Command |
| --- | --- |
| Windows PowerShell | `(Get-FileHash -Algorithm SHA256 -LiteralPath '.\life-raft-gift.zip').Hash` |
| macOS | `shasum -a 256 "./life-raft-gift.zip"` |
| Linux | `sha256sum "./life-raft-gift.zip"` |

## If the file is missing or the checksum differs

Do not open or share the questionable copy. Check the filename and package entry first. If the download stopped, try again from the same completed entry. If the file remains unavailable or the mismatch persists, review the original files and make a new package with a distinctive note. Compare the new ZIP with the new entry’s checksum.

**Check every file** in **Content library** checks the library files separately. A matching ZIP checksum confirms a match with the recorded build. It cannot establish that the contents are safe, licensed for sharing or usable on another device.
