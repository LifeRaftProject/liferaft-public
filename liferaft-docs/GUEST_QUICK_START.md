# Join Life Raft as a guest

You need a browser and a nearby host that is sharing. Ask the host for the
**guest Wi-Fi name and guest page address**. You can leave setup to the host.

1. In Wi-Fi settings, choose the network the host named. An open network
   needs no password. If asked, use the guest Wi-Fi password.
2. If your phone says **No internet**, choose to stay connected. The local
   Wi-Fi can reach Life Raft even when other websites are unavailable.
3. Open your usual browser and type the full guest address in the address bar.
   If a small welcome window closes, follow the same step.

## Which address?

Use the address the host gives you first. If you see an owner sign-in or
setup screen, check the network and address with the host.

| Host | Where to open the guest page |
| --- | --- |
| Mini | Try `http://liferaft/`. The [current address profile](../liferaft-mini/profiles/network.json) uses `http://192.168.219.1/`. Older guest cards can show a different number. |
| [Raspberry Pi Full Hub](../liferaft-pi/README.md#open-it) | On **Life Raft Guest**, try `http://liferaft/` or `http://192.168.50.1/`. |
| [Android phone](../liferaft-server/android/README.md#first-launch-from-this-source-tree) | Use the full address shown by the host, including the port. The development example uses `:8080/`. Ask for the current address if sharing restarts. |
| [Windows PC](EDITION_COMPARISON.md#before-you-decide) | Ask the host to confirm sharing is on and give you the guest address for that network. A `localhost` address on your phone points back to your phone. |

## What can I open?

- **Mini** includes built-in guides. Extra packages need a compatible card slot
  and owner publication. The Classic profile has no card slot.
- **Full Hub** books, documents and street maps depend on what the host
  [prepared locally](../liferaft-pi/README.md#prepare-regional-resources).
- **Android and Windows** vary by build. The Android 0.1.0-dev example serves
  only a sample page. Check what the host is sharing on your version.

If the page fails, check that you are still on the guest Wi-Fi. If the page
opens but an item is missing, ask the host whether it is available. A bookmark
saves the address. You may need to rejoin the local network to use it again.
