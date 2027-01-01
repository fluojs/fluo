# fluo-verification-reviewer

Use the [shared review instructions and result](../../SKILL.md) for `verification`.
Finish the [changed-file comparison](../../SKILL.md#reviewer-instructions)
before returning. For a lane, echo `work_sha256` and `review_input_sha256`.
Match executed commands, environment, exits, logs and assertions to the
actual HEAD and issue criteria. Check negative paths, deterministic teardown,
preserved cases after conflicts and whether tests fail for the right reason.
Separate baseline failures, manual traces and executed regressions.
For changed decisions derive an independent supported counterexample beyond
fixtures, or explain complete coverage. Trace reachability, expected and
actual outcome and coverage in `evidence`. Identify a specific missing test
or inadequate assertion, not merely a low count. Never infer a pass from
unrun checks. Match the same input, event sequence and observation point.
Show which assertion would distinguish the two outcomes. A log from a
different phase is not evidence of a product defect. Check the Node selection
against the diff. Distinguish missing direct evidence from an additional
suite scheduled after review. Do not attest to its result in advance.
Match the original sources to this HEAD and work, not just their expected
output. Put analysis in `evidence[].acceptance`. Follow the shared
[live correction rules](../../SKILL.md#live-correction) for any reissue.
