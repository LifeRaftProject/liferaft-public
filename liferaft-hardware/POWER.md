# Power

**Nothing here has been measured on a Life Raft Mini yet.** No page, label or text may name a runtime until the table at the end is filled.

## What the makers say

These are values of the chip or the bare module. A board uses more, because its USB adapter, its voltage regulator and its light also need power.

| | Original ESP32 | ESP32-S3 |
|---|---|---|
| Sending at full power, peak | 379 mA (module ESP32-WROOM-DA) | 340 mA |
| Listening | Not found | 95 mA (module WROOM-2) |
| Deep sleep with timer | 10 µA | 8 µA |

Seeed gives three values for the deep sleep of the Sense board: 3 mA in the shop, 44 µA in the data sheet, 33.51 µA in the wiki. They differ by almost a hundred times, so only a measurement helps.

Sources, read December 25, 2026 as search results, not page by page: [ESP32](https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf), [ESP32-WROOM-DA](https://documentation.espressif.com/esp32-wroom-da_datasheet_en.pdf), [ESP32-S3](https://documentation.espressif.com/esp32-s3_datasheet_en.pdf), [ESP32-S3-WROOM-2](https://www.espressif.com/sites/default/files/documentation/esp32-s3-wroom-2_datasheet_en.pdf), [Sense in the shop](https://www.seeedstudio.com/XIAO-ESP32S3-Sense-p-5639.html), [Sense data sheet](https://files.seeedstudio.com/Bazaar/product_pdf/113991115.pdf).

## What to expect

- The guest Wi-Fi keeps the radio on. That costs far more than anything else.
- "Balanced" lowers the radio power from 20 to 11 dBm. It saves only while the Mini sends. Listening costs the same, so the gain may be small.
- "Save power" and "Daily hours" switch the whole chip off in between. That is where real savings are.
- A development board can use some milliamperes while its chip sleeps, because the USB adapter and the regulator stay on.
- Many USB battery packs switch off when almost nothing is drawn. A sleeping Mini may then never wake up. Test every pack.

## How to measure

You need a USB meter that shows milliampere-hours. For deep sleep it is too coarse, and a multimeter with a µA range between the battery and the board is needed.

1. Write down board, version, power mode, guests, cable and battery pack.
2. Let it run for 10 minutes before you read a value.
3. Read the milliampere-hours over at least one hour. A value of one moment says little, because the radio sends in short bursts.
4. For a runtime, charge the pack fully, start the Mini, and note when the guest Wi-Fi disappears. Don't calculate it from the number printed on the pack.
5. For the switch-off test, choose "Save power" and look after three hours if the Wi-Fi still comes back.

## Results

| Test | Original ESP32 | XIAO S3 Sense |
|---|---|---|
| Starting, highest current | PENDING | PENDING |
| Guest Wi-Fi, nobody there, 1 hour | PENDING | PENDING |
| The same, balanced | PENDING | PENDING |
| One phone reading guides, 1 hour | PENDING | PENDING |
| Four phones, 1 hour | PENDING | PENDING |
| Deep sleep, whole board | PENDING | PENDING |
| Share of the USB adapter and regulator | PENDING | PENDING |
| Runtime with a named battery pack | PENDING | PENDING |
| Does the pack switch off while the Mini sleeps? | PENDING | PENDING |
| Range with full and with balanced radio power | PENDING | PENDING |
