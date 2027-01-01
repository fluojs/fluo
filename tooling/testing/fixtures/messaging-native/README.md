# Messaging native verification

English | [한국어](./README.ko.md)

This is the manual verification path for #4557. It uses installed peers,
independent connections and processes, Docker brokers, and built Fluo public
entrypoints. It preserves the ordinary fake suites and existing TCP and Event Bus
Redis guide checks. It is not a CI or lane PASS. The native regressions discovered
four gRPC runtime defects; the accompanying `@fluojs/microservices` patch restores
documented termination and cancellation behavior and includes a patch changeset.

## Preparation and execution

Use Node.js `^24.11.0 || ^26.0.0` and working Docker. Install repository
dependencies and run the build with `pnpm@12.31.0`. Only the private fixture
install uses `pnpm@10.4.1` for its separate lockfile and `package.json`
overrides. Disable automatic switching to the root version for that command
only. The fixture does not expand dependency support in the root workspace.

```sh
npm_config_manage_package_manager_versions=false pnpm --package=pnpm@10.4.1 dlx pnpm --dir tooling/testing/fixtures/messaging-native --ignore-workspace install --frozen-lockfile
node tooling/testing/messaging-native.mjs --build
```

`--build` first builds the relevant packages and prerequisites. Omit it when
those packages are already built. The runner checks the fixture's own strict
TypeScript project and uses the repository Babel decorator configuration to
transform `.mts` into `.generated/*.mjs`. This separate project requires external
peers; it is checked directly by the runner and is not added to the ordinary
tooling TypeScript project's `.ts` include.

```sh
node tooling/testing/messaging-native.mjs --case=streams,rabbitmq,kafka
node tooling/testing/messaging-native.mjs --case=grpc
```

`grpc` expands unary and each successful/failing stream case into separate
processes, so one native error cannot prevent the other cases from running.
Individual names are `grpc-unary`, `grpc-server-end`, `grpc-server-error`,
`grpc-client-end`, `grpc-client-error`, `grpc-bidi-end`, `grpc-bidi-error`,
`grpc-client-writer-error`, and `grpc-bidi-writer-error`.

`--prepare-only` only checks and transforms the fixture. `--prepared` runs the
existing package and fixture outputs unchanged, including when measuring negative
sensitivity with a temporary dist mutation. It does not replace missing prepared
output. Finish any other builds writing the same dist before executing.

## Actual observation boundaries

| Case | Actual peer/resource and assertion |
| --- | --- |
| `redis` | Separate publisher/subscriber connections to pinned Redis. Observe emitted payload, rejected `send`, and successful `PING` on both borrowed clients after transport shutdown. |
| `streams` | Actual Redis groups and `XPENDING` from an independent command connection. Held handlers remain pending, completed real `XACK` clears successful work, and only the exact failed entry ID remains. Also exercise request/reply and error responses. |
| `streams` cleanup | Fail event-group deletion once, then observe response-stream deletion and a live borrowed client. The fixture owner finally removes the failed group without assuming a package retry guarantee. |
| `event-bus` | Separate `EventBusService.publish` results from `@OnEvent` processing in another Node process. Local transport success settles while the remote handler is gated. Observe remote successful completion and isolated failure separately over IPC. Zero subscribers still yields publication success. |
| `nats` | Actual Core NATS request/reply, remote error, and event payload. Observe closed subscriptions and an open caller connection. After one unsubscribe failure, other subscriptions close and retained subscription cleanup can be retried. |
| `rabbitmq` | Actual confirm publisher and manual-ACK consumer. ACK only after the Fluo callback, NACK/requeue on rejection. Observe broker-supplied `redelivered` and successful retry. Close consumer channels to requeue hidden unacked messages, then independently `basic.get` an empty queue. |
| `rabbitmq` cleanup | Fail cancellation of the first queue and observe broker consumer counts `[1, 0, 0]`, then `[0, 0, 0]` after retry. The borrowed channel remains usable. |
| `kafka` | Redpanda's Kafka protocol with actual KafkaJS producer/consumer/admin. Independent admin sees committed offset `-1` while work is held and after failure, then `1` after application-owned replay succeeds. Record the original failure and replay offset. |
| `mqtt` | Actual Mosquitto, independent MQTT peer, QoS 1 packet, request/reply/error. Distinguish the URL-created client's actual `end` event from successful publication by a supplied client after transport shutdown. |
| `grpc-*` | Actual grpc-js HTTP/2 listener, protobuf, decorator discovery, and `MICROSERVICE` facade. Separately check unary/event ACK, server/client/bidi EOF and remote errors, writer error identity and server-side cancellation. The real-server observer delegates to the original handler. |

RabbitMQ ACK/requeue and Kafka commit/replay are caller-owned collaborator policies
in this fixture. They do not make Fluo producer `emit()` wait for remote handler
completion. Redis Streams PEL assertions read real broker state rather than
simulating successful callbacks in a fake transport.

## Receipts and failure handling

Every execution creates a new directory under Git-ignored
`.omo/messaging-native/` and prints its exact path at the end. `receipt.json`
records head, dirty state, fixture/compiled-output/runtime hashes, platform/Node,
command start/end/exit codes, loopback endpoints, case results, and container
cleanup results. Each command retains separate complete stdout/stderr files.
The full environment is not recorded. Each case's JSON contains observations by
peer/resource and owner cleanup outcomes.

Container names and ports are isolated per run. Redis uses the image in the
repository's `environment.lock.json`; other images are also digest-pinned.
The runner subscribes to readiness logs rather than inferring completion from
fixed sleeps. It attempts remaining acquired-resource cleanup even after a
primary failure. Startup, readiness, test, or cleanup failure makes the run exit
nonzero. Missing brokers fail rather than skip; failures never become PASS.

The corrected runtime passes all 16 native cases, including all four gRPC error
paths below, with their original assertions, deadlines, and process exit checks.
The fix sends server error status before writable termination, cancels outbound
RPCs, and terminates inbound iteration on native cancellation so shutdown drains.
Any regression still fails the full run; no case is an expected failure.

The original runtime at `67d1ca731` produced these retained diagnostics. The
initial red receipts and complete stderr remain under `.omo/messaging-native/`;
new executions create separate receipts and never overwrite them.

| Original failing case | Observation before the fix |
| --- | --- |
| `grpc-server-error` | Producer failure does not reach the remote reader before the completion bound expires. |
| `grpc-bidi-error` | Remote writer failure does not terminate the reader with an error before the bound expires. |
| `grpc-client-writer-error` | An unhandled original error on the native writable stream terminates the process nonzero. |
| `grpc-bidi-writer-error` | The local reader receives the original error, but server-side cancellation is not observed and runtime shutdown drain does not complete. |

`uncaughtExceptionMonitor` records observations for fatal native errors without
handling them or preventing process failure. Emergency cleanup on failure force
closes the actual server to isolate other cases; it does not replace the healthy
path's graceful-shutdown assertion.

## Preservation and negative sensitivity

No existing test files or assertions are deleted. Temporarily change one behavior
in actual package dist and run `--prepared --case=...`; missing publication,
ACK/error propagation, EOF, or cleanup must be detected. The receipt's runtime
hash identifies the mutation. Restore the original hash and retain a passing
execution of the same case. Evidence belongs under `.omo/`; mutations are never
committed.

The documentation and fixture consume actual workspace build output. They do not
verify the latest registry release or a packed-package installation. This runner
does not prove broker crash/replication durability, NATS JetStream, MQTT QoS 2 or
retained replay, Apache Kafka cluster operation, or Redis replacement-listener
UUID event-group recovery. The supplied gRPC server's native shutdown boundary
is covered separately by
`packages/microservices/src/transports/grpc-transport.native-stream-regression.test.ts`;
its existing fake owner checks are preserved.
Existing suites retain deterministic Redis cursor,
disabled-reclaim/fallback, and request-scoped disposal checks. Public API signatures are unchanged; the microservices patch restores the existing
stream-failure and shutdown contracts.
