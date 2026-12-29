# Read Home Assistant sensors in Command

Home Assistant is optional. Command works without it. You can ask Command to read the current state of selected entities. It cannot switch equipment or run automations through this integration.

## Start with one sensor

1. Sign in to Command as an administrator. Open **Integrations** in the sidebar. On a phone, open **Menu** first.
2. Under **Home Assistant**, choose **Change** and select **On**.
3. Enter the **Address** that the Command server can reach. Use the base address only, including the port if needed. Leave out dashboard paths, credentials and query strings.
4. Under **Things to read, one on each line**, enter one entity ID from Home Assistant. Use the ID, not its display name. Command accepts up to 30 IDs.
5. Enter the **Token** of a Home Assistant user without administrator rights. Choose **Save**. Command may ask for your Command password again.
6. Choose **Read it now**. Check the sensor name, value and any update time shown. Choose **Done** to close the results.

For example, a fictional setup might use `https://home.example.invalid:8123` and `sensor.cabin_battery`. Replace both with your own values. Keep the token out of screenshots and support messages.

## Understand the result

**On** means the integration is enabled. **Last read** records an attempt. Check for errors and inspect individual results before relying on a reading. A sensor's own update time may be older than the attempt. Opening the page does not poll Home Assistant.

| What you see | What to do |
| --- | --- |
| **Read it now** is disabled | Open **Change**, select **On** and save. |
| **Never read** | Choose **Read it now** after saving the setup. |
| Empty result | Open **Change** and check that at least one entity ID is listed. |
| **Not found** | Check that specific ID and the Home Assistant user's access. Other entries may still have values. |
| Token refused | Check the account and replace its token in **Change**. |
| No answer | Check the address and whether the Command server can reach it. A phone may be on a different network. |
| Setup changed during a read | Check the saved selection and read again. |

## Change or stop reads

To keep the saved token, leave **Address** exactly as shown and **Token** blank. Even adding a slash at the end can make Command treat it as a different address. If Command asks for a token after a small edit, reopen **Change** and leave the saved address untouched. If you meant to change servers, enter a new token for the new address.

To stop reads, clear **On** and save. Leaving the address unchanged keeps the saved token. Editing the address while turning reads off can clear it. Check **Token** before turning reads back on. If it says **None**, enter a token when you enable reads. Command never displays the token itself.
