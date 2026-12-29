# First steps with Command on Windows

You can keep a supply list and make a backup on one computer without internet or a connected Life Raft. Have the Command folder and Node.js 22.13 or newer on the computer before going offline.

## Open Command

1. In the Command folder, double-click `Run-Command.cmd`. Leave the window open and keep its private code to yourself.
2. On the same computer, open `http://127.0.0.1:4317/` in your browser. If the window shows a different address, use that one.
3. If you see **Sign in**, use your existing account. For **Create the owner account**, enter the private code from the window, choose a name and type a password of at least 15 characters twice.
4. If recovery codes appear, print them or write them down before choosing **Done**. Keep them somewhere private. Each works once through **I forgot my password**.

If the page won't open, check that the Command window is still running and that the address matches. On a narrow screen, choose **Menu** to see the sidebar.

## Make a shopping list

Open **Inventory** → **New supply**. Enter a **Name** and **Kind**, then fill in **How much**, **Unit** and **Never less than**. Choose **Save**.

For example, with 2 rolls of tape and a minimum of 4, the row shows **Low**. **Print a shopping list** includes the 2 missing rolls. The button stays dimmed when nothing is low, expired or due to expire within 60 days.

## Keep a backup

Open **Backups and recovery** → **Make a backup**. Choose a passphrase of at least 12 characters and select **Make it**. Keep the passphrase separately. You need it to open the backup.

Look for **Opens** beside the new file. With the default Windows setup, paste `%USERPROFILE%\.liferaft-command\backups` into File Explorer's address bar. Copy the matching `.lrbackup` file to another drive. Keep separate copies of your library files because the backup excludes them.

Choose **Sign out** when you finish.
