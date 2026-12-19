# Temporary cross-host issue ownership

On **each** participating clone use `lane-v4-cli.mjs require-ownership
--root . --lane <path> --issue N --authority <shared endpoint> --repository
<origin URL>` before acquisition. This selects the shared authority; it
does not write a remote ref. For plans, dispatch, managed commands and
successful writes pass `--ownership-file <path>` pointing to a protected
file in the lead root's `.omo/`: `{"hostId":"mac","tokens":{"42":"<tip>"}}`.
No token, wrong clone or wrong epoch blocks the guarded issue. Finish
existing work before switching owners. For an independent attempt, reserve
the new checkout under the original owner, then release the archived
subject and compare and acquire the newly selected branch. Only release,
not dispatch, accepts the immediately preceding subject. Old clients and clones
without this policy cannot enforce it. Do not run them concurrently.

Use this gate when more than one host (for example Mac and WSL) can resume
the same issue. An inventory, a preserved branch, a local marker, and a lane
plan are not ownership. Keep competing worktrees and lane files intact.

## Authority and prerequisites

- Operators on both hosts must agree out of band on the same **literal**
  `--authority` (an explicit SHA-1 Git HTTPS/SSH URL, or a canonical absolute
  bare Git path for fixtures). Never derive it from a Git or GitHub default.
  For a separate authority, also pass the same expected `--repository`
  identity on each command. Acquire, guard, and release require exactly one
  local `remote.origin.url` matching `--repository` (default: `--authority`).
  Standard GitHub HTTPS/SSH clone spellings normalize to the same repository
  identity; the journal binds that identity and the literal authority.
  `--repository` is never contacted, and setting it does not change `origin`.
- Prefer one dedicated bare Git authority per repository, outside the
  production service. For a shared writable sandbox on Mac and WSL, expose
  the same bare Git repository via one explicit SSH URL both can reach.
  Do not set up separate disposable authorities and treat them as one lock,
  or assume that two mount paths provide correct Git locking and the same
  literal authority. This approach does not depend on production GitHub
  accepting custom refs.
- Confirm that the chosen server supports advertising and fetching
  `refs/fluo/issue-ownership/*` and atomic pushes to that namespace, and
  restrict write access to trusted operators. The namespace must not alias
  other refs, trigger automation, or allow administrative deletion/rewrites
  during use. No server compatibility, permission, or workflow check is
  implied by the local fixture tests. Do not fall back to a branch or tag if
  the custom namespace is unavailable.
- Use stable, distinct lane-status host IDs and canonical absolute checkout
  and lane paths. Hosts need synchronized clocks. Global Git config and
  URL rewrites are disabled in this tool; SSH uses noninteractive authentication
  (e.g. an SSH agent). There is no interactive credential or authority fallback.
- A snapshot is trusted operator-supplied inventory, not a signed host
  attestation. Existing lane-status snapshots do not record origin identity.
  Verify that the capture roots on **both** hosts are from the same repository,
  include every relevant clone, and came from the intended hosts before
  comparing. The CLI rechecks the selected clone locally; it does not contact
  the other host or authenticate its capture. This is not a sandbox against
  an operator who can circumvent the gate or write arbitrary remote refs.

## Compare, acquire, guard, release

Use [lane-status snapshot](lane-status.md) on each host with explicit
`--host-id`, then make those files available to the intended owner. Replace
the example paths and issue number below. `OWN` is the absolute path to
`scripts/issue-ownership.mjs` in a trusted checkout.

```sh
node "$OWN" compare --authority "$AUTHORITY" --repository "$REPOSITORY" --issue 123 \
  --snapshot "$MAC_STATUS" --snapshot "$WSL_STATUS"

node "$OWN" acquire --authority "$AUTHORITY" --repository "$REPOSITORY" --issue 123 \
  --root "$ROOT" --lane "$LANE" --host-id "$HOST_ID" \
  --snapshot "$MAC_STATUS" --snapshot "$WSL_STATUS" \
  --comparison "$COMPARISON" --candidate "$CANDIDATE_ID" --approve

node "$OWN" guard --authority "$AUTHORITY" --repository "$REPOSITORY" --issue 123 \
  --root "$ROOT" --lane "$LANE" --host-id "$HOST_ID" --token "$TOKEN"

node "$OWN" release --authority "$AUTHORITY" --repository "$REPOSITORY" --issue 123 \
  --root "$ROOT" --lane "$LANE" --host-id "$HOST_ID" --token "$TOKEN" --approve
```

1. Review `compare.candidates`, including every `preserved` competing
   candidate. Compare does not rank candidates. Linked worktrees on the same
   host share `cloneId`; the selection also binds the individual lane path
   and branch, and the candidate ID binds its observed state. The comparison
   digest binds the supplied capture set (order does not matter) and the
   observed remote tip. Use complete captures from at least two different
   hosts, taken within the past hour. Partial, duplicate, old, and future
   captures are rejected. Dirty and uncertain alternatives are not discarded:
   they can be compared but cannot be selected. A known clean bound checkout
   or a not-yet-started candidate with no observed branch/worktree may be
   selected. Acquire must run on the selected host and match a fresh local
   rescan before it writes.
2. Supply the comparison and exactly one selectable `candidate.id` explicitly,
   even if there was only one candidate. `acquire` emits `token` only after the
   appended event is confirmed remotely. An existing active epoch cannot be
   overwritten, including by its current owner. Do not delete or reset either
   clone after selection.
3. Require a fresh guard before making an actionable plan and again immediately
   before dispatch. The guard verifies the exact active `token` and local
   origin, clone, lane and issue/branch identity. The branch head may advance
   normally after acquisition; head/contract/recovery evidence is still
   validated by the existing lane gates. An ownership token never grants
   stage, merge, publish, or cleanup authority.
4. Release only after stopping and accounting for the prior worker and any
   queued or in-flight work and recording the intended disposition of its
   candidate. `--approve` declares that the operator has made that check; the
   CLI does not inspect processes or stop a worker. Release is an append, not
   deletion. There is no timeout, automatic takeover, transfer, or release at
   lane completion. A new owner must capture/compare and explicitly acquire
   from the new tip. Retain the successful token for audit and continuation;
   if output was lost, inspect the authoritative tip and confirm it against
   the intended candidate and local guard before resuming.

`inspect --authority ... --issue ...` returns the validated tip, active
status, and selected candidate ID without requiring snapshots or creating a
remote ref. If a publish fails or the outcome cannot be confirmed, do **not**
run a stage or automatically retry the write; inspect first. A remote access,
validation, authentication, schema, or race error is not absence.

## Read-only dry run with real candidates

1. On each host, check the existing `remote.origin.url` with local Git config
   and capture `lane-status.mjs snapshot` with that host's own stable
   `--host-id`. Capture any relevant independent clone as well. Do not
   fetch, stash, reset, or change either candidate to prepare this comparison.
2. Copy the JSON captures to one machine. On that machine, create an empty
   **local scratch** bare Git repository outside the real checkouts. Use its
   canonical absolute path as `AUTHORITY` and the unchanged canonical
   production origin as `REPOSITORY`. This comparison has no network
   operations and creates no ownership ref, even in the scratch authority.
3. Run only `compare` above with the real issue number, then review the two
   candidate identities and preservation fields. `git for-each-ref` inside
   the scratch authority should still be empty. Do not run `acquire` or
   `release`. A comparison against this disposable authority is not an
   execution grant and cannot be replayed against another authority.

## Existing lane CLI integration

```js
import { assertIssueOwnership } from './issue-ownership.mjs';

const ownership = assertIssueOwnership({
  authority, // agreed explicit URL or canonical bare fixture path
  repository,// expected origin when authority is separate; otherwise optional
  root,      // absolute, canonical lane checkout root
  lanePath,  // canonical v4 JSON under root/.omo/lanes or .omo/lanes-v4
  issue,     // positive number, not a string
  hostId,    // same stable label as the selected snapshot
  token,     // exact acquisition OID
});
// { ref, tip, candidateId }
```

This synchronous guard throws when it cannot confirm ownership; treat every
throw (including I/O and unavailable authority) as a stop, not an actionable
plan, retryable implementation error, or category-worker fallback. The lane
CLI integration sets the policy declaring which paths require this gate.
Read-only inventory remains usable without ownership. Once a path requires
ownership, missing arguments must also stop it; do not enable the policy only
when a token happens to be present. Task dispatchers and mutating stage
entrypoints must enforce the same policy; a prior guard result is not a
lease on a running process.

## Persistence

The single authority ref for an issue is
`refs/fluo/issue-ownership/<issue>`. Its first event is a parentless metadata
commit with an empty tree, and later events append one parent only. It has
no ancestry in `main`, branch or tag update, candidate source content, or
lane state mutation. A normal (non-force) push checks the exact remote old
OID through its pre-push hook, and the receiver checks that OID atomically
when updating the ref. Neither the remote nor the project clone receives
any change from `inspect`, `compare`, or `guard`. Git objects and the local
pre-push hook live only in a temporary bare repository. If history is
malformed or exceeds 256 transitions, stop and investigate rather than
resetting the ref.
