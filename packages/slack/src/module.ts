import type { MaybePromise } from '@fluojs/core';
import type { Provider } from '@fluojs/di';
import { defineModule, type ModuleType } from '@fluojs/runtime';

import { SlackChannel } from './channel.js';
import { SlackConfigurationError } from './errors.js';
import { SlackService } from './service.js';
import { SLACK_CHANNEL, SLACK_OPTIONS } from './tokens.js';
import type {
  NormalizedSlackModuleOptions,
  SlackAsyncModuleOptions,
  SlackModuleOptions,
  SlackTransport,
  SlackTransportFactory,
} from './types.js';

function normalizeOptionalString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function isTransportFactory(value: SlackModuleOptions['transport']): value is SlackTransportFactory {
  return typeof value === 'object' && value !== null && 'create' in value && typeof value.create === 'function';
}

function normalizeSlackModuleOptions(options: SlackModuleOptions): NormalizedSlackModuleOptions {
  if (!options.transport) {
    throw new SlackConfigurationError('SlackModule requires an explicit `transport` to be configured.');
  }

  const transport = options.transport;
  const factory = isTransportFactory(transport);
  const createTransport: NormalizedSlackModuleOptions['transport']['create'] = factory
    ? async () => transport.create()
    : async () => transport as SlackTransport;

  return {
    defaultChannel: normalizeOptionalString(options.defaultChannel),
    notifications: {
      channel: normalizeOptionalString(options.notifications?.channel) ?? 'slack',
    },
    renderer: options.renderer,
    transport: {
      create: createTransport,
      kind: factory ? (normalizeOptionalString(transport.kind) ?? 'custom-factory') : 'custom-instance',
      ownsResources: factory ? (transport.ownsResources ?? true) : false,
    },
    verifyOnModuleInit: options.verifyOnModuleInit ?? false,
  };
}

function createSlackRuntimeProviders(optionsProvider: Provider): Provider[] {
  return [
    optionsProvider,
    SlackService,
    SlackChannel,
    {
      inject: [SlackChannel],
      provide: SLACK_CHANNEL,
      useFactory: (channel: unknown) => channel,
    },
  ];
}

function createSlackModuleProviders(options: SlackModuleOptions): Provider[] {
  return createSlackRuntimeProviders({
    provide: SLACK_OPTIONS,
    useValue: normalizeSlackModuleOptions(options),
  });
}

function buildSlackModule(options: SlackModuleOptions): ModuleType {
  class SlackRootModuleDefinition {}

  return defineModule(SlackRootModuleDefinition, {
    exports: [SlackService, SlackChannel, SLACK_CHANNEL],
    global: options.global ?? true,
    providers: createSlackModuleProviders(options),
  });
}

function buildSlackModuleAsync(options: SlackAsyncModuleOptions): ModuleType {
  class SlackAsyncModuleDefinition {}

  const factory = options.useFactory as (...args: unknown[]) => MaybePromise<SlackModuleOptions>;

  return defineModule(SlackAsyncModuleDefinition, {
    exports: [SlackService, SlackChannel, SLACK_CHANNEL],
    global: options.global ?? true,
    providers: createSlackRuntimeProviders({
      inject: options.inject,
      provide: SLACK_OPTIONS,
      scope: 'singleton',
      useFactory: (...deps: unknown[]) =>
        Promise.resolve(factory(...deps)).then((resolved) => normalizeSlackModuleOptions(resolved)),
    }),
  });
}

/** Runtime module entrypoint for Slack delivery and notifications integration. */
export class SlackModule {
  /**
   * Registers Slack providers using static options.
   *
   * @param options Static Slack module options including transport wiring and optional template rendering behavior.
   * @returns A module definition that exports {@link SlackService}, {@link SlackChannel}, and `SLACK_CHANNEL`.
   *
   * @example
   * ```ts
   * SlackModule.forRoot({
   *   transport: createSlackWebhookTransport({
   *     fetch: runtime.fetch,
   *     webhookUrl: 'https://hooks.slack.com/services/...',
   *   }),
   * });
   * ```
   */
  static forRoot(options: SlackModuleOptions): ModuleType {
    return buildSlackModule(options);
  }

  /**
   * Registers Slack providers from an async DI factory.
   *
   * @param options Async module options that resolve Slack transport and renderer configuration through DI.
   * @returns A module definition that resolves async options through each active application container.
   *
   * @example
   * ```ts
   * SlackModule.forRootAsync({
   *   inject: [ConfigService],
   *   useFactory: (config) => ({
   *     defaultChannel: config.slack.channel,
   *     transport: createSlackWebhookTransport({
   *       fetch: config.runtime.fetch,
   *       webhookUrl: config.slack.webhookUrl,
   *     }),
   *   }),
   * });
   * ```
   */
  static forRootAsync(options: SlackAsyncModuleOptions): ModuleType {
    return buildSlackModuleAsync(options);
  }
}
