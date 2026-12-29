# When a collection is missing on a device

**Check compatibility first.** These steps apply only to a device that checks in with Command and supports **Copy a collection**. Released Mini firmware has no Command check-in. Pi 2.0.0-beta.7 source includes optional wired check-in, still unverified on physical hardware. Check-in support alone does not establish that a device can copy collections.

Administrators and operators can request a collection for devices in their scope. Ask an administrator to change a collection or check the library files.

Start in **Devices**. Choose the device and read **Requests** before asking again. Check **Last check-in** and **Next one expected**. A sleeping device needs time to contact Command.

| Request | What to do |
| --- | --- |
| **Waiting** | Wait for the next check-in. If you chose the wrong device or collection, use **Cancel** while the request is still waiting. |
| **Handed over** | Command prepared a reply. Receipt is still uncertain. Command can offer the same request again automatically. |
| **Working on it** | The device accepted the request. Wait for its result. |
| **Done** | The device reported completion. Command cannot confirm that every file arrived. Try opening an expected file offline on the device. |
| **Failed**, **Refused** or **Too late** | Read the reason. If there was no confirmation, check the device before retrying. It may already have the files. |

## If check-ins stopped

Look under **Settings** → **For everyone** → **Door for devices**. This shows whether Command is configured for a separate device connection. **Open** alone cannot confirm that the device can reach it. **Change** edits the place name and sign-out time. If the device is overdue, check its power and local connection, then ask whoever runs Command to confirm its connection settings.

## If files are missing

1. In **Content library** → **Collections**, use **Change** to review which files belong to the collection. Close without saving if you are only reviewing it. A request uses the collection as it stands when the device asks for it. Avoid changing it while a request is open.
2. Choose **Check every file**. Reopen **Content library** and check that **Last checked** has updated. This checks Command’s copies. Repair damaged or missing files from a trusted source and check again.
3. Check which connection the device uses. For private files, use only the documented [main HTTPS connection](INTEGRATION.md#files). During an active copy request, Command can offer **Private** files in that collection to the authorized device after a compatible check-in. The separate device connection offers only files marked **Everyone**. Confirm the intended device and collection before retrying. Never change a file to **Everyone** just to fix a missing copy.
4. Compare **Content** on the device’s page with **Wanted content version** in the library. This setting only compares text. Leave it blank if you have no target. A match can persist even when files are missing.

Once the old request has ended and the issue is resolved, retry only if needed. Choose the device → **Ask it for something** → **Copy a collection**. Choose the collection and review the device before confirming. If the device says it cannot do that, check its supported features first.
