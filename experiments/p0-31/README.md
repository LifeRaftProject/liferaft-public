# Mini V3 guest recovery and USB readiness

Preview 31 is a development patch. No firmware, release credentials or production installation approval are included.

If Wi-Fi drops after a reboot, select the saved guest network again and stay connected without internet. Return to your guest tab. The page checks again on focus and retries failed catalog reads after 2, 4 and 6 seconds before backing off. It never needs a new posting attempt to refresh the catalog. The phone controls Wi-Fi selection.

On the previous 0.1.4 lab build, Fire reached the portal automatically in 3.8 seconds twice. Samsung kept the saved network but needed a tap after both 92-second observation windows. Both V3 boards then accepted 0.1.5-alpha.31 by development OTA and retained open access after reset. Chrome and Edge passed simulated focus and timer recovery without posting.

The optional blank check restarts a spare device. Both configured V3 boards were refused as occupied through the JS loader and a USB serial lab bridge. Software fixtures cover blank, short read, data in the last byte, protected settings and wrong capacity. The install action repeats all checks. Existing data is never an invitation to erase. Production signing, browser USB writing and interrupted-write recovery still need qualification.

Apply Guest31.patch to the Preview 29 integrated source and Site31.patch to the Preview 30 website. With those trees in source and site, build the frontend to front. Run node test.cjs and node test.cjs msedge with Playwright and the installed browsers, then node check.mjs for the USB fixtures.
