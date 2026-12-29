# Can I rely on this Home Assistant reading?

**Last read** tells you when Command last tried to read your selection. It can advance even if the attempt failed or the list was empty. **On** means reads are enabled.

As a Command administrator, open **Integrations** → **Home Assistant** → **Read it now**. Check the value and time beside each sensor. That time comes from Home Assistant’s last update for the entity. It can be older than the time you pressed the button.

For example, if you check at 10:00 and the battery shows 71% with an update at 08:00, treat 71% as the earlier report. If you need the charge level now, check the battery directly.

| What you see | What to do |
| --- | --- |
| A value without a time | Its age is unknown. Check the sensor in Home Assistant. |
| `unavailable` or `unknown` | There is no usable value. Check the sensor connection and try again. A displayed `0` is a separate value. |
| **Not found** | Check that entity’s ID and access in Home Assistant. Other sensors can still return values. |
| No rows | Open **Change** and check **Things to read, one on each line**. An empty selection requests no sensors. |
| **Never read** after saving | Saving resets the last attempt shown. Choose **Read it now** to check the saved selection. |

If a read fails, Command does not fill in the results with previous values. Check the connection from the computer running Command, then choose **Read it now** again. A retry asks for the selected entities again. A sensor may still report the same old update time.

See [Home Assistant setup](HOME_ASSISTANT.md) for address and account settings.
