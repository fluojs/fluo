---
name: retrospective-lane
description: Analyze raw issue, review and CI observations once after completion without changing execution.
---

# Lane retrospective

The [lead](../execute-lane/SKILL.md) keeps raw observations outside disposable
issue worktrees under `.omo/retros/`. Preserve unsuccessful and incomplete
returns, each review before aggregation, adjudications, original failures,
corrections and final results separately. Include issue, HEAD, agent, actual
command and log references when available. Distinguish CI run, attempt, job
and conclusion, including cancellation and timeout. Never overwrite a failure
with a later pass.

These observations are for learning, not approval or progress. Preserve issue
retry counts across sessions independently; a report cannot reset them.
After completion, give one read-only [fluo-retrospective](references/analyst.md)
the scope and evidence paths. Check the returned citations and report gaps.
Only the lead stores the report. Applying proposals needs a separate request.
