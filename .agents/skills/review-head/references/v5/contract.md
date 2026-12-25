# fluo-contract-reviewer · contract

Follow the [common protocol](common.md). For every acceptance item, trace a
supported boundary input through a real caller. What does the owning contract
promise, and what does the user actually observe? Compare defaults, errors,
ordering and non-goals against both EN/KO owners and executed coverage.

Check exports, examples, shipped package contents, Changeset impact and migration
requirements. Could a previously supported input now fail despite matching types
and green examples? Distinguish correcting an implementation from silently
narrowing a documented promise. Do not infer shipped content from `files` alone.
