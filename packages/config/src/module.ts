import { Inject, InvariantError } from '@fluojs/core';
import { defineFrameworkServiceIdentity, defineModuleMetadata, type ModuleMetadata } from '@fluojs/core/internal';

import { cloneConfigDictionary } from './clone.js';
import { ConfigReloadCore, normalizeConfigLoadOptions, readReloadCommit, resolveConfigSnapshot } from './load.js';
import { snapshotConfigModuleOptions } from './options.js';
import { ConfigService, createConfigServiceFromSnapshot, replaceConfigServiceSnapshotUnchecked } from './service.js';
import type {
  ConfigDictionary,
  ConfigLoadOptions,
  ConfigModuleOptions,
  ConfigReloadErrorListener,
  ConfigReloader,
  ConfigReloadListener,
  ConfigReloadSubscription,
} from './types.js';

const CONFIG_MODULE_OPTIONS = Symbol('fluo.config.module-options');
const initialWatchHashes = new WeakMap<ConfigService, string>();

/**
 * Injection token for ConfigModule's shared manual reload and subscription contract.
 */
export const CONFIG_RELOADER = Symbol.for('fluo.config.reloader');

function createSubscription<T>(listeners: Set<T>, listener: T): ConfigReloadSubscription {
  listeners.add(listener);

  return {
    unsubscribe(): void {
      listeners.delete(listener);
    },
  };
}

/**
 * Coordinates ConfigModule's injectable reload contract while preserving ConfigService identity.
 *
 * @remarks
 * `close()` and `onModuleDestroy()` are terminal. After shutdown the manager never creates another
 * reloader or watcher, `onApplicationBootstrap()` becomes a no-op, and `current()` keeps returning the
 * last committed `ConfigService` snapshot.
 */
@Inject(ConfigService, CONFIG_MODULE_OPTIONS)
export class ConfigReloadManager implements ConfigReloader {
  private closed = false;
  private reloader: ReturnType<typeof ConfigReloadCore.create> | undefined;
  private previousDuringNotification: ConfigDictionary | undefined;
  private readonly reloadListeners = new Set<ConfigReloadListener>();
  private readonly errorListeners = new Set<ConfigReloadErrorListener>();

  constructor(
    private readonly config: ConfigService,
    private readonly options: ConfigLoadOptions,
  ) {}

  /**
   * Creates a standalone reload manager with its own `ConfigService`.
   *
   * @param options Configuration loading options captured before any reload work begins.
   * @returns A terminally closable manager that owns manual reload and subscription state.
   */
  static create(options: ConfigLoadOptions): ConfigReloadManager {
    const loadOptions = snapshotConfigModuleOptions(options);
    const reloader = ConfigReloadCore.create(loadOptions);
    const manager = new ConfigReloadManager(createConfigServiceFromSnapshot(reloader.current()), loadOptions);

    manager.connectReloader(reloader);
    reloader.activateWatch();
    return manager;
  }

  current(): ConfigDictionary {
    return this.config.snapshot();
  }

  reload(): ConfigDictionary {
    this.assertNotClosed('reload');

    return this.ensureReloader().reload();
  }

  subscribe(listener: ConfigReloadListener): ConfigReloadSubscription {
    this.assertNotClosed('subscribe');

    return createSubscription(this.reloadListeners, listener);
  }

  subscribeError(listener: ConfigReloadErrorListener): ConfigReloadSubscription {
    this.assertNotClosed('subscribeError');

    return createSubscription(this.errorListeners, listener);
  }

  close(): void {
    this.closed = true;
    if (this.previousDuringNotification !== undefined) {
      replaceConfigServiceSnapshotUnchecked(this.config, this.previousDuringNotification);
    }
    this.reloadListeners.clear();
    this.errorListeners.clear();
    const reloader = this.reloader;
    this.reloader = undefined;
    reloader?.close();
  }

  onApplicationBootstrap(): void {
    if (this.closed || !this.options.watch) {
      return;
    }

    this.ensureReloader().activateWatch((snapshot) => {
      replaceConfigServiceSnapshotUnchecked(this.config, snapshot);
    });
  }

  onModuleDestroy(): void {
    this.close();
  }

  private assertNotClosed(operation: 'reload' | 'subscribe' | 'subscribeError'): void {
    if (this.closed) {
      throw new InvariantError(`Config reload manager cannot ${operation} after shutdown has started.`);
    }
  }

  private ensureReloader(): ReturnType<typeof ConfigReloadCore.create> {
    return (
      this.reloader ??
      this.connectReloader(
        ConfigReloadCore.create(this.options, {
          snapshot: this.config.snapshot(),
          hash: initialWatchHashes.get(this.config),
        }),
      )
    );
  }

  private connectReloader(
    reloader: ReturnType<typeof ConfigReloadCore.create>,
  ): ReturnType<typeof ConfigReloadCore.create> {
    reloader.subscribe((snapshot, reason) => {
      const previousConfig = this.config.snapshot();
      this.previousDuringNotification = previousConfig;

      try {
        replaceConfigServiceSnapshotUnchecked(this.config, snapshot);
        for (const listener of this.reloadListeners) {
          listener(cloneConfigDictionary(snapshot), reason);
        }
      } catch (error: unknown) {
        replaceConfigServiceSnapshotUnchecked(this.config, previousConfig);
        throw error;
      } finally {
        this.previousDuringNotification = undefined;
      }
    });
    reloader.subscribeError((error, reason) => {
      this.options.onReloadError?.(error, reason);
      for (const listener of this.errorListeners) {
        listener(error, reason);
      }
    });
    this.reloader = reloader;

    return reloader;
  }
}

defineFrameworkServiceIdentity(ConfigReloadManager, {
  id: '@fluojs/config/ConfigReloadManager',
  version: 1,
});

/**
 * Module facade that wires normalized configuration into the application container.
 */
export class ConfigModule {
  /**
   * Loads and validates a standalone configuration snapshot without registering a module.
   *
   * @param options Configuration loading options for explicit sources and validation.
   * @returns A detached normalized configuration dictionary.
   */
  static load(options: ConfigLoadOptions): ConfigDictionary {
    const normalized = normalizeConfigLoadOptions(options);
    return cloneConfigDictionary(resolveConfigSnapshot(normalized));
  }

  /**
   * Creates a module class that registers `ConfigService` with one normalized configuration snapshot.
   *
   * @param options Configuration module options for env-file loading, validation, precedence, and scope.
   * @returns A module type that can be listed in `imports` during bootstrap.
   *
   * @example
   * ```ts
   * @Module({
   *   imports: [
   *     ConfigModule.forRoot({
   *       envFilePaths: ['.env'],
   *       defaults: { PORT: '3000' },
   *     }),
   *   ],
   * })
   * class AppModule {}
   * ```
   */
  static forRoot(options?: ConfigModuleOptions): new () => ConfigModule {
    const loadOptions = snapshotConfigModuleOptions(options);
    class ConfigModuleImpl extends ConfigModule {}
    const providers: NonNullable<ModuleMetadata['providers']> = [
      {
        provide: ConfigService,
        useFactory: () => {
          if (loadOptions.watch !== true) {
            return createConfigServiceFromSnapshot(ConfigModule.load(loadOptions));
          }
          const { snapshot, hash } = readReloadCommit(normalizeConfigLoadOptions(loadOptions), true);
          const service = createConfigServiceFromSnapshot(cloneConfigDictionary(snapshot));
          if (hash !== undefined) {
            initialWatchHashes.set(service, hash);
          }
          return service;
        },
      },
      {
        provide: CONFIG_MODULE_OPTIONS,
        useValue: loadOptions,
      },
      ConfigReloadManager,
      {
        provide: CONFIG_RELOADER,
        useExisting: ConfigReloadManager,
      },
    ];

    defineModuleMetadata(ConfigModuleImpl, {
      global: loadOptions.global ?? true,
      exports: [ConfigService, CONFIG_RELOADER],
      providers,
    });

    return ConfigModuleImpl;
  }
}
