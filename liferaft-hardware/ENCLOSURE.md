# Printed case for the Mini

**Requirements only. There is no model yet, because the boards have not been measured.**

## Printer

Any printer with a 0.4 mm nozzle that prints PETG or ASA. The case is small and needs no large build plate.

## What the case must do

1. Leave the USB plug free, including the thick part of the cable's plug.
2. Leave the memory card reachable without opening the case, on the board that has a slot.
3. Reach BOOT and RESET from outside with a pin or a printed lever. They must not be pressed by accident in a bag.
4. Keep metal, batteries and screws away from the antenna. Walls there are plastic only, without carbon fiber.
5. Let warm air out at the top and in at the bottom. Don't let rain in from above when it hangs on a wall.
6. Hold the board without glue, with posts or clips made for its measured holes.
7. Have two holes or a loop for hanging it up.
8. Have a flat place of at least 90 × 40 mm for the public label.
9. Show the variant on the inside: board, case version, date. No name, no password and no serial number.
10. Print without supports and fit together without tools, if that is possible.

PETG is the first choice. ASA stands the sun better. PLA gets soft in a hot car.

## Variants

| Name | For | State |
|---|---|---|
| Mini Classic | The original ESP32 board | Needs the exact model and measurements |
| Mini S3 | XIAO ESP32-S3 Sense | Seeed names 21 × 17.8 × 15 mm with the Sense part. Measure before drawing. |

A battery is not part of either variant. A case with a lithium cell needs its own safety review.

## Measure first

Use a caliper and write down tenths of a millimeter.

| Part | Mini Classic | Mini S3 |
|---|---|---|
| Board, length × width × thickness | | |
| Highest part above the board | | |
| Highest part below the board, pins included | | |
| USB socket: width × height, distance to the board's edges | | |
| Plug of the cable: width × height | | |
| Holes: distance and diameter | | |
| BOOT and RESET: position | | |
| Antenna: position and length | | |
| Card slot: position, and how far the card sticks out | | |

These become the named values at the top of a parametric model, so one design fits both boards. The wall is 2 mm and the gap around the board 0.3 mm to begin with. Print a thin test frame before the whole case.
