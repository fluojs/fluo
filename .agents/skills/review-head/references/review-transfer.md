# Bounded complete review transfer

The existing `review <review-input.json>` invocation needs no new arguments.
Small results retain exactly `status:"prepared",kind:"review-input",common,
reviewers` and require no decoder. If its actual pretty-printed UTF-8 output
would exceed 49,999 bytes or 1,500 lines, the CLI instead returns
`{status:"prepared",kind:"review-transfer",artifact_root,transfer,reviewers}`.
Each reviewer entry retains its registered `reviewer`/`dispatch` and the
identical `transfer`. Pass that object and the absolute artifact root unchanged
to every selected axis, together with the captured exact-head identity.
API callers may use `prepareReviewTransfer(input)` for the same selection;
`prepareReviewInput(input)` keeps its original in-memory result.

`transfer` has exactly `version:1`, `manifest:{path,bytes,sha256}`,
`prepared:{bytes,sha256}`, and `binding:{issue,head_sha,tree_sha,
contract_sha256,policy_sha256,axes}`. Preserve the lead-provided transfer as the
authentication anchor; never regenerate its digests from suspect files.
Contract and effective policy identities stay distinct. The manifest is itself
authenticated by its external byte length and SHA-256. It contains `version`,
the identical `binding` and `prepared`, `limits`, `total_bytes`, and the complete
ordered `units` inventory. Each entry has `index`, UTF-8 assembly `offset`,
`content_bytes`, `lines`, and `reference:{path,bytes,sha256}`. Each referenced
compact JSON unit has exactly `{version:1,index,offset,text}`. Concatenate
decoded `text` strings in inventory order to reconstruct the authenticated
wire JSON. This is either the original prepared result (including every
repeated reviewer input) or the lossless `pinned-caller-lines-v1` representation
below. No summary, omitted command, or changed meaning is permitted.

Every manifest, unit, dispatch envelope and reader output is at most 49,999
actual UTF-8 bytes and 1,500 lines, including JSON escaping and wrappers.
Stored units and manifests use compact JSON with one line. A fragment contains
at most 16,000 UTF-8 content bytes and never splits a Unicode code point.
The complete wire serialization is at most 2,097,152 bytes, with at most
132 units; manifest plus all unit file bytes must not exceed 8,388,608.
These version 1 limits are fixed, not caller overrides. Exceeding any limit
blocks the whole transfer; a partial directory is never successful input.
Files live in `artifact_root/review-transfer-<prepared-sha256>/`.

Before consuming any unit or judging the implementation, authenticate and
validate the entire manifest and every unit, then the assembled byte length,
SHA-256 and reconstructed binding/common inputs. `readReviewTransfer(root,
transfer)` performs this check and returns the original prepared object for
programmatic consumers. For bounded tool reads, supply exactly
`{version:1,stage:"review-read",artifact_root,transfer,index}` to:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs review-read <reader-input.json>
```

`index:null` returns the authenticated manifest; each integer index returns its
authenticated unit. Every call validates the complete transfer before emitting
any stdout. Read every index in order without clipping, decode each JSON `text`,
and consume the complete reconstructed common/readable_index; a manifest alone
is not review evidence. All three axes consume the same bytes. Retain full
underlying diff, receipts, packed inventory and raw streams beside the transfer.

### Oversized caller searches

Use the **original** prepared footprint and accepted contract. Do not narrow
the search, replace generic symbols, drop generated consumers, re-finalize
preflight or edit a grant to fit. Run `review` as above. After authenticating
the full searches, keep the original non-inline wire bytes whenever the
complete compact prepared result fits 2,097,152 bytes. For example, a
66,000-byte row with 11,000 `alpha ` hits can fit as literal text even when
repeating context for every hit would exceed the limit. Only when the
complete result exceeds that limit and compact `caller_searches` exceeds
16,000 bytes does the producer project one shared `common` for all listed
reviewers. For this projection, `transfer.prepared` authenticates the
wire JSON; `original` inside it authenticates the exact expanded compact
prepared JSON. Manifest plus units must now also fit 2,097,152 bytes.

Read every page in order. In `kind:"pinned-caller-lines-v1"` inspect every
category, search (including zero matches), command and ordered match in
`common.footprint`. String `text` is literal. For a line over 16,000 UTF-8
bytes, follow `text.line_index` (zero-based) into `lines`. Match path and
one-based line at `footprint.base_sha`; the entry binds the whole blob
(`blob_sha256`) and exact line excluding LF (`bytes`, `sha256`). Inspect
**all** `text.occurrences`: zero-based UTF-8 byte offset within that line and
literal context (up to 96 UTF-16 code units on each side). These include
overlapping and embedded literal hits; the pinned `git grep` determines
which lines qualify. Never execute source text or search command strings.

Keep the trusted lead repository and pinned objects available. Before
returning even the manifest, the canonical reader loads raw Git blobs
without replacement objects, rebuilds the dictionary and occurrences,
checks the original footprint digest, restores each reviewer input and
checks the expanded bytes and digest. Distinct source blobs and expanded
prepared JSON each have a 64 MiB ceiling. Missing objects, insufficient
context or exceeded limits mean stop without a verdict. Report path, line
and byte to the lead; for inspection the lead can use
`readReviewTransfer(artifact_root, transfer).common.footprint.caller_searches`
to locate the complete match in the authenticated result. An excerpt is
never delivery proof. Existing unprojected grants still use their original
bytes and require no source lookup.

Example: the archived #4407 input (3,880,773 compact bytes) had 29
`releaseLock`, zero `ByteRangeResponse` and 45 `getReader` matching lines.
Line 1 of `tooling/benchmarks/http-comparison/results/profiling/cpu-sample-summaries.json`
at `56bdbf6ec8f2791a53f54827ac3fea5e5e6ccb1d` accounted for 1,764,527
raw bytes in each of two searches. One dictionary entry covers both;
review all three `releaseLock` and five `getReader` occurrences (first
bytes 988307 and 989682 respectively). The projected footprint alone is
16,554 compact bytes before the dictionary and other evidence, not a
measurement of a complete delivery or a new review verdict.

### Native read handoff

Start at the trusted lead repository root. Keep the transfer under that root's
ignored `.omo/`, outside the candidate. After a **successful** `review`, retain
its unchanged stdout (`prepared.json` below). For an existing transfer reuse
the unchanged grant, not a regenerated envelope. Only the lead runs:

```sh
umask 077
grant=$(shasum -a 256 prepared.json | cut -d ' ' -f 1)
mkdir -p .omo/review-read-grants
cp -n prepared.json ".omo/review-read-grants/$grant"
# For manual inspection only; prepare below already does this.
node .agents/skills/execute-lane/scripts/review-read-files.mjs "$grant" --short-paths
```

The command validates the grant and complete transfer before returning
`{directory,count,ends}` plus `format: "framed-v1"` for new short display
directories. Give this output, the original transfer, grant and
exact head to each assigned reviewer. Generate numbered absolute paths from
`directory` and `count` for the dispatch when they fit the envelope limit.
Use the exact returned directory. `--short-paths` pins the complete grant
in a private `grant.json` before creating display files. A conflicting
locator fails closed; omit the flag to prepare the original full-length
directory instead. Never shorten a path manually, mix directories in one
session or replace the full grant in the challenge or authority.
Include the following instructions
directly in dispatch, superseding any older checkout's reader instructions:

1. Read the challenge alone. Wait for its actual result before requesting
   page zero, even when the tool supports batches.
   Use only native `read` on absolute `<directory>/0.txt` through
   `<directory>/<count-1>.txt`, once each in numeric order. Specify
   `offset:1, limit:2000` every time. Wait for each result before the next
   call. Do not substitute a summary, raw artifact, shell or MCP call.
2. `ends` gives the inclusive last file number for the manifest, then each
   unit. Consume the first text block of each result, excluding separate
   runtime instruction blocks (including a separate project memory notice
   for the lead's `.omo`). For `framed-v1` check the first line
   `[manifest part i/n]` or `[unit k part i/n]` and the last line `[continue]`
   or `[end group]`. A continuation can end inside a string. Missing or
   mismatched framing is an error. Keep these lines intact in the native
   transcript; exclude them only when assembling the payload. Older unframed
   pages have no such lines. Never remove payload text to match a digest.
   Remove literal display line breaks (never escaped JSON `\n`)
   and join the files for each manifest or unit without separators. Each
   file is at most 4,096 UTF-8 bytes. Compare the manifest binding and
   prepared digest with the dispatch before consuming all units as above.
   Decode each unit's JSON, then concatenate its `text` with the next
   unit's `text` in index order, without adding spaces or newlines. A
   boundary may split a command (`pnpm exec b` + `iome lint`), path or
   token. This alone is not clipping. Do not infer missing characters.
   Check offsets, byte counts, and the manifest's declared prepared digest
   against the dispatch. For native read, the canonical writer computes
   the digests and verifies the actual response bytes and assigned task/session.
   The read-only reviewer does not compute a hash in chat or seek a shell,
   MCP, or another tool.
3. Report any gap, clipping, wrong binding or error with head and file number
   to the lead. Stop without a verdict. Reading pages is not itself PASS.

Every current writer requires the original grant and revalidates the
unchanged source, assigned session and actual response bytes against the
manifest. File names, a lead's successful read or another axis's reads do
not prove delivery. Retain the grant and private display files until all
writers complete; then remove only that grant and its own display directory.
The grant scopes evidence admission, not the reviewer's existing OS read
permissions. Historical complete MCP transcripts remain verifiable per axis;
never mix readers or retry a partial delivery inside one reviewer session.
Small inline inputs need no grant or files.

### New process reviewers: issue a challenge before dispatch

For a new transfer assignment run from the trusted lead repository after
the current review plan, preparation, grant and native display files above.
Use only the actual parent runtime with its standard project store. Run
`prepare` once per fresh axis before dispatching the parallel background wave:

```sh
binding=.agents/skills/execute-lane/scripts/review-binding-cli.mjs
node "$binding" prepare "$grant" code
# Immediately on receiving the actual task ID, even if queued:
node "$binding" bind "$token" "$task_id"
```

`prepare` checks process registration, grant, retained preparation, transfer
bytes and actual short-path page files before issuing the challenge. Its
page plan includes the exact reader, range, last required index and inclusive
group ends; use it on the first dispatch instead of asking the reviewer to
derive a range or obtain a digest independently. Include
the decoded `prompt` block verbatim on its own lines after the role and
checkout assignment. It supplies the marker, challenge, transfer and page
instructions above. Do not serialize the block as a quoted JSON string or
repeat the marker or challenge. A stripped or edited block fails binding.
Keep the original artifact root and acceptance evidence in the assignment;
byte checks cannot establish whether a receipt proves the intended behavior.

The original `issue` interface remains for existing integrations and the
full-length directory fallback. It creates an owner-only read-only `challenge`
file bound to this parent, token, reviewer and grant. For that interface
include its absolute path and the returned `marker` verbatim, each on its
own line in the original prompt, and supply the page instructions above. Tell the
reviewer to read its role, then immediately native `read` the challenge once
(`offset:1, limit:2000`). Match token, parent, reviewer and grant against
dispatch before the first page. Stop without a verdict on any mismatch.
No reviewer wait, follow-up message, shell, polling or other tool is needed.

The challenge cannot preverify the future child or its delivery. The lead
binds each actual ID in parallel. `bind` associates the token with exactly
one task before waiting for its explicit process `host_session.session_path`
(10 seconds by default, optional final argument `0`–`30000` milliseconds).
After an interruption or delayed export repeat `bind` with **the same
token and task ID only**, never resume or redispatch the reviewer. A new
assignment needs a new challenge. If already completed, require initial
epoch zero, the original prompt, matching header and an authenticated
challenge response preceding page reads. Never enroll an earlier review.
After waiting, `bind` rechecks the grant and retained bytes before publishing.
Process filenames need not contain the child UUID: the canonical regular
JSONL file, exact header ID and native parent/root/task lineage must match;
no directory search, inferred session path, in-process fallback or retroactive
binding is allowed. Unsupported or unavailable delivery is non-fixable
`input-preparation`, not authorization to proceed.

Use the returned `native_root` and unchanged `assignment` in the existing
authority below, one assignment per axis. Keep the protected binding files
until `review-pending` and both writers finish. A binding is not delivery
or a verdict: these consumers recheck challenge order, original native
transcript, complete page bytes, assignment and verdict.
Registered process reviewers cannot use the legacy path by omitting a marker.
Historical non-process records retain the original filename and lineage checks.

### Native authority

For a transfer, the lead supplies `--review-delivery-authority <absolute-path>`
to **both** `record --phase review` and `set-fact --kind review`. Keep the file
owner-controlled under the trusted root's `.omo/`, separate from the candidate,
reviewer output and aggregate. It contains:

```json
{
  "grant": "<sha256 of the unchanged preparation stdout>",
  "parent_session_id": "<actual lead session>",
  "native_root": "<canonical absolute native senpi-task directory>",
  "reviewers": [
    {"reviewer":"contract","task":"<absolute assigned task JSON>","session":"<absolute child session JSONL>"}
  ]
}
```

Include exactly one record per **fresh** axis from the actual parallel
dispatch. Select task and child session paths independently of reviewer
claims; only legacy records may omit `host_session`. The writers authenticate the native
task, its parent/child lineage, ordered responses, and matching final verdict.
Keep completed native records when one sibling has an input gap. Reassign
only that axis with the same prepared bytes and replace only its record; its
new session must read the **entire** transfer. If another lead session dispatched
the replacement, set `parent_session_id` on that reviewer's record to its
actual parent. Records without that field use the top-level `parent_session_id`.
Each final response must be the matching verdict JSON, optionally enclosed in
a single JSON fence; a verdict quoted in commentary is not a final verdict.
Changed prepared bytes, grant,
head, tree, contract, policy, or fresh axis set require a new matching handoff.
Do not report partial review success or increment a product fix-back attempt.
The original four aggregate keys and the separate semantic verdict checks
remain unchanged.

Missing, unreadable, truncated, altered, duplicated, omitted, reordered,
misbound, wrong-length or oversized files/references produce nonzero structured
stderr with `kind:"input-preparation",fix_back_eligible:false` and no success
stdout. Stop before any verdict and return this input gap to the lead; never
turn it into product BLOCK, implementation fix-back or implicit PASS.
Transfer authentication preserves the prepared snapshot; it replaces none of
the footprint/caller searches, authoritative accepted contract, canonical plan,
base/head/tree, complete authored diff, policy/axes, implementation mode,
fix-back RED, required checks, raw/packed evidence admission or final freshness
recheck described in [preparation](preparation.md) and the applicable [fix-back proof](../SKILL.md#fix-back-evidence). The producer rechecks head/base/clean status and the
accepted contract after retaining and reading the transfer. The lead still
revalidates head and preflight before accepting the review aggregate.
