# Wiring

**Both boards that are supported need no wiring.** Connect USB, nothing else.

## XIAO ESP32-S3 Sense

The card slot sits on the Sense part and is connected already. These are the pins the firmware uses, from Seeed's documents. They have not been checked on a real board.

| Use | Pin |
|---|---|
| Card, select | 21 |
| Card, clock | 7 |
| Card, data from the card | 8 |
| Card, data to the card | 9 |
| BOOT button | 0 |

```
 USB-C ──> XIAO ESP32-S3 ── Sense part ── memory card
               │
               └── BOOT button (on the board)
```

- Don't use pins 7, 8, 9 and 21 for anything else.
- Hold BOOT while you connect USB, and the chip's own loader starts instead of the Mini. That is how to rescue a board.
- The board has two pads for a 3.7 V lithium battery. Life Raft has not been tested with one. A wrong polarity can destroy the board and the battery can catch fire.

Sources: [Seeed, getting started](https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/), [Seeed, pins](https://wiki.seeedstudio.com/xiao_esp32s3_pin_multiplexing/), read December 24, 2026.

## Original ESP32

```
 USB ──> adapter on the board (CP210x) ── ESP32
```

The firmware uses no pin except the serial line of the USB adapter. Many boards carry this chip, and their pins differ. A card reader, button or light needs a profile for that exact board first.
