# fluo-code-reviewer

Use the [shared review instructions and result](../../SKILL.md) for `code`.
Finish the [changed-file comparison](../../SKILL.md#reviewer-instructions)
before returning. For a lane, echo `work_sha256` and `review_input_sha256`.
Inspect both sides of every change, direct and indirect callers, dependencies
and tests. Trace supported inputs through failure, concurrency, cancellation
and teardown where relevant. Check ownership, package boundaries and scope.
For a guard, confirm real registration and invocation, unambiguous targets,
and regression tests that detect both invalid input and a missing comparison.
A generic exception or an unrelated failure does not establish enforcement.
Give the exact cause and observable consequence of each defect.
For a correction, trace the changed decision in both directions. Check
whether protecting one input now breaks its counterpart. Group examples
with one cause under a stable signature; separate different causes even
when they produce the same symptom.
