import type { TransactionRollbackObserver } from './result-rollback.js';
import type { AsyncModuleOptions, Token } from '@fluojs/core';
import type { FactoryProvider, Provider, ValueProvider } from '@fluojs/di';

import { definePrismaModule, type PrismaModuleType } from './integration.js';
import { createPrismaServiceFacade, PrismaService } from './service.js';
import { getPrismaClientToken, getPrismaOptionsToken, getPrismaServiceToken } from './tokens.js';
import type {
  InferPrismaTransactionClient,
  InferPrismaTransactionOptions,
  PrismaClientLike,
  PrismaModuleOptions,
} from './types.js';

interface NormalizedPrismaModuleOptions<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient,
  TTransactionOptions,
> {
  name?: string;
  client: TClient;
  global: boolean;
  strictTransactions: boolean;
  rollbackObserver?: TransactionRollbackObserver;
}

/**
 * Configures an async Prisma module registration through an injected factory.
 *
 * @typeParam TClient Root Prisma client shape registered in the module.
 * @typeParam TTransactionClient Transaction-scoped client resolved inside transaction callbacks.
 * @typeParam TTransactionOptions Options forwarded to Prisma interactive transactions.
 */
export type PrismaAsyncModuleOptions<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient,
  TTransactionOptions,
> = AsyncModuleOptions<
  Omit<PrismaModuleOptions<TClient, TTransactionClient, TTransactionOptions>, 'global' | 'name'>
> & {
  global?: boolean;
  name?: string;
};

const PRISMA_NORMALIZED_OPTIONS = Symbol('fluo.prisma.normalized-options');
const PRISMA_REGISTRATION_NAMES = Symbol.for('fluo.prisma.registration-names');

type PrismaRuntimeOptions = {
  strictTransactions: boolean;
  rollbackObserver?: TransactionRollbackObserver;
};

function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function normalizePrismaRegistrationName(name?: string): string | undefined {
  if (name === undefined) {
    return undefined;
  }

  if (typeof name !== 'string') {
    throw new Error('PrismaModule name must be a string when provided.');
  }

  const normalizedName = name.trim();

  if (normalizedName.length === 0) {
    throw new Error('PrismaModule name must be a non-empty string when provided.');
  }

  return normalizedName;
}

function getPrismaNormalizedOptionsToken(name?: string): Token {
  const normalizedName = normalizePrismaRegistrationName(name);

  return normalizedName === undefined
    ? PRISMA_NORMALIZED_OPTIONS
    : Symbol.for(`fluo.prisma.normalized-options:${normalizedName}`);
}

function normalizePrismaModuleOptions<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient,
  TTransactionOptions,
>(
  options: PrismaModuleOptions<TClient, TTransactionClient, TTransactionOptions>,
): NormalizedPrismaModuleOptions<TClient, TTransactionClient, TTransactionOptions> {
  if (!isObjectLike(options.client)) {
    throw new Error('PrismaModule requires a client option.');
  }

  return {
    name: normalizePrismaRegistrationName(options.name),
    client: options.client,
    global: options.global ?? false,
    strictTransactions: options.strictTransactions ?? false,
    ...(options.rollbackObserver && { rollbackObserver: options.rollbackObserver }),
  };
}

function createPrismaServiceProvider<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient,
  TTransactionOptions,
>(provide: Token, inject: [guard: Token, client: Token, options: Token]): Provider {
  return {
    inject,
    provide,
    useFactory: (_guard: unknown, client: unknown, serviceOptions: unknown) =>
      createPrismaServiceFacade<TClient, TTransactionClient, TTransactionOptions>(
        client as TClient,
        serviceOptions as PrismaRuntimeOptions,
      ),
  };
}

function createPrismaRuntimeProviders<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient,
  TTransactionOptions,
>(normalizedOptionsProvider: FactoryProvider | ValueProvider, name?: string): Provider[] {
  const normalizedOptionsToken = getPrismaNormalizedOptionsToken(name);
  const clientToken = getPrismaClientToken(name);
  const optionsToken = getPrismaOptionsToken(name);
  const guardToken = Symbol('fluo.prisma.registration-guard');

  return [
    // Multi contributions survive last-wins selection, one per compiled registration module.
    { multi: true, provide: PRISMA_REGISTRATION_NAMES, useValue: name ?? null },
    {
      inject: [PRISMA_REGISTRATION_NAMES],
      provide: guardToken,
      useFactory: (registrations: unknown) => {
        const seen = new Set<string | null>();
        for (const registration of registrations as readonly (string | null)[]) {
          if (seen.has(registration)) {
            const label = registration === null ? 'unnamed default' : JSON.stringify(registration);
            throw new Error(
              `Duplicate Prisma registration for ${label}. Remove the duplicate registration or use a unique name.`,
            );
          }
          seen.add(registration);
        }
      },
    },
    'useFactory' in normalizedOptionsProvider
      ? {
          ...normalizedOptionsProvider,
          inject: [guardToken, ...(normalizedOptionsProvider.inject ?? [])],
          useFactory: (_guard: unknown, ...deps: unknown[]) => normalizedOptionsProvider.useFactory(...deps),
        }
      : normalizedOptionsProvider,
    {
      inject: [guardToken, normalizedOptionsToken],
      provide: clientToken,
      useFactory: (_guard: unknown, options: unknown) =>
        (options as NormalizedPrismaModuleOptions<TClient, TTransactionClient, TTransactionOptions>).client,
    },
    {
      inject: [normalizedOptionsToken],
      provide: optionsToken,
      useFactory: (options: unknown) => ({
        ...((options as PrismaRuntimeOptions).rollbackObserver && {
          rollbackObserver: (options as PrismaRuntimeOptions).rollbackObserver,
        }),
        strictTransactions: (options as NormalizedPrismaModuleOptions<TClient, TTransactionClient, TTransactionOptions>)
          .strictTransactions,
      }),
    },
    ...(name === undefined
      ? [
          createPrismaServiceProvider<TClient, TTransactionClient, TTransactionOptions>(PrismaService, [
            guardToken,
            clientToken,
            optionsToken,
          ]),
          {
            provide: getPrismaServiceToken(),
            useExisting: PrismaService,
          },
        ]
      : [
          createPrismaServiceProvider<TClient, TTransactionClient, TTransactionOptions>(getPrismaServiceToken(name), [
            guardToken,
            clientToken,
            optionsToken,
          ]),
        ]),
  ];
}

/**
 * Runtime module entrypoint for Prisma lifecycle and transaction wiring.
 */
export class PrismaModule {
  /**
   * Registers Prisma providers from static options.
   *
   * @remarks Bootstrapping rejects separate Prisma registrations that share the same identity.
   * @param options Prisma module options with client handle and strict transaction mode.
   * @returns A module definition that exports `PrismaService` and related Prisma tokens.
   */
  static forRoot<
    TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
    TTransactionClient = InferPrismaTransactionClient<TClient>,
    TTransactionOptions = InferPrismaTransactionOptions<TClient>,
  >(options: PrismaModuleOptions<TClient, TTransactionClient, TTransactionOptions>): PrismaModuleType {
    const normalizedOptions = normalizePrismaModuleOptions(options);

    if (normalizedOptions.name !== undefined && normalizedOptions.global) {
      throw new Error('Named Prisma registrations are scoped and cannot be registered globally.');
    }

    return definePrismaModule(
      {
        exports:
          normalizedOptions.name === undefined
            ? [PrismaService, getPrismaServiceToken(), getPrismaClientToken(), getPrismaOptionsToken()]
            : [
                getPrismaServiceToken(normalizedOptions.name),
                getPrismaClientToken(normalizedOptions.name),
                getPrismaOptionsToken(normalizedOptions.name),
              ],
        global: normalizedOptions.name === undefined ? normalizedOptions.global : false,
        providers: createPrismaRuntimeProviders<TClient, TTransactionClient, TTransactionOptions>(
          {
            provide: getPrismaNormalizedOptionsToken(normalizedOptions.name),
            useValue: normalizedOptions,
          },
          normalizedOptions.name,
        ),
      },
      'PrismaRootModuleDefinition',
    );
  }

  /**
   * Registers Prisma providers from an async DI factory.
   *
   * @remarks Pass `name` in the registration options. Duplicate identities reject bootstrap before the factory runs.
   * @param options Async module options that resolve Prisma client/module configuration.
   * @returns A module definition that resolves async options once per application container.
   */
  static forRootAsync<
    TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
    TTransactionClient = InferPrismaTransactionClient<TClient>,
    TTransactionOptions = InferPrismaTransactionOptions<TClient>,
  >(options: PrismaAsyncModuleOptions<TClient, TTransactionClient, TTransactionOptions>): PrismaModuleType {
    const factory = options.useFactory;
    const normalizedName = normalizePrismaRegistrationName(options.name);

    if (normalizedName !== undefined && options.global) {
      throw new Error('Named Prisma registrations are scoped and cannot be registered globally.');
    }

    const normalizedOptionsProvider = {
      inject: options.inject,
      provide: getPrismaNormalizedOptionsToken(normalizedName),
      scope: 'singleton' as const,
      useFactory: async (...deps: unknown[]) => {
        const resolvedOptions = await factory(...deps);

        return normalizePrismaModuleOptions<TClient, TTransactionClient, TTransactionOptions>({
          ...resolvedOptions,
          global: options.global,
          name: normalizedName,
        });
      },
    };

    return definePrismaModule(
      {
        exports:
          normalizedName === undefined
            ? [PrismaService, getPrismaServiceToken(), getPrismaClientToken(), getPrismaOptionsToken()]
            : [
                getPrismaServiceToken(normalizedName),
                getPrismaClientToken(normalizedName),
                getPrismaOptionsToken(normalizedName),
              ],
        global: normalizedName === undefined ? (options.global ?? false) : false,
        providers: createPrismaRuntimeProviders<TClient, TTransactionClient, TTransactionOptions>(
          normalizedOptionsProvider,
          normalizedName,
        ),
      },
      'PrismaAsyncModuleDefinition',
    );
  }
}
