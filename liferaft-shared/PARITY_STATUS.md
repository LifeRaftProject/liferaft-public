# Feature parity tracker

Status reflects the reviewed local source, not a public release. A listed
upstream application is a potential integration, not a shipped service.
Review upstream official documentation before publishing comparisons.

| Capability | Reference project | Life Raft status | Evidence or next step |
| --- | --- | --- | --- |
| Captive portal and local resources | IIAB | Implemented, simulated | Dedicated Pi/Mini code; verify phones |
| Kiwix and books | IIAB, NOMAD | Partial | Pi reader existing; catalog integration pending |
| Regional maps | IIAB, NOMAD | Partial | Existing Pi map; region provider and SD delivery pending |
| Education, Kolibri, Moodle, Sugarizer | IIAB, NOMAD | Planned | Library agent and isolated adapters |
| Media downloads and radio | IIAB | Partial | Pi media/radio modules; hardware acceptance pending |
| Local publishing, wiki, files, e-mail, voice | IIAB | Planned/partial | Community message board existing; adapters pending |
| Printing and programming tools | IIAB | Partial | Pi printing needs evidence; optional server apps planned |
| Service catalog / Supply Depot | NOMAD | Partial, simulated | Signed metadata and planner tests; no install endpoint |
| AI search, models, document answers | NOMAD | Partial, simulated | Deterministic source search; model integrations pending |
| Data tools and notes | NOMAD | Partial | Existing incident notes; data tool adapters planned |
| Hardware benchmark, updates | NOMAD | Partial | Device updates exist; comparable measurement pending |
| Web setup and configuration | Both | Partial, simulated | Installer YAML tests; real hardware workflow pending |
| Offline emergency coordination | Life Raft | Partial, simulated | Existing check-ins, notes, notices; mesh acceptance pending |
| ESP32 with microSD | Life Raft | Partial, simulated | Firmware development; physical board pending |
| Fleet administration | Life Raft | Partial, simulated | Existing Command; deployment pending |
| Regional language packs | Life Raft | Planned | Metadata contract and language provider pending |
| Spare Android phone hosting | Life Raft | Partial, uncompiled | Native source prototype; no APK or physical validation |

No claim of full parity or medical validation. Physical testing must record
board, build, conditions and observed result with personal identifiers
removed. No runtime guarantees without measured load.
