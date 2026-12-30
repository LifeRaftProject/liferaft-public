# Who can see the shopping list?

A Life Raft guest cannot open Command’s inventory. Inventory entries are excluded from guest pages and new packages. Keep exports out of ordinary library folders. **Household** is a signed-in Command role that can see inventory details, including places and notes. Keep printed lists private too.

| Command role | View and print | Add, change or delete |
| --- | --- | --- |
| Household | Yes | No |
| Operator or Administrator | Yes | Yes |
| Support | No | No |

## Choose how to keep stock

An administrator can open **System → Integrations → Inventory → Change**. Command may ask for the password again.

- **Manual entry** is the default on a new installation. Enter supplies in **Resources → Inventory**.
- **Off** hides the saved list and stops inventory edits, printing and Ferret reads. Inventory stays in the menu so an administrator can find the way back to Integrations. Turning it on again restores access to the records. Encrypted backups still include them.
- **Ferret** adds a local file import. Choose the categories to import, one per line, or clear the list and select **Import all Ferret categories instead of a list**. Filters apply to future imports. Switching sources does not clear old rows.

## Prepare a Ferret snapshot

1. On the computer running Command, put the export at `ferret/inventory.json` under the configured import folder. By default this is `import/ferret/inventory.json` inside Command’s data folder. If you set `LR_COMMAND_IMPORT`, use that folder instead. Use a regular file and a real folder, without symbolic links. The **ferret** folder and its subfolders are reserved for inventory. Keep general library sources in separate folders. Use ordinary files without hard links. Check any earlier copies and packages separately. Turning Inventory off cannot recall them.
2. Use UTF-8 JSON, at most 5 MiB and 5,000 items. Give each item a stable, unique ID, a name and a nonnegative quantity. The number `1` and the string `"1"` count as the same ID, even across categories. Leave out personal details, passwords and tokens.
3. In Integrations choose **Look first**. Check the export time, categories and quantities. Review the total. The preview shows the first 50 matching rows at most. **Import these supplies** applies to all matching rows, including those beyond the preview. Confirm in the same signed-in session within five minutes. If the file or settings change, use **Look first** again.

Example shape with a fictional date. Use the actual time of export.

```json
{
  "exported_at": "2026-12-28T09:00:00Z",
  "items": [
    {"id": "water-1", "name": "Water", "category": "water", "quantity": 4, "unit": "L"}
  ]
}
```

A newly selected Ferret source needs an export time within the last seven days. Include the time zone. If the time is unknown, in the future, older than the last import or unchanged despite different file contents, check both clocks and request a new export. Copying the file again does not update its export time. If you see **Read the file now**, the older Ferret settings are still in use. That button imports directly without requiring a preview and can accept old or undated files. Save an explicit Ferret choice under **Inventory source** to require preview and time checks. After that change, the older button and settings request cannot bypass review.

If the file is missing or rejected, the last imported supplies remain available while Inventory is on. A missing row does not mean zero. If a quantity differs from a local edit, review **Two different numbers** before choosing which value to keep.

Command only reads this file. It does not connect to a live Ferret service, send inventory to a Hub or publish a guest list.

## If library files disappear after upgrading

Older imports lack a reliable record of the original folder. Command keeps the copies on disk, pauses scheduled copying for those sources and leaves unverified files out of library listings, checks and collection manifests. A package that includes one cannot be built. Renaming a folder or switching Inventory off will not clear this restriction.

1. Review the originals and put only the intended library files in a separate folder outside `ferret`. Leave that folder unchanged during copying.
2. In **Synchronization**, choose **New source** and give it a different name. Choose **Look first**, review the files and space, then **Copy now**. Wait for the job to finish.
3. Check the new private copies before adding them to a collection. Review rights and sharing again. Old approvals and collection links do not carry over.

Inspect existing ZIPs separately before sharing. This upgrade does not revoke access to previously generated packages or recall copies already sent.

## Find a supply

Open **Resources** → **Inventory**. In **Find a supply**, enter part of a name, kind or place, then move out of the search box. Notes are excluded from the search.

- **No supplies yet.** The inventory is empty. An operator or administrator can choose **New supply**.
- **No supply fits this search.** Supplies exist. Clear the search and move out of the box to see them again.
- **New supply** is missing. Check the role beside your name. A household member can ask an operator or administrator to record a change.

## Before printing

**Print a shopping list** covers the whole inventory, even when a search hides some rows. The warning count also covers the whole inventory. Review the print preview before handing the list to someone else.

The list includes supplies below their minimum, already expired or expiring within 60 days. If no supply qualifies, the button is dimmed. A low supply shows the amount needed to reach its minimum. If it also expires soon, check **Good until** in the table for the date.
