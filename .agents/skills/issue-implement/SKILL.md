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

## Challenge the rule before editing

Skip this step for a straightforward change. When one fix can break a
competing case, the lead includes a concrete counterexample from a caller or
contract in the existing assignment. The implementer tries to disprove the
proposed rule from the opposite direction **before** choosing a patch.
Use only the relevant boundary:

| Risk | Compare |
| --- | --- |
| State and ordering | A late update to an evicted request vs. a new request reusing its ID. Which evidence distinguishes them? |
| Lifecycle and ownership | Two tokens sharing one value vs. two distinct values. Who disposes each on failure or override, and when? |
| Parsing and recovery | A comma inside a quoted value vs. a real delimiter after malformed input. Can recovery invent a candidate or lose a valid one? |

Trace both outcomes to the original issue, documented behavior or existing
callers. If the available inputs cannot distinguish required outcomes, or
policy is undecided, stop and return that example to the lead for
[clarification](../issue-preflight/SKILL.md). Otherwise proceed directly.
No extra worker, document, approval or review credit.

## Corrections and handoff

For a correction, supply only substantiated, actionable findings with their
original evidence. Keep the same issue and any published branch and PR. Check
the remaining issue budget before another attempt. Missing input, uncertain
ownership and policy decisions are not implementation defects.

When the **same cause needs a second correction**, reassess the design
before another edit. Compare the original failure, the previous fix and the
new counterexample. Multiple reviewers or examples in one round are not
multiple corrections. Match the broken rule, not just a label or symptom.

The lead supplies those cases together in the normal handoff. The implementer
identifies the failed assumption and chooses one rule that explains all
cases. Replace the approach if necessary; keep it only if the evidence
shows a narrower implementation error. Demonstrate the distinction with
focused checks, including the earlier regression. If the rule cannot be
decided, return the conflict instead of adding another exception.
This does not authorize a retry, rename a failure cause, reset counts or
override a stop. Use existing evidence and limits, not a new counter.

On return confirm the worker and its commands have stopped. Independently
inspect branch, HEAD, ancestry, clean status, complete change and check output.
Reject mismatches and unresolved failures. Reconcile against the
[current issue](../issue-preflight/SKILL.md) and send every changed HEAD,
including corrections and conflict resolutions, to [review](../review-head/SKILL.md).
An interruption goes back to the lead, not to another writer.
