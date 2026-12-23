# Source footprint and caller searches

The lead calls `../../execute-lane/scripts/workflow-preparation.mjs preflight
<input.json>` with exactly `{version:1,stage:"preflight",root:<absolute
checkout>,footprint:<source footprint>}`. Attach the returned `footprint` to the
actual child input and retain it for finalization and review preparation.
Preparation does not mutate a lane ledger.

The footprint binds `version:1`, `issue`, fresh `issue_sha256`, pinned
`base_sha`, `categories` and `caller_searches`. Every category (`direct_callers`,
`reflective_integration`, `governance`, `en_ko_owners`, `context`,
`generated_consumers`, `existing_tests`) contains exactly
`{affected:boolean, reason:string, sources:[{path,sha256}], searches:string[]}`.
Sources are complete files from the pinned commit; preparation authenticates
their bytes with Git. Record actual queries and inspected paths, including
Reflect.get/property consumers, source guards, outbound learning links, EN/KO owners
and CONTEXT, generated sourceFingerprint/consumers and existing tests. An
affected category requires a source; an unaffected category still requires
investigation and concrete rationale. No category implicitly mandates editing
all candidates.

New preparations require nonempty `caller_searches` with
`{symbol, command, matches:[{path,line,text}]}` and unique nonempty symbols.
Use `git grep -n -w -F -e <symbol> <base_sha> --` against the entire pinned
repository, including `tooling/ci` and `tooling/governance/fixtures`. Simple
symbols are unquoted; otherwise use POSIX single quotes (escape an embedded
quote as `'\''`). Matches contain repository paths, positive line numbers and
the complete line text in Git order. The preparer executes fixed argv, never
the supplied command string, and compares all matches. Exit 1 means no matches;
other Git failures block preparation. Incomplete or altered searches cannot
authorize dispatch. Prior accepted footprints without the optional field
remain valid for review with their original digest; do not rewrite them.
