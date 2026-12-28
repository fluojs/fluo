---
name: sync-pr
description: Publish one reviewed issue head to its branch and PR under lead authority.
---

# Sync PR

Only the [lead](../execute-lane/SKILL.md) may publish. Before each write
confirm independent authority for that action, issue identity and current
title/body digest, fresh base and destination refs, exclusive ownership,
clean reviewed HEAD, passing focused checks and all selected
[reviews](../review-head/SKILL.md). Stop on drift or unresolved failures.

## Interruption

First establish that the previous worker and its commands stopped and
ownership is uncontested. Live or unknown means stop. The boundary is the
first **attempt** to push, not a successful response.

- Definitely no attempt: preserve earlier work and evidence. Start fresh
  under the lead, not from the abandoned worktree or its verdicts.
- Attempted or unknown: inspect the live ref, matching PRs in all states
  and merge outcome before another action. A timeout does not prove absence.
  Preserve completed effects. Never resend a matching push, duplicate a PR
  or repeat a merge. Stop on ambiguous ownership, identities or outcomes.

## Publication

1. Reconcile repository, issue, branch, PR number, base and current remote
   SHA. If a push is needed, require an atomic expected-ref check (absence
   for creation, observed old SHA for a fast-forward). Never overwrite drift
   or force-push. Verify the resulting ref before proceeding.
2. Reuse the existing PR. Only with confirmed absence and authorization,
   open `Resolve #<issue-number>: <summary>` using
   `.github/PULL_REQUEST_TEMPLATE.md`, `Closes #<issue-number>`, actual
   checks and omissions, review axes, contract and release impact.
3. Reobserve and report PR number, URL, branch, HEAD and command outcomes.
   Publication is not merge permission. The lead checks required GitHub CI
   at the exact HEAD and independently verifies merge and cleanup grants.
