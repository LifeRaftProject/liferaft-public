# Life Raft Mini · Preview 32

## Check in without a name

With safety check-ins enabled, choose **I’m OK · send without a name**. The owner receives an OK labeled Anonymous and a blank note. This skips saved names and notes and uses a separate random token for the current page. Repeating it after reloading can add another entry. It never clears a prior named help request. The network may still identify the device. For help, use the existing name or nickname flow.

## What passed

- Two V3 lab units updated from 0.1.5-alpha.31 to 0.1.5-alpha.32 with open guest access intact. The second booted its prior version after the uploader disconnected at 192 KiB. The full retry passed. This was an OTA upload, not a USB power-loss trial.
- Samsung and Fire fetched matching guest scripts and English and Spanish guides over Wi-Fi. Both submitted the no-name payload via HTTP and were denied access to owner records. Synthetic records were cleared. Fire reconnected in 4.8 seconds. Samsung selected a different network during the test and required tapping the saved Mini network.
- Chrome and Edge simulations confirmed a named help request survives a separate unnamed OK. Guest recovery did not resubmit posts. Mobile and desktop simulator checks detected no off-origin, write or device requests in tested paths.
- The public offline installer rejected the development package. A separate test-only HTML fixture with an ephemeral key and matching alpha version accepted it and rejected altered files, wrong board, mixed version, invalid offset and bad signature. No USB write was attempted.

## Reproduce

Use the Preview 31 integrated source as source/ and apply Guest32.patch from that root. Build the frontend to front/. Run node test.cjs and node test.cjs msedge with Playwright. The lab-only package-test.cjs expects four local development segments in review/ and the Preview 31 website in ../p031/site. The simulator test verify.cjs uses that same site. Run these in an isolated directory. The package test generates a temporary local fixture.

The local unsigned application SHA-256 was aad84564f45306635e617172af527f1932ae8605a49dc6af56f5659ae1be5720. check-v3.py is an offline review helper for the alpha only. Independent review, production signing, browser USB flashing and interrupted USB recovery remain open. No firmware or keys are distributed.
