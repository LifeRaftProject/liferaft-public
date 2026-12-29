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
3. Wait for **Done** on the new entry. After downloading, compare the ZIP’s SHA-256 with **Checksum** on that same entry. If they differ, keep the ZIP out of use and check the download again.

A matching checksum confirms that the ZIP matches Command’s recorded copy. Review the contents and sharing rights separately. Building a package does not install software, connect a device or confirm that a guest can open the files. For a request to copy a collection to an existing device, see [managed sync recovery](MANAGED_SYNC.md).
