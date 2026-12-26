# fluo-verification-reviewer · verification

Follow the [common protocol](common.md). Match required checks to commands,
runtime, collected and executed IDs, actual exits and assertion lines. Which
defect would turn each relevant assertion red? Check skips, lost shards,
cleanup and whether warm artifacts hide a cold build or execution failure.

Derive a supported counterexample not supplied by the implementer. Trace its
reachability, expected and actual outcomes, and whether the tests would detect
the difference. Explain fully covered cases rather than inventing defects.
Separate manual tracing from execution, and a missing transfer from an actual
coverage gap. A green summary is not evidence for an unrun test.
