# Getting onto guest Wi-Fi

Look for the guest network listed on the device or its guest card. If you see **Life Raft** without “Guest” on a Full hub, that is the private owner Wi-Fi. Leave it password protected.

| Device | Guest network | Open the guest page |
| --- | --- | --- |
| Mini 0.1.3 | Life Raft Guest unless renamed | `http://liferaft/` or `http://192.168.219.1/` |
| Full hub Pi | Life Raft Guest | `http://liferaft/` or `http://192.168.50.1/` |
| Android alpha.5 | On the sharing phone choose **Show codes to guests** | Use the second code or the complete address with the port |
| Windows Host alpha.1 | The owner starts **Share Windows Host** on a trusted private network. No hotspot is created. | Join that network separately and open the printed Guest address including its port. The Admin address remains local. |
| Command | Management software, no guest hotspot | Join the managed node instead |

If two hubs are nearby, check the guest card. Give Mini a distinct guest name in Admin so phones can tell them apart. If the phone remembers an old password, forget just that guest network and join again. Choose **Stay connected** if prompted about internet. If Wi-Fi joins but the page does not appear, type the address in the browser including `http://`. An offline hotspot does not supply internet access.

## Existing devices

- **Mini** — Join the private owner network with its setup sheet. In Admin → Wi-Fi and power → Guest Wi-Fi choose **Open for everybody nearby** and save. Choose **Open the Mini for guests**. The change applies on the next guest start. To require a password, choose **With a password**, set a new guest password and share an updated guest card.
- **Full hub** — On the owner dashboard under **Turn on guest Wi-Fi** choose **Anyone nearby, without a password**, confirm **Yes, let anyone nearby join**, select the duration and start. For restricted access, choose **People who have the password** and share the guest password. Changing an active session can disconnect visitors. Check the mode each time you start sharing.
- **Android** — The alpha.5 app uses Android’s local-only hotspot. Android supplies a name and key that can change at every start. Read the current code instead of reusing an old password. The app’s private Admin passphrase is for the owner only.

Open access means anyone nearby can join while the session is active and view shared content. Use a guest password when access should be limited. Never post a private setup or recovery sheet.

## New classic Mini setups only

After first flashing, close the flasher. For an unconfigured Mini only, the owner can download the [USB setup helper](https://liferaft.page/releases/mini-setup.html) and open it privately in desktop Chrome or Edge. The helper reads first-time Wi-Fi details locally with an explicitly selected USB port. There is no universal password. Do not share its output. An existing configured Mini should use its saved owner credentials.

Download [open guest Wi-Fi](mini-open.yaml) or [generated guest password](mini-password.yaml). These are v2 setup profiles for the original 4 MB ESP32. Both request a separate generated owner passphrase, 8 guest slots and a 120-minute session. Use advanced setup → **Import setup YAML**, review every field, store the owner details privately and finish setup. Neither file contains a credential. Existing owners can use Admin without resetting or flashing anything.

## Conexión de invitados

En Mini o Full hub, busca **Life Raft Guest** o el nombre indicado en la tarjeta de invitados. Si cambió la contraseña, olvida solo esa red y vuelve a conectarte. Elige mantener la conexión aunque no haya internet. Abre la dirección de la tabla en el navegador. En Android consulta los dos códigos actuales en el teléfono anfitrión. No compartas la clave privada de administración. Con acceso abierto, cualquier persona cercana puede ver el contenido compartido.
