import type { Token } from '@fluojs/core';
import { getClassDiMetadata, normalizeFrameworkServiceToken } from '@fluojs/core/internal';

import { InvalidProviderError } from './errors.js';
import type { ClassType, ForwardRefToken, NormalizedProvider, OptionalInjectToken, Provider, Scope } from './types.js';

type ProviderObjectInput = {
  readonly inject?: unknown;
  readonly multi?: unknown;
  readonly provide?: Token | null;
  readonly resolverClass?: unknown;
  readonly scope?: unknown;
  readonly useClass?: unknown;
  readonly useExisting?: Token | null;
  readonly useFactory?: unknown;
  readonly useValue?: unknown;
};

type ValidatedProviderObject = ProviderObjectInput & { readonly provide: Token };
type NormalizedInjectToken = Token | ForwardRefToken | OptionalInjectToken;

function isClassConstructor(value: Provider): value is ClassType {
  return isConstructableFunction(value);
}

function isProviderObject(value: unknown): value is ProviderObjectInput {
  return typeof value === 'object' && value !== null;
}

function isClassType(value: unknown): value is ClassType {
  return isConstructableFunction(value);
}

function isFactoryFunction(value: unknown): value is (...deps: unknown[]) => unknown {
  return typeof value === 'function';
}

function isTokenResolver(value: unknown): value is () => Token {
  return typeof value === 'function';
}

function isConstructableFunction(value: unknown): value is ClassType {
  if (typeof value !== 'function') {
    return false;
  }

  try {
    Reflect.construct(Object, [], value);
    return true;
  } catch (error) {
    if (error instanceof TypeError) {
      return false;
    }

    throw error;
  }
}

function isToken(value: unknown): value is Token {
  return typeof value === 'string' || typeof value === 'symbol' || isConstructableFunction(value);
}

function isScope(value: unknown): value is Scope {
  return value === 'singleton' || value === 'request' || value === 'transient';
}

function assertProviderToken(provider: ProviderObjectInput): asserts provider is ValidatedProviderObject {
  if (!('provide' in provider) || !isToken(provider.provide)) {
    throw new InvalidProviderError(
      'Provider object must include a string, symbol, or constructable class provide token.',
    );
  }
}

function assertProviderStrategy(provider: ProviderObjectInput): void {
  const strategyCount =
    Number('useValue' in provider) +
    Number('useFactory' in provider) +
    Number('useClass' in provider) +
    Number('useExisting' in provider);

  if (strategyCount !== 1) {
    throw new InvalidProviderError(
      'Provider object must declare exactly one of useValue, useFactory, useClass, or useExisting.',
    );
  }
}

function assertObjectProvider(provider: ProviderObjectInput): asserts provider is ValidatedProviderObject {
  assertProviderToken(provider);
  assertProviderStrategy(provider);
}

function normalizeProviderScope(scope: unknown, providerToken: Token): Scope | undefined {
  if (scope === undefined) {
    return undefined;
  }

  if (isScope(scope)) {
    return scope;
  }

  throw new InvalidProviderError('Provider scope must be one of singleton, request, or transient.', {
    token: providerToken,
    scope: String(scope),
    hint: "Use the 'singleton', 'request', or 'transient' literal.",
  });
}

function normalizeProviderMulti(multi: unknown, providerToken: Token): boolean | undefined {
  if (multi === undefined || typeof multi === 'boolean') {
    return multi;
  }

  throw new InvalidProviderError('Provider multi must be a boolean when declared.', {
    token: providerToken,
    hint: 'Use multi: true for ordered contributions, or omit it for a single provider.',
  });
}

function normalizeInjectToken(token: unknown, providerToken: Token, index: number): NormalizedInjectToken {
  if (typeof token === 'object' && token !== null && '__forwardRef__' in token && token.__forwardRef__ === true) {
    if (!('forwardRef' in token) || !isTokenResolver(token.forwardRef)) {
      throw new InvalidProviderError(
        `Provider inject forwardRef wrapper at index ${String(index)} must expose a callable forwardRef function.`,
        {
          token: providerToken,
        },
      );
    }

    return Object.freeze<ForwardRefToken>({
      __forwardRef__: true,
      forwardRef: token.forwardRef,
    });
  }

  if (typeof token === 'object' && token !== null && '__optional__' in token && token.__optional__ === true) {
    if (!('token' in token) || !isToken(token.token)) {
      throw new InvalidProviderError(
        `Provider inject optional wrapper at index ${String(index)} must contain a valid token.`,
        {
          token: providerToken,
        },
      );
    }

    return Object.freeze<OptionalInjectToken>({
      __optional__: true,
      token: normalizeFrameworkServiceToken(token.token),
    });
  }

  if (isToken(token)) {
    return normalizeFrameworkServiceToken(token);
  }

  throw new InvalidProviderError(
    `Provider inject entry at index ${String(index)} must be a string, symbol, class, ForwardRef.create(), or Optional.create() token wrapper.`,
    {
      token: providerToken,
      hint: 'Check that every dependency token is defined, and use ForwardRef.create() for declaration-order cycles.',
    },
  );
}

function normalizeInject(inject: unknown, providerToken: Token): readonly NormalizedInjectToken[] {
  if (inject === undefined) {
    return [];
  }

  if (!Array.isArray(inject)) {
    throw new InvalidProviderError('Provider inject must be an array.', {
      token: providerToken,
      hint: 'Pass dependency tokens as inject: [DependencyA, DependencyB].',
    });
  }

  return inject.map((token, index) => normalizeInjectToken(token, providerToken, index));
}

function freezeNormalizedProvider<T>(provider: NormalizedProvider<T>): NormalizedProvider<T> {
  return Object.freeze({
    ...provider,
    inject: Object.freeze([...provider.inject]),
  });
}

/**
 * Validates and snapshots a public provider declaration for container registration.
 *
 * @param provider Provider declaration crossing the container registration boundary.
 * @returns An immutable provider record with normalized injection and scope fields.
 */
export function normalizeProvider(provider: Provider): NormalizedProvider {
  if (isClassConstructor(provider)) {
    const metadata = getClassDiMetadata(provider);

    return freezeNormalizedProvider({
      inject: normalizeInject(metadata?.inject, provider),
      provide: normalizeFrameworkServiceToken(provider),
      scope: normalizeProviderScope(metadata?.scope, provider) ?? 'singleton',
      type: 'class',
      useClass: provider,
    });
  }

  if (!isProviderObject(provider)) {
    throw new InvalidProviderError('Unsupported provider type.');
  }

  const objectProvider: ProviderObjectInput = provider;
  assertObjectProvider(objectProvider);
  const provide = normalizeFrameworkServiceToken(objectProvider.provide);
  const explicitScope = normalizeProviderScope(objectProvider.scope, provide);
  const multi = normalizeProviderMulti(objectProvider.multi, provide);

  if ('useValue' in objectProvider) {
    if (Object.hasOwn(objectProvider, 'inject')) {
      throw new InvalidProviderError('Value providers must not declare inject dependencies.', {
        token: objectProvider.provide,
      });
    }

    return freezeNormalizedProvider({
      inject: [],
      multi,
      provide,
      scope: explicitScope ?? 'singleton',
      type: 'value',
      useValue: objectProvider.useValue,
    });
  }

  if ('useFactory' in objectProvider) {
    if (!isFactoryFunction(objectProvider.useFactory)) {
      throw new InvalidProviderError('Factory provider useFactory must be a function.', { token: provide });
    }

    const { resolverClass } = objectProvider;

    if (resolverClass !== undefined && !isClassType(resolverClass)) {
      throw new InvalidProviderError('Factory provider resolverClass must be a constructor when declared.', {
        token: provide,
        hint: 'Pass the class whose @Scope(...) metadata the factory should inherit, or omit resolverClass.',
      });
    }

    const metadata = resolverClass ? getClassDiMetadata(resolverClass) : undefined;

    return freezeNormalizedProvider({
      inject: normalizeInject(objectProvider.inject, provide),
      multi,
      provide,
      resolverClass,
      scope: explicitScope ?? normalizeProviderScope(metadata?.scope, provide) ?? 'singleton',
      type: 'factory',
      useFactory: objectProvider.useFactory,
    });
  }

  if ('useClass' in objectProvider) {
    if (!isClassType(objectProvider.useClass)) {
      throw new InvalidProviderError('Class provider useClass must be a constructor.', { token: provide });
    }

    const metadata = getClassDiMetadata(objectProvider.useClass);

    return freezeNormalizedProvider({
      inject: normalizeInject(objectProvider.inject === undefined ? metadata?.inject : objectProvider.inject, provide),
      multi,
      provide,
      scope: explicitScope ?? normalizeProviderScope(metadata?.scope, provide) ?? 'singleton',
      type: 'class',
      useClass: objectProvider.useClass,
    });
  }

  if ('useExisting' in objectProvider) {
    if (!isToken(objectProvider.useExisting)) {
      throw new InvalidProviderError(
        'Alias provider useExisting must be a string, symbol, or constructable class token.',
        { token: provide },
      );
    }

    const useExisting = normalizeFrameworkServiceToken(objectProvider.useExisting);

    if (useExisting === provide) {
      throw new InvalidProviderError('Alias provider useExisting must not reference the alias token itself.', {
        token: provide,
        hint: 'Point useExisting at a different registered token.',
      });
    }

    return freezeNormalizedProvider({
      inject: [],
      multi,
      provide,
      scope: explicitScope ?? 'singleton',
      type: 'existing',
      useExisting,
    });
  }

  throw new InvalidProviderError(
    'Provider object must declare exactly one of useValue, useFactory, useClass, or useExisting.',
  );
}

/**
 * Validates provider declarations through the same normalization path used by `Container` registration.
 *
 * @param providers Provider declarations crossing an internal framework integration boundary.
 * @returns The original provider list after every declaration has passed canonical normalization.
 * @internal
 */
export function validateProviderInputs(providers: Provider[]): Provider[] {
  for (const provider of providers) {
    normalizeProvider(provider);
  }

  return providers;
}
