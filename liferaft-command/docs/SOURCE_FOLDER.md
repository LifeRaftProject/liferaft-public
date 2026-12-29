# Choose a source folder in Command

**Enter a named subfolder.** Even if the Folder label says you can leave it blank, Command rejects an empty value. A failed blank edit leaves the previous source settings in place, including any automatic copying schedule.

1. Choose an existing folder inside the Command server’s import folder. Check its contents, including nested folders, for files you want to keep out of the library.
2. As an administrator, open **Content library → Copy files in → New source**. For an existing source, choose **Change**.
3. If the import folder contains a subfolder called `reference`, enter `Reference` for **Name** and `reference` for **Folder**. Name is a display label. Folder is the path relative to the import folder.
4. For a manual preview, leave **Copy new files by itself** off and save. Choose **Look first**. Review the counts, space and warnings. **Show names** lists up to 200 entries per group.
5. Close the preview if anything looks wrong. **Copy now** starts a copy.

If you see `invalid_path` after leaving Folder blank, enter the subfolder name. For `folder_unavailable`, check the spelling and confirm the folder exists on the server and Command can read it.
