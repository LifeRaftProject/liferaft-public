# Recover a clean or gift package

As a Command administrator, open **Clean and gift packages** and find the request under **Packages**. Check the note, time and status together.

| Status | Next step |
| --- | --- |
| **Interrupted** | Make a new package. An interrupted entry can still show **Download** and **Checksum** if Command saved the file before it stopped. Use the new completed entry instead. |
| **Not made** | Read the reason before trying again. If a file changed, run **Check every file** in **Content library** and review the source. If private information was found, leave that material out. |
| **Done** | Command finished building a local ZIP. If your browser stopped downloading, start **Download** again from that completed entry. |

## Make a fresh copy

1. Review the collection. Include only files you have permission to share. Leave private files out. If two files have the same path, choose a collection with distinct paths.
2. Choose **Make a clean package**. Check the product and **Extra files**. Give the retry a distinctive note so you can tell it apart from the earlier request.
3. Wait for **Done** on the new entry. Choose **Download** and [check the ZIP’s SHA-256](PACKAGE_CHECKSUM.md) against **Checksum** on that entry.
4. If you copy the ZIP to removable storage, check the copy on that storage against the same checksum before handing it over. If either check fails, stop and use the [recovery steps for a missing or mismatched ZIP](PACKAGE_CHECKSUM.md#if-the-file-is-missing-or-the-checksum-differs).

A match confirms the bytes of the recorded build. Review the contents and sharing rights again before handoff. Making a file private later leaves earlier ZIPs unchanged.

**Download** saves a ZIP locally. It does not install software or send a collection to a managed device. For a compatible device, see [managed sync recovery](MANAGED_SYNC.md). Under **Devices → Requests**, **Done** means the device reported completion. Check guest access separately by opening the intended files offline in guest view and confirming private material stays hidden.
