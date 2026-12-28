# fluo-verification-reviewer

Use the [shared review instructions and result](../../SKILL.md) for `verification`.
Match executed commands, environment, exits, logs and assertions to the
actual HEAD and issue criteria. Check negative paths, deterministic teardown,
preserved cases after conflicts and whether tests fail for the right reason.
Separate baseline failures, manual traces and executed regressions.
For changed decisions derive an independent supported counterexample beyond
fixtures, or explain complete coverage. Trace reachability, expected and
actual outcome and coverage in `evidence`. Identify a specific missing test
or inadequate assertion, not merely a low count. Never infer a pass from
unrun checks. Optional full local CI comes after review.
