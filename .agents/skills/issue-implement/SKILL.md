---
name: issue-implement
description: Implement one issue locally, run focused checks and report the resulting commit to the lead.
---

# Issue implementation

The [lead](../execute-lane/SKILL.md) confirms exclusive ownership and assigns
one [fluo-issue-implementer](references/implementer.md) the absolute
`.worktrees/<branch>` path, branch, base and starting HEAD, original GitHub
issue and digest, relevant locations, commands and review floor. Check tools,
dependencies and build prerequisites first; setup is not a passed check.

For a correction, supply only substantiated, actionable findings with their
original evidence. Keep the same issue and any published branch and PR. Check
the remaining issue budget before another attempt. Missing input, uncertain
ownership and policy decisions are not implementation defects.

On return confirm the worker and its commands have stopped. Independently
inspect branch, HEAD, ancestry, clean status, complete change and check output.
Reject mismatches and unresolved failures. Reconcile against the
[current issue](../issue-preflight/SKILL.md) and send every changed HEAD,
including corrections and conflict resolutions, to [review](../review-head/SKILL.md).
An interruption goes back to the lead, not to another writer.
