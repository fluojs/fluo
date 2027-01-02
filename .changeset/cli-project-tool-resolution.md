---
"@fluojs/cli": patch
---

Resolve `fluo test` and Node `fluo build` tools from the nearest project, including declared workspace hoists and Yarn PnP dependencies. Run the installed entries from the project root and report missing declarations, missing installations and version mismatches instead of running another app's tools.
