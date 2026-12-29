# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

| Class/Helper | Description |
|---|---|
| `ConfigModule` | The sole module registration path for configuration, `ConfigService`, and the shared `CONFIG_RELOADER` contract; `ConfigModule.load(options)` is the standalone validated loader. |
| `ConfigReloadManager` | Coordinates reloads for the injected `ConfigService`, preserving service identity while replacing snapshots through the reload path; `ConfigReloadManager.create(options)` creates a standalone terminal manager. |
| `CONFIG_RELOADER` | Injection token for the shared config reloader contract. |
| `ConfigService` | Read-only service for typed access to configuration values. Snapshot replacement stays inside the config reload path. |

The package also exports option and subscription types such as `ConfigModuleOptions`, `ConfigLoadOptions`, `ConfigReloadSubscription`, and `ConfigReloadReason`.

`ConfigReloadManager.reload()` updates the existing `ConfigService` instance so consumers keep their injected service identity while observing the new snapshot. If a reload listener throws, the manager restores the previous snapshot and rethrows the listener error. `ConfigReloadManager.create(...).reload()` follows the same listener serialization and rollback behavior for its standalone reloader snapshot.
