# Life Raft Mini · Preview 34

## Rejoining a Mini

If your phone moves to another network, open Wi-Fi settings and select the saved Mini network. Stay connected without internet. Return to the guest tab or open http://192.168.219.1/ on the standard Mini network. Keep your existing saved network unless the Mini’s password or access mode changed.

On a Samsung running Android 13, Auto reconnect was already enabled. During a Mini restart it lost the association and selected another network about eight seconds after reset. Selecting the saved Mini restored the portal. Fire reached the portal automatically in about four seconds. These observations describe these two devices only.

The guest patch listens for connection changes even when Android stays online. It combines bursts of events, skips hidden pages, limits retry time after failure and checks again on return. It only refreshes the public catalog. It cannot change the phone’s preferred Wi-Fi network. Desktop Chrome and Edge tests coalesced twenty events into one application fetch with no check-in replay. The test backend can see multiple transport retries when it drops a socket.

## Installer and recovery

The public installer still requires the publisher-signed V3 0.1.4 package. No firmware or signing material is included. Use the [release checklist](RELEASE.md) for the separate review and assembly tools. The helper accepts a reviewed, externally signed package, checks its distribution signature and compares every segment against the approved inputs. It does not sign files or grant release approval.

A disposable 8 MB V3 with only the first 64 KiB of the application staged and no bootloader was correctly refused. After an explicit technician erase, the JavaScript installer engine checked all 8 MiB, wrote and verified the application, partition table, OTA metadata and bootloader in that order. A separate tool verified the static segments. The board booted fresh and returned to open guest access with Wi-Fi mesh enabled. This drill used a development 0.1.5-alpha.33 package, an isolated matching version check, an ephemeral distribution test key and a USB serial bridge. It simulated an interrupted image. It did not physically cut power or use a browser USB chooser.

Chrome and Edge exercised the hosted modules locally and the offline installer file. Both original paths rejected the development package. Separate test fixtures accepted the matching test signature and rejected altered data, wrong board, version, offset and invalid signature. The web test also verifies that replacing the selection clears permission to write. Physical browser USB selection and production installation remain open.

## Reproduction

Apply Guest34.patch after Preview 33 and rebuild the frontend into front/. Use the previous source under source/, the Preview 31 website under ../p031/site and the four local alpha.34 lab segments under review/. Run node test.cjs, node mobile.cjs, node web.cjs and node package-test.cjs with chrome or msedge as the first argument. mobile.cjs takes 320 or 390 as the second argument. Use an isolated folder and synthetic credentials.

For the packaging test use Python with cryptography and run test_assembly.py with a separate 0.1.4 lab review fixture and a trusted espsecure executable. The fixture contains development.json, test-public.pem and the four segments. This test creates a temporary signing identity in memory and never exports a ZIP. Never use test fixtures for release approval.
