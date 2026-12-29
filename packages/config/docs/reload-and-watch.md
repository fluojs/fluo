# Reload and watch details

[All topics](./README.md) · [한국어](./reload-and-watch.ko.md) · [Package README](../README.md)

This guide supplements the package guide’s reload contract.

## Reload serialization and deferred errors

`ConfigReloadManager.reload()` serializes reload work. If another reload is requested while the current reload is notifying listeners, the follow-up reload is queued and applied after the active notification finishes; if the active notification fails, the previous snapshot is restored and the queued reload is discarded. `ConfigReloadManager.create(...)` provides the same standalone serialization and rollback contract, including manual reloads queued during watch-triggered notifications.

A direct reload or bootstrap call throws its own failure. If an operation was queued during a successful synchronous call, its failure is reported after that call returns through `onReloadError` and `subscribeError`, with `manual` for a queued manual reload or `watch` for a deferred bootstrap refresh. It does not undo the preceding commit. A failed deferred bootstrap refresh closes its watchers so bootstrap can be retried.

## Watch startup and file changes

With `ConfigModule.forRoot({ watch: true, ... })`, manual `reload()` is available before bootstrap without starting a watcher. Application bootstrap reads the latest files, aligns the injected `ConfigService` with that baseline, and starts watching once. `ConfigReloadManager.create({ watch: true, ... })` starts watching immediately. In either case, each listed file's parent directory is watched once, so creating or atomically replacing a listed env file can trigger reload. Watch events skip file content that matches the last committed snapshot's ordered input bytes, including after a manual reload. Failed reloads keep both that snapshot and its baseline. Pass `onReloadError` to handle failures from watch processing; a queued manual failure is reported as `manual`.
