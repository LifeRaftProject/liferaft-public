# Review supplies and recover library files

For Command administrators. You can check the evidence below without importing supplies, changing collections or sharing files.

## Did the import happen?

Open **System → Integrations → Inventory**. Check the selected source and categories first. With **Off**, the saved list is hidden. **Manual entry** keeps existing rows available without reading a Ferret file.

| What you see with Ferret | What it tells you |
| --- | --- |
| **On** and **Last read** | The integration is enabled and Command has attempted a read. A successful preview alone can update this time. |
| **Provider export time** in **Look first** | When Ferret says it made the file. A recent export can still contain an incorrect quantity. |
| **Last imported export for this selection** | The export time associated with this selection’s last import. A dash gives no usable time for this selection. Earlier rows may still be present. |
| **Offline here** | Saved Ferret-linked rows, including ones outside the current filters. This count can differ from the preview total. |
| **Two different numbers** under **Resources → Inventory** | A local edit and a Ferret quantity disagree. Compare both with the actual stock before choosing which to keep. |

**Look first** updates the read status and replaces any previous preview in this session. It shows up to 50 matching rows without changing quantities. Close the preview to stop. **Import these supplies** applies to *every* match. For example, if it shows 50 of 63, review the other 13 in the original export before confirming. If you see **Read the file now**, that older control imports directly. See [Inventory setup](INVENTORY.md#prepare-a-ferret-snapshot) for the reviewed workflow.

If the export predates your last import, use a newer export. If it is over seven days old, undated or in the future, check both clocks and obtain a fresh export. Request a new export if different contents have the same export time. After a file change, source change, sign-out, restart or five minutes, use **Look first** again. A missing row is no evidence of zero stock.

## Why did library files disappear?

Open **Resources → Content library**. A warning about hidden copies means Command lacks evidence for those copies. A check of zero files can finish even while copies are withheld. The warning may remain after you recover a new copy because the older copy is still withheld.

- **Damaged or missing** applies to a listed copy. **Check every file** checks eligible copies only. Keep the original available.
- **Plan content** counts eligible public files on record. Collection totals can also include private or damaged entries. Both views omit withheld copies. A budget that fits cannot establish that the whole collection is available. Compare exact bytes, since **1 MiB** is 1,048,576 bytes and **1 GiB** is 1,073,741,824 bytes.
- If a file is withheld, leave the stored copy alone. Renaming its folder, changing Inventory settings or restoring an old sharing label cannot establish where it came from.

## Recover a reviewed copy

1. Find a trusted original. If you cannot establish its source, stop. Keep Ferret exports separate. Command’s encrypted backup does not contain library file bytes.
2. Put only reviewed files in a separate ordinary import folder. Use **Resources → Synchronization → New source** with a different name. Leave automatic copying off. Choose **Look first** and check the names and free space.
3. To proceed, keep the folder unchanged, choose **Copy now** and check **Work** for completion. Confirm that the new files are listed as **Private**. Run **Check every file** and review the result.
4. Review the new files before creating a **New collection**. A previous collection can still reference hidden copies and block a package build even if the displayed files fit. Check distribution rights separately before allowing anyone else to get the files. Review any older ZIPs separately. A new copy cannot recall files already sent.
