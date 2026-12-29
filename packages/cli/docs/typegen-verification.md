# Typegen verification

[All topics](./README.md) · [Related section](./guides/react-typegen.md#react-page-type-generation) · [한국어](./typegen-verification.ko.md)

## Watch setup and publication

`--watch` is the bounded development integration. The CLI installs the recursive application-module
watcher before startup generation. It prints `WATCHING <directory>` only after that generation and
one coalesced rerun for any changes observed while it ran have completed successfully. Filesystem
bursts after readiness are coalesced for 100 ms, generations are serialized, and events for the
output or its temporary files are ignored. Each generation evaluates a current application module
graph, including changed native `.js` and `.mjs` dependencies, before the authoritative bootstrap.
A regeneration failure prints `ERROR <output>: <message>`, preserves the last valid artifact, and
waits for a later change. A watcher failure exits with code `1` after cleanup. Every source event
received while a generation or its owned artifact commit is active invalidates that work; its output
cannot publish before the coalesced successor completes. `SIGINT` and `SIGTERM` close the watcher,
remove signal handlers, cancel the active owned generation (a child process or caller-process
bootstrap), and abort its owned artifact commit before either can publish. Caller-process
cancellation waits for asynchronous bootstrap and application close to settle before watch exits
with code `0`; a child that does not exit after `SIGTERM` is force-killed after the bounded grace
period.

## Compiler inputs and artifact verification

The compiler graph's source/type-only dependencies and configuration inputs also participate in
watch and freshness, including inputs outside the module directory. Unrelated files are not a
second route-discovery system. Artifact version 2 also fingerprints compiler options/version.

Writes publish one complete temporary file with an atomic rename, and `UNCHANGED` never rewrites the target.

See the [React end-to-end types contract](../../../docs/contracts/react-end-to-end-types.md)
and [migration](../../../docs/getting-started/migrate-react-typegen.md).
