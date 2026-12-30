import { describe, expect, it } from 'vitest';

import { getModuleMetadata } from '@fluojs/core/internal';
import type { Provider } from '@fluojs/di';

import { AuthStrategyResolutionError } from './errors.js';
import { AuthGuard } from './guard.js';
import { AUTH_STRATEGY_REGISTRY, PASSPORT_OPTIONS } from './internal-tokens.js';
import { PassportModule } from './module.js';
import type { AuthStrategy } from './types.js';

function getPassportProviders(
  options: Parameters<typeof PassportModule.forRoot>[0],
  strategies: Parameters<typeof PassportModule.forRoot>[1],
): Provider[] {
  const metadata = getModuleMetadata(PassportModule.forRoot(options, strategies)) as {
    providers?: Provider[];
  };

  if (!Array.isArray(metadata.providers)) {
    throw new Error('Expected PassportModule.forRoot(...) to expose runtime providers.');
  }

  return metadata.providers;
}

describe('PassportModule.forRoot', () => {
  it('keeps registry and module options tokens internal to package wiring', async () => {
    const passport = await import('./index.js');

    expect(passport).not.toHaveProperty('AUTH_STRATEGY_REGISTRY');
    expect(passport).not.toHaveProperty('PASSPORT_OPTIONS');
  });

  it('throws when duplicate strategy names are registered', () => {
    class FirstStrategy implements AuthStrategy {
      async authenticate() {
        return { claims: {}, subject: 'first' };
      }
    }

    class SecondStrategy implements AuthStrategy {
      async authenticate() {
        return { claims: {}, subject: 'second' };
      }
    }

    expect(() =>
      PassportModule.forRoot({ defaultStrategy: 'jwt' }, [
        { name: 'jwt', token: FirstStrategy },
        { name: 'jwt', token: SecondStrategy },
      ]),
    ).toThrow(AuthStrategyResolutionError);
  });

  it('allows strategy names that shadow Object.prototype keys', () => {
    class ToStringStrategy implements AuthStrategy {
      async authenticate() {
        return { claims: {}, subject: 'to-string' };
      }
    }

    const providers = getPassportProviders({ defaultStrategy: 'toString' }, [
      { name: 'toString', token: ToStringStrategy },
    ]);

    const strategyRegistryProvider = providers.find(
      (provider: unknown) =>
        typeof provider === 'object' &&
        provider !== null &&
        'provide' in provider &&
        typeof provider.provide === 'symbol' &&
        provider.provide === AUTH_STRATEGY_REGISTRY,
    );

    if (!strategyRegistryProvider || !('useValue' in strategyRegistryProvider)) {
      throw new Error('Expected strategy registry provider to be present.');
    }

    const registry = strategyRegistryProvider.useValue as Record<string, unknown>;

    expect(Object.hasOwn(registry, 'toString')).toBe(true);
    expect(registry.toString).toBe(ToStringStrategy);
  });

  it('throws when duplicate prototype-shadowing strategy names are registered', () => {
    class FirstStrategy implements AuthStrategy {
      async authenticate() {
        return { claims: {}, subject: 'first' };
      }
    }

    class SecondStrategy implements AuthStrategy {
      async authenticate() {
        return { claims: {}, subject: 'second' };
      }
    }

    expect(() =>
      PassportModule.forRoot({ defaultStrategy: 'toString' }, [
        { name: 'toString', token: FirstStrategy },
        { name: 'toString', token: SecondStrategy },
      ]),
    ).toThrow(AuthStrategyResolutionError);
  });

  it('creates a module-first runtime definition that exports AuthGuard', () => {
    class JwtStrategy implements AuthStrategy {
      async authenticate() {
        return { claims: {}, subject: 'jwt-user' };
      }
    }

    const moduleDefinition = PassportModule.forRoot({ defaultStrategy: 'jwt' }, [{ name: 'jwt', token: JwtStrategy }]);

    const metadata = getModuleMetadata(moduleDefinition);

    expect(metadata?.exports).toContain(AuthGuard);
    expect(metadata?.providers).toEqual([
      {
        provide: PASSPORT_OPTIONS,
        useValue: { defaultStrategy: 'jwt' },
      },
      {
        provide: AUTH_STRATEGY_REGISTRY,
        useValue: { jwt: JwtStrategy },
      },
      AuthGuard,
    ]);
  });
});
