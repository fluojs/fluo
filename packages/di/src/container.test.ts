import { Inject, Scope as ScopeDecorator, type Token } from '@fluojs/core';
import { defineFrameworkServiceIdentity } from '@fluojs/core/internal';
import { describe, expect, it, vi } from 'vitest';

import { Container } from './container.js';
import {
  CircularDependencyError,
  ContainerResolutionError,
  DuplicateProviderError,
  InvalidProviderError,
  RequestScopeResolutionError,
  ScopeMismatchError,
} from './errors.js';
import { ForwardRef, Optional, type Provider } from './types.js';

function defineCompatibleCopies(copyA: Function, copyB: Function, id: string): void {
  defineFrameworkServiceIdentity(copyA, { id, version: 1 });
  defineFrameworkServiceIdentity(copyB, { id, version: 1 });
}

describe('Container', () => {
  it('caches singleton providers', async () => {
    class Logger {}

    const container = new Container().register(Logger);

    const first = await container.resolve(Logger);
    const second = await container.resolve(Logger);

    expect(first).toBe(second);
  });

  it('resolves an explicitly designated compatible framework service copy to its owner instance', async () => {
    const disposed = vi.fn();

    class ServiceCopyA {
      onDestroy(): void {
        disposed();
      }
    }

    class ServiceCopyB {}

    class Consumer {
      constructor(readonly service: ServiceCopyB) {}
    }

    defineFrameworkServiceIdentity(ServiceCopyA, {
      id: '@fluojs/test/service',
      version: 1,
    });
    defineFrameworkServiceIdentity(ServiceCopyB, {
      id: '@fluojs/test/service',
      version: 1,
    });

    const container = new Container().register(ServiceCopyA, {
      provide: Consumer,
      useClass: Consumer,
      inject: [ServiceCopyB],
    });

    const resolvedCopy = await container.resolve(ServiceCopyB);
    const consumer = await container.resolve(Consumer);

    expect(consumer.service).toBe(resolvedCopy);

    await container.dispose();

    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('keeps unmarked same-name classes and incompatible framework contracts distinct', async () => {
    const UserServiceA = class UserService {};
    const UserServiceB = class UserService {};
    class CompatibleService {}
    class IncompatibleService {}

    defineFrameworkServiceIdentity(CompatibleService, {
      id: '@fluojs/test/service',
      version: 1,
    });
    defineFrameworkServiceIdentity(IncompatibleService, {
      id: '@fluojs/test/service',
      version: 2,
    });

    const container = new Container().register(UserServiceA, CompatibleService);

    await expect(container.resolve(UserServiceB)).rejects.toThrow('No provider registered');
    await expect(container.resolve(IncompatibleService)).rejects.toThrow('No provider registered');
  });

  it('normalizes compatible copies through useClass, useExisting, useFactory, and override providers', async () => {
    class OwnerCopyA {
      readonly owner = 'copy-a';
    }
    class OwnerCopyB {}
    class AliasCopyA {}
    class AliasCopyB {}
    class FactoryCopyA {}
    class FactoryCopyB {}

    defineCompatibleCopies(OwnerCopyA, OwnerCopyB, '@fluojs/test/owner');
    defineCompatibleCopies(AliasCopyA, AliasCopyB, '@fluojs/test/alias');
    defineCompatibleCopies(FactoryCopyA, FactoryCopyB, '@fluojs/test/factory');

    const container = new Container().register(
      { provide: OwnerCopyA, useClass: OwnerCopyA },
      { provide: AliasCopyA, useExisting: OwnerCopyB },
      {
        provide: FactoryCopyA,
        useFactory: (owner) => owner,
        inject: [OwnerCopyB],
      },
    );
    const owner = await container.resolve(OwnerCopyA);

    expect(container.has(OwnerCopyB)).toBe(true);
    expect(container.has(FactoryCopyB)).toBe(true);
    expect(await container.resolve(OwnerCopyB)).toBe(owner);
    expect(await container.resolve(AliasCopyB)).toBe(owner);
    expect(await container.resolve(FactoryCopyB)).toBe(owner);
    expect(container.inspectResolutionState().registrations).toHaveLength(3);
    expect(container.inspectResolutionState().singletonCache).toHaveLength(2);

    const replacement = { owner: 'override-copy-b' };
    container.override({ provide: OwnerCopyB, useValue: replacement });

    await expect(container.resolve(OwnerCopyA)).resolves.toBe(replacement);
    expect(container.inspectResolutionState().registrations).toHaveLength(3);
  });

  it('keeps one compatible-copy singleton cache entry through override and disposal', async () => {
    class ServiceCopyA {}
    class ServiceCopyB {}

    defineCompatibleCopies(ServiceCopyA, ServiceCopyB, '@fluojs/test/override-cache');

    const destroyFirst = vi.fn();
    const destroySecond = vi.fn();
    const first = { onDestroy: destroyFirst, version: 'first' };
    const second = { onDestroy: destroySecond, version: 'second' };
    const container = new Container().register({
      provide: ServiceCopyA,
      useFactory: () => first,
    });

    expect(await container.resolve(ServiceCopyB)).toBe(first);
    expect(await container.resolve(ServiceCopyA)).toBe(first);
    expect(container.inspectResolutionState().registrations).toHaveLength(1);
    expect(container.inspectResolutionState().singletonCache).toHaveLength(1);

    container.override({
      provide: ServiceCopyB,
      useFactory: () => second,
    });

    expect(await container.resolve(ServiceCopyA)).toBe(second);
    expect(await container.resolve(ServiceCopyB)).toBe(second);
    expect(destroyFirst).toHaveBeenCalledTimes(1);
    expect(container.inspectResolutionState().singletonCache).toHaveLength(1);

    await container.dispose();
    await container.dispose();

    expect(destroyFirst).toHaveBeenCalledTimes(1);
    expect(destroySecond).toHaveBeenCalledTimes(1);
  });

  it('preserves compatible-copy multi-provider order and one-owner disposal', async () => {
    const disposed = vi.fn();

    class PluginCopyA {
      onDestroy(): void {
        disposed();
      }
    }
    class PluginCopyB {}

    defineCompatibleCopies(PluginCopyA, PluginCopyB, '@fluojs/test/multi-plugin');

    const container = new Container().register(
      { provide: PluginCopyA, useValue: 'first', multi: true },
      { provide: PluginCopyB, useClass: PluginCopyA, multi: true },
      { provide: PluginCopyA, useValue: 'third', multi: true },
    );
    await expect(container.resolve(PluginCopyB)).resolves.toEqual(['first', expect.any(PluginCopyA), 'third']);

    container.override(
      { provide: PluginCopyB, useValue: 'replacement-first', multi: true },
      { provide: PluginCopyA, useValue: 'replacement-second', multi: true },
    );

    await expect(container.resolve(PluginCopyA)).resolves.toEqual(['replacement-first', 'replacement-second']);

    await container.dispose();

    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('keeps compatible-copy request and transient cache ownership scoped to their providers', async () => {
    class RequestCopyA {}
    class RequestCopyB {}
    class TransientCopyA {}
    class TransientCopyB {}

    defineCompatibleCopies(RequestCopyA, RequestCopyB, '@fluojs/test/request-cache');
    defineCompatibleCopies(TransientCopyA, TransientCopyB, '@fluojs/test/transient-cache');

    const root = new Container().register(
      { provide: RequestCopyA, scope: 'request', useClass: RequestCopyA },
      { provide: TransientCopyA, scope: 'transient', useClass: TransientCopyA },
    );
    const requestA = root.createRequestScope();
    const requestB = root.createRequestScope();
    const [firstRequestA, secondRequestA, firstRequestB, transientOne, transientTwo] = await Promise.all([
      requestA.resolve(RequestCopyB),
      requestA.resolve(RequestCopyA),
      requestB.resolve(RequestCopyB),
      root.resolve(TransientCopyB),
      root.resolve(TransientCopyA),
    ]);

    expect(firstRequestA).toBe(secondRequestA);
    expect(firstRequestA).not.toBe(firstRequestB);
    expect(transientOne).not.toBe(transientTwo);
  });

  it('retains cycle and scope protections when the requested token is a compatible copy', async () => {
    class RequestCopyA {}
    class RequestCopyB {}
    class CycleCopyA {}
    class CycleCopyB {}
    class SingletonConsumer {
      constructor(readonly requestDependency: RequestCopyB) {}
    }

    defineCompatibleCopies(RequestCopyA, RequestCopyB, '@fluojs/test/request-scope');
    defineCompatibleCopies(CycleCopyA, CycleCopyB, '@fluojs/test/cycle');

    const scoped = new Container().register(
      {
        provide: RequestCopyA,
        scope: 'request',
        useClass: RequestCopyA,
      },
      {
        provide: SingletonConsumer,
        useClass: SingletonConsumer,
        inject: [RequestCopyB],
      },
    );
    const cyclic = new Container().register({
      provide: CycleCopyA,
      useClass: CycleCopyA,
      inject: [CycleCopyB],
    });

    await expect(scoped.resolve(RequestCopyB)).rejects.toThrow(RequestScopeResolutionError);
    expect(scoped.hasRequestScopedDependency(RequestCopyB)).toBe(true);
    expect(scoped.hasRequestScopedDependency(SingletonConsumer)).toBe(true);
    await expect(scoped.resolve(SingletonConsumer)).rejects.toThrow(ScopeMismatchError);
    await expect(cyclic.resolve(CycleCopyB)).rejects.toThrow(CircularDependencyError);
  });

  it('supports factory providers with injected dependencies', async () => {
    class Logger {
      log(message: string) {
        return `logged:${message}`;
      }
    }

    const output = Symbol('output');

    const container = new Container().register(Logger, {
      provide: output,
      useFactory: (logger) => (logger as Logger).log('ok'),
      inject: [Logger],
    });

    expect(await container.resolve(output)).toBe('logged:ok');
  });

  it('keeps request-scoped providers unique per request scope', async () => {
    let created = 0;

    class RequestStore {
      readonly id = ++created;
    }

    const root = new Container().register({
      provide: RequestStore,
      scope: 'request',
      useClass: RequestStore,
    });

    await expect(root.resolve(RequestStore)).rejects.toThrow('outside request scope');

    const requestA = root.createRequestScope();
    const requestB = root.createRequestScope();

    const a1 = await requestA.resolve(RequestStore);
    const a2 = await requestA.resolve(RequestStore);
    const b1 = await requestB.resolve(RequestStore);

    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
  });

  it('tracks request scopes only after request-local state is actually materialized', async () => {
    class RootSingleton {}
    class RequestStore {}

    const root = new Container().register(RootSingleton, {
      provide: RequestStore,
      scope: 'request',
      useClass: RequestStore,
    });
    const rootInternals = root as unknown as { childScopes?: Set<Container> };
    const requestScope = root.createRequestScope();

    expect(rootInternals.childScopes).toBeUndefined();

    await requestScope.resolve(RootSingleton);

    expect(rootInternals.childScopes).toBeUndefined();

    await requestScope.resolve(RequestStore);

    expect(rootInternals.childScopes?.size).toBe(1);

    await requestScope.dispose();

    expect(rootInternals.childScopes?.size ?? 0).toBe(0);
  });

  it('rejects untouched request scopes once the root container is disposed', async () => {
    class RootSingleton {}

    const root = new Container().register(RootSingleton);
    const requestScope = root.createRequestScope();

    await root.dispose();

    await expect(requestScope.resolve(RootSingleton)).rejects.toThrow('Container has been disposed');
  });

  it('supports @Inject and @Scope metadata for dependency tokens and scope', async () => {
    class Logger {}

    @Inject(Logger)
    @ScopeDecorator('request')
    class RequestService {
      constructor(readonly logger: Logger) {}
    }

    const root = new Container().register(Logger, RequestService);

    await expect(root.resolve(RequestService)).rejects.toThrow('outside request scope');

    const requestScope = root.createRequestScope();
    const first = await requestScope.resolve(RequestService);
    const second = await requestScope.resolve(RequestService);

    expect(first).toBe(second);
    expect(first.logger).toBeInstanceOf(Logger);
  });

  it('accepts Scope constants in both decorator and provider registrations', async () => {
    class Logger {}

    @Inject(Logger)
    @ScopeDecorator('request')
    class RequestService {
      constructor(readonly logger: Logger) {}
    }

    let created = 0;
    class TransientService {
      readonly id = ++created;
    }

    const root = new Container().register(Logger, RequestService, {
      provide: TransientService,
      scope: 'transient',
      useClass: TransientService,
    });

    await expect(root.resolve(RequestService)).rejects.toThrow('outside request scope');

    const requestScope = root.createRequestScope();
    const requestScoped = await requestScope.resolve(RequestService);
    const firstTransient = await requestScope.resolve(TransientService);
    const secondTransient = await requestScope.resolve(TransientService);

    expect(requestScoped.logger).toBeInstanceOf(Logger);
    expect(firstTransient).not.toBe(secondTransient);
  });

  describe('transient scope', () => {
    it('creates a new instance on every resolve', async () => {
      let created = 0;

      class TransientService {
        readonly id = ++created;
      }

      const container = new Container().register({
        provide: TransientService,
        scope: 'transient',
        useClass: TransientService,
      });

      const first = await container.resolve(TransientService);
      const second = await container.resolve(TransientService);

      expect(first).not.toBe(second);
      expect(first.id).toBe(1);
      expect(second.id).toBe(2);
    });

    it('supports @Scope decorator for transient services', async () => {
      let created = 0;

      @ScopeDecorator('transient')
      class TransientCounter {
        readonly id = ++created;
      }

      const container = new Container().register(TransientCounter);

      const first = await container.resolve(TransientCounter);
      const second = await container.resolve(TransientCounter);

      expect(first).not.toBe(second);
    });

    it('resolves transient providers from within request scope containers', async () => {
      let created = 0;

      class TransientService {
        readonly id = ++created;
      }

      const root = new Container().register({
        provide: TransientService,
        scope: 'transient',
        useClass: TransientService,
      });

      const requestScope = root.createRequestScope();

      const a = await requestScope.resolve(TransientService);
      const b = await requestScope.resolve(TransientService);

      expect(a).not.toBe(b);
    });

    it('allows a singleton to depend on a transient provider', async () => {
      class TransientDep {
        readonly value = 'dep';
      }

      class SingletonService {
        constructor(readonly dep: TransientDep) {}
      }

      const container = new Container().register(
        { provide: TransientDep, scope: 'transient', useClass: TransientDep },
        { provide: SingletonService, useClass: SingletonService, inject: [TransientDep] },
      );

      const instance = await container.resolve(SingletonService);

      expect(instance.dep.value).toBe('dep');
    });

    it('throws ScopeMismatchError when a singleton depends on a request-scoped provider', async () => {
      class RequestDep {}

      class SingletonService {
        constructor(readonly dep: RequestDep) {}
      }

      const container = new Container().register(
        { provide: RequestDep, scope: 'request', useClass: RequestDep },
        { provide: SingletonService, useClass: SingletonService, inject: [RequestDep] },
      );

      await expect(container.resolve(SingletonService)).rejects.toThrow(ScopeMismatchError);
    });

    it('throws ScopeMismatchError when a singleton depends on a transient chain that reaches request scope', async () => {
      class RequestDep {}

      class TransientDep {
        constructor(readonly dep: RequestDep) {}
      }

      class SingletonService {
        constructor(readonly dep: TransientDep) {}
      }

      const container = new Container().register(
        { provide: RequestDep, scope: 'request', useClass: RequestDep },
        { provide: TransientDep, scope: 'transient', useClass: TransientDep, inject: [RequestDep] },
        { provide: SingletonService, useClass: SingletonService, inject: [TransientDep] },
      );

      await expect(container.resolve(SingletonService)).rejects.toThrow(ScopeMismatchError);
    });

    it('throws ScopeMismatchError when a singleton depends on a factory chain that reaches request scope', async () => {
      const FACTORY_TOKEN = Symbol('FactoryDep');

      class RequestDep {}

      class SingletonService {
        constructor(readonly dep: unknown) {}
      }

      const container = new Container().register(
        { provide: RequestDep, scope: 'request', useClass: RequestDep },
        { provide: FACTORY_TOKEN, scope: 'transient', useFactory: (dep: unknown) => dep, inject: [RequestDep] },
        { provide: SingletonService, useClass: SingletonService, inject: [FACTORY_TOKEN] },
      );

      await expect(container.resolve(SingletonService)).rejects.toThrow(ScopeMismatchError);
    });
  });

  describe('circular dependency detection', () => {
    it('throws CircularDependencyError for a direct cycle (A -> A)', async () => {
      const token = Symbol('SelfRef');

      const container = new Container().register({
        provide: token,
        useFactory: async (dep: unknown) => dep,
        inject: [token],
      });

      await expect(container.resolve(token)).rejects.toThrow(CircularDependencyError);
    });

    it('throws CircularDependencyError for a two-node cycle (A -> B -> A)', async () => {
      class ServiceA {
        constructor(public b: ServiceB) {}
      }

      class ServiceB {
        constructor(public a: ServiceA) {}
      }

      const container = new Container().register(
        { provide: ServiceA, useClass: ServiceA, inject: [ServiceB] },
        { provide: ServiceB, useClass: ServiceB, inject: [ServiceA] },
      );

      await expect(container.resolve(ServiceA)).rejects.toThrow(CircularDependencyError);
    });

    it('includes the full token path in the error message', async () => {
      class Alpha {
        constructor(public b: Beta) {}
      }

      class Beta {
        constructor(public a: Alpha) {}
      }

      const container = new Container().register(
        { provide: Alpha, useClass: Alpha, inject: [Beta] },
        { provide: Beta, useClass: Beta, inject: [Alpha] },
      );

      const error = await container.resolve(Alpha).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(CircularDependencyError);
      expect((error as CircularDependencyError).message).toContain('Alpha');
      expect((error as CircularDependencyError).message).toContain('Beta');
    });

    it('does not throw for a valid non-circular diamond dependency', async () => {
      class Shared {}

      class Left {
        constructor(public shared: Shared) {}
      }

      class Right {
        constructor(public shared: Shared) {}
      }

      class Root {
        constructor(
          public left: Left,
          public right: Right,
        ) {}
      }

      const container = new Container().register(
        Shared,
        { provide: Left, useClass: Left, inject: [Shared] },
        { provide: Right, useClass: Right, inject: [Shared] },
        { provide: Root, useClass: Root, inject: [Left, Right] },
      );

      const root = await container.resolve(Root);

      expect(root).toBeInstanceOf(Root);
      expect(root.left).toBeInstanceOf(Left);
      expect(root.right).toBeInstanceOf(Right);
      expect(root.left.shared).toBe(root.right.shared);
    });

    it('resolves circular dependency between two providers using forwardRef', async () => {
      class ServiceA {
        constructor(public b: ServiceB) {}
      }

      class ServiceB {
        value = 'b';
      }

      const container = new Container().register(
        { provide: ServiceA, useClass: ServiceA, inject: [ForwardRef.create(() => ServiceB)] },
        { provide: ServiceB, useClass: ServiceB, inject: [] },
      );

      const a = await container.resolve(ServiceA);

      expect(a).toBeInstanceOf(ServiceA);
      expect(a.b).toBeInstanceOf(ServiceB);
      expect(a.b.value).toBe('b');
    });

    it('memoizes forwardRef token lookup across repeated singleton resolutions', async () => {
      class ServiceA {
        constructor(public b: ServiceB) {}
      }

      class ServiceB {}

      const resolveServiceB = vi.fn(() => ServiceB);
      const container = new Container().register(
        { provide: ServiceA, useClass: ServiceA, inject: [ForwardRef.create(resolveServiceB)] },
        { provide: ServiceB, useClass: ServiceB, inject: [] },
      );

      const first = await container.resolve(ServiceA);
      const second = await container.resolve(ServiceA);

      expect(first).toBe(second);
      expect(resolveServiceB).toHaveBeenCalledTimes(1);
    });

    it('memoizes forwardRef token lookup when the resolved token is an empty string', async () => {
      const emptyToken = '';

      class ServiceA {
        constructor(readonly value: string) {}
      }

      const resolveEmptyToken = vi.fn(() => emptyToken);
      const container = new Container().register(
        { provide: emptyToken, useValue: 'empty-token-value' },
        { provide: ServiceA, scope: 'transient', useClass: ServiceA, inject: [ForwardRef.create(resolveEmptyToken)] },
      );

      expect(container.has(emptyToken)).toBe(true);

      const first = await container.resolve(ServiceA);
      const second = await container.resolve(ServiceA);

      expect(first).not.toBe(second);
      expect(first.value).toBe('empty-token-value');
      expect(second.value).toBe('empty-token-value');
      expect(resolveEmptyToken).toHaveBeenCalledTimes(1);
    });

    it('fails fast for a true circular dependency even when both sides use forwardRef', async () => {
      class ServiceA {
        constructor(public b: ServiceB) {}
      }

      class ServiceB {
        constructor(public a: ServiceA) {}
      }

      const container = new Container().register(
        { provide: ServiceA, useClass: ServiceA, inject: [ForwardRef.create(() => ServiceB)] },
        { provide: ServiceB, useClass: ServiceB, inject: [ForwardRef.create(() => ServiceA)] },
      );

      await expect(container.resolve(ServiceA)).rejects.toThrow(CircularDependencyError);
    });

    it('throws CircularDependencyError for a deep cycle (A -> B -> C -> A)', async () => {
      class ServiceA {
        constructor(public b: ServiceB) {}
      }

      class ServiceB {
        constructor(public c: ServiceC) {}
      }

      class ServiceC {
        constructor(public a: ServiceA) {}
      }

      const container = new Container().register(
        { provide: ServiceA, useClass: ServiceA, inject: [ServiceB] },
        { provide: ServiceB, useClass: ServiceB, inject: [ServiceC] },
        { provide: ServiceC, useClass: ServiceC, inject: [ServiceA] },
      );

      const error = await container.resolve(ServiceA).catch((value: unknown) => value);

      expect(error).toBeInstanceOf(CircularDependencyError);
      expect((error as CircularDependencyError).message).toContain('ServiceA');
      expect((error as CircularDependencyError).message).toContain('ServiceB');
      expect((error as CircularDependencyError).message).toContain('ServiceC');
    });
  });

  describe('duplicate provider detection', () => {
    it('throws DuplicateProviderError when registering the same token twice', async () => {
      class MyService {}

      expect(() => new Container().register(MyService, MyService)).toThrow(DuplicateProviderError);
    });

    it('allows override() to silently replace an existing provider', async () => {
      const token = Symbol('config');

      const container = new Container()
        .register({ provide: token, useValue: 'original' })
        .override({ provide: token, useValue: 'overridden' });

      expect(await container.resolve(token)).toBe('overridden');
    });

    it('invalidates singleton cache when overriding a previously resolved provider', async () => {
      const token = Symbol('cache-token');
      const container = new Container().register({ provide: token, useValue: { value: 'first' } });

      const first = await container.resolve<{ value: string }>(token);

      container.override({ provide: token, useValue: { value: 'second' } });

      const second = await container.resolve<{ value: string }>(token);

      expect(first).toEqual({ value: 'first' });
      expect(second).toEqual({ value: 'second' });
      expect(first).not.toBe(second);
    });

    it('invalidates materialized request-scope children when overriding a parent request-scoped provider', async () => {
      const token = Symbol('request-cache-token');
      let created = 0;

      const root = new Container().register({
        provide: token,
        scope: 'request',
        useFactory: () => ({ value: `first-${++created}` }),
      });
      const requestScope = root.createRequestScope();

      const first = await requestScope.resolve<{ value: string }>(token);

      root.override({
        provide: token,
        scope: 'request',
        useFactory: () => ({ value: `second-${++created}` }),
      });

      const second = await requestScope.resolve<{ value: string }>(token);

      expect(first).toEqual({ value: 'first-1' });
      expect(second).toEqual({ value: 'second-2' });
      expect(first).not.toBe(second);
    });

    it('resolves transient dependency graphs against the latest override', async () => {
      const CONFIG = Symbol('Config');

      class Consumer {
        constructor(readonly config: string) {}
      }

      const container = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: Consumer, scope: 'transient', useClass: Consumer, inject: [CONFIG] },
      );

      const beforeOverride = await container.resolve<Consumer>(Consumer);

      container.override({ provide: CONFIG, useValue: 'after-override' });

      const afterOverride = await container.resolve<Consumer>(Consumer);

      expect(beforeOverride.config).toBe('before-override');
      expect(afterOverride.config).toBe('after-override');
    });

    it('invalidates cached singleton consumers when an already-resolved dependency is overridden', async () => {
      const CONFIG = Symbol('Config');

      class Consumer {
        constructor(readonly config: string) {}
      }

      const container = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: Consumer, useClass: Consumer, inject: [CONFIG] },
      );

      const beforeOverride = await container.resolve<Consumer>(Consumer);

      container.override({ provide: CONFIG, useValue: 'after-override' });

      const afterOverride = await container.resolve<Consumer>(Consumer);

      expect(beforeOverride.config).toBe('before-override');
      expect(afterOverride.config).toBe('after-override');
      expect(afterOverride).not.toBe(beforeOverride);
    });

    it('invalidates cached singleton consumers through alias dependencies when a target is overridden', async () => {
      const CONFIG = Symbol('Config');
      const CONFIG_ALIAS = Symbol('ConfigAlias');

      class Consumer {
        constructor(readonly config: string) {}
      }

      const container = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: CONFIG_ALIAS, useExisting: CONFIG },
        { provide: Consumer, useClass: Consumer, inject: [CONFIG_ALIAS] },
      );

      const beforeOverride = await container.resolve<Consumer>(Consumer);

      container.override({ provide: CONFIG, useValue: 'after-override' });

      const afterOverride = await container.resolve<Consumer>(Consumer);

      expect(beforeOverride.config).toBe('before-override');
      expect(afterOverride.config).toBe('after-override');
      expect(afterOverride).not.toBe(beforeOverride);
    });

    it('invalidates cached singleton consumers through multi-provider dependencies when a target is overridden', async () => {
      const CONFIG = Symbol('Config');
      const PLUGINS = Symbol('Plugins');

      class Plugin {
        constructor(readonly config: string) {}
      }

      class Consumer {
        constructor(readonly plugins: Plugin[]) {}
      }

      const container = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: PLUGINS, useClass: Plugin, inject: [CONFIG], multi: true },
        { provide: Consumer, useClass: Consumer, inject: [PLUGINS] },
      );

      const beforeOverride = await container.resolve<Consumer>(Consumer);

      container.override({ provide: CONFIG, useValue: 'after-override' });

      const afterOverride = await container.resolve<Consumer>(Consumer);

      expect(beforeOverride.plugins[0]?.config).toBe('before-override');
      expect(afterOverride.plugins[0]?.config).toBe('after-override');
      expect(afterOverride).not.toBe(beforeOverride);
      expect(afterOverride.plugins[0]).not.toBe(beforeOverride.plugins[0]);
    });

    it('invalidates materialized request-scope consumers when a parent dependency is overridden', async () => {
      const CONFIG = Symbol('Config');

      class RequestConsumer {
        constructor(readonly config: string) {}
      }

      const root = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: RequestConsumer, scope: 'request', useClass: RequestConsumer, inject: [CONFIG] },
      );
      const requestScope = root.createRequestScope();

      const beforeOverride = await requestScope.resolve<RequestConsumer>(RequestConsumer);

      root.override({ provide: CONFIG, useValue: 'after-override' });

      const afterOverride = await requestScope.resolve<RequestConsumer>(RequestConsumer);

      expect(beforeOverride.config).toBe('before-override');
      expect(afterOverride.config).toBe('after-override');
      expect(afterOverride).not.toBe(beforeOverride);
    });

    it('invalidates nested request-scope descendants when an ancestor dependency is overridden', async () => {
      const CONFIG = Symbol('NestedConfig');

      class RequestConsumer {
        constructor(readonly config: string) {}
      }

      const root = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: RequestConsumer, scope: 'request', useClass: RequestConsumer, inject: [CONFIG] },
      );
      const parentScope = root.createRequestScope();
      const descendantScope = parentScope.createRequestScope();

      const beforeOverride = await descendantScope.resolve<RequestConsumer>(RequestConsumer);

      root.override({ provide: CONFIG, useValue: 'after-override' });

      const afterOverride = await descendantScope.resolve<RequestConsumer>(RequestConsumer);

      expect(beforeOverride.config).toBe('before-override');
      expect(afterOverride.config).toBe('after-override');
      expect(afterOverride).not.toBe(beforeOverride);
    });

    it('replaces existing multi providers when overriding a token', async () => {
      const token = Symbol('plugins');
      const container = new Container().register(
        { provide: token, useValue: 'a', multi: true },
        { provide: token, useValue: 'b', multi: true },
      );

      expect(await container.resolve<string[]>(token)).toEqual(['a', 'b']);

      container.override({ provide: token, useValue: 'single' });

      expect(await container.resolve<string>(token)).toBe('single');
    });

    it('replaces a multi-provider set with every replacement passed in one override call', async () => {
      const token = Symbol('plugins');
      const container = new Container().register(
        { provide: token, useValue: 'original-a', multi: true },
        { provide: token, useValue: 'original-b', multi: true },
      );

      await expect(container.resolve<string[]>(token)).resolves.toEqual(['original-a', 'original-b']);

      container.override(
        { provide: token, useValue: 'replacement-a', multi: true },
        { provide: token, useValue: 'replacement-b', multi: true },
      );

      await expect(container.resolve<string[]>(token)).resolves.toEqual(['replacement-a', 'replacement-b']);
    });

    it('rejects ambiguous override calls that mix single and multi providers for one token', () => {
      const token = Symbol('plugins');
      const container = new Container().register({ provide: token, useValue: 'original', multi: true });

      expect(() =>
        container.override(
          { provide: token, useValue: 'replacement-a', multi: true },
          { provide: token, useValue: 'replacement-b' },
        ),
      ).toThrow(DuplicateProviderError);
    });

    it('throws DuplicateProviderError when registering a single provider after multi providers for the same token', () => {
      const token = Symbol('plugins');

      expect(() =>
        new Container().register({ provide: token, useValue: 'a', multi: true }, { provide: token, useValue: 'b' }),
      ).toThrow(DuplicateProviderError);
    });

    it('throws DuplicateProviderError when registering a multi provider after a single provider for the same token', () => {
      const token = Symbol('plugins');

      expect(() =>
        new Container().register({ provide: token, useValue: 'a' }, { provide: token, useValue: 'b', multi: true }),
      ).toThrow(DuplicateProviderError);
    });

    it('keeps root singleton cache isolated when overriding in a request scope', async () => {
      const token = Symbol('singleton-token');
      const rootSingleton = { value: 'root' };
      const requestOverride = { value: 'request' };

      const root = new Container().register({ provide: token, useValue: rootSingleton });
      const requestScope = root.createRequestScope();

      const rootBeforeOverride = await root.resolve<{ value: string }>(token);

      requestScope.override({ provide: token, useValue: requestOverride });

      const requestResolved = await requestScope.resolve<{ value: string }>(token);
      const rootAfterOverride = await root.resolve<{ value: string }>(token);
      const secondRequestScope = root.createRequestScope();
      const secondRequestResolved = await secondRequestScope.resolve<{ value: string }>(token);

      expect(rootBeforeOverride).toBe(rootSingleton);
      expect(rootAfterOverride).toBe(rootBeforeOverride);
      expect(requestResolved).toBe(requestOverride);
      expect(requestResolved).not.toBe(rootAfterOverride);
      expect(secondRequestResolved).toBe(rootAfterOverride);
    });

    it('does not let request-scope overrides poison a root singleton dependency graph', async () => {
      class ConfigService {
        constructor(readonly value: string) {}
      }

      class RootSingletonConsumer {
        constructor(readonly config: ConfigService) {}
      }

      const root = new Container().register(
        { provide: ConfigService, useFactory: () => new ConfigService('root-config') },
        { provide: RootSingletonConsumer, useClass: RootSingletonConsumer, inject: [ConfigService] },
      );

      const requestScope = root.createRequestScope();
      requestScope.override({ provide: ConfigService, useFactory: () => new ConfigService('request-config') });

      const requestResolved = await requestScope.resolve(RootSingletonConsumer);
      const rootResolved = await root.resolve(RootSingletonConsumer);
      const secondRequestResolved = await root.createRequestScope().resolve(RootSingletonConsumer);

      expect(requestResolved).toBe(rootResolved);
      expect(rootResolved).toBe(secondRequestResolved);
      expect(rootResolved.config.value).toBe('root-config');
      expect(requestResolved.config.value).not.toBe('request-config');
    });

    it('throws ScopeMismatchError when registering a singleton on a request scope container', () => {
      const token = Symbol('singleton-token');
      const root = new Container();
      const requestScope = root.createRequestScope();

      expect(() => requestScope.register({ provide: token, useValue: 'request-only' })).toThrow(ScopeMismatchError);
    });

    it('throws ScopeMismatchError when registering singleton multi providers on a request scope container', () => {
      const token = Symbol('singleton-multi-token');
      const root = new Container();
      const requestScope = root.createRequestScope();

      expect(() => requestScope.register({ provide: token, useValue: 'request-only', multi: true })).toThrow(
        ScopeMismatchError,
      );
    });
  });

  describe('provider validation', () => {
    it('throws InvalidProviderError when an object provider omits provide', () => {
      const provider = { useValue: 'missing-token' } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('provide token');
    });

    it('throws InvalidProviderError when an object provider uses null provide', () => {
      const provider = { provide: null, useValue: 'missing-token' } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('provide token');
    });

    it('throws InvalidProviderError when an object provider uses undefined provide', () => {
      const provider = { provide: undefined, useValue: 'missing-token' } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('provide token');
    });

    it('throws InvalidProviderError when an object provider has no strategy', () => {
      const provider = { provide: Symbol('strategy-less-provider') } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('exactly one');
    });

    it('throws InvalidProviderError when an object provider has more than one strategy', () => {
      const token = Symbol('ambiguous-provider');
      const provider = { provide: token, useValue: 'value', useFactory: () => 'factory' } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('exactly one');
    });

    it('throws InvalidProviderError when useFactory is not callable', () => {
      const token = Symbol('invalid-factory');
      const provider = { provide: token, useFactory: 'factory' } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('useFactory');
    });

    it('throws InvalidProviderError when useClass is not callable', () => {
      const token = Symbol('invalid-class');
      const provider = { provide: token, useClass: 'Service' } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('useClass');
    });

    it('throws InvalidProviderError when useExisting is nullish', () => {
      const token = Symbol('invalid-alias');
      const provider = { provide: token, useExisting: undefined } as unknown as Provider;

      expect(() => new Container().register(provider)).toThrow(InvalidProviderError);
      expect(() => new Container().register(provider)).toThrow('useExisting');
    });
  });

  describe('inject wrapper immutability', () => {
    it('returns frozen forwardRef and optional wrapper tokens', () => {
      class Logger {}
      class MutatedLogger {}

      const forwardLogger = ForwardRef.create(() => Logger);
      const optionalLogger = Optional.create(Logger);

      expect(Object.isFrozen(forwardLogger)).toBe(true);
      expect(Object.isFrozen(optionalLogger)).toBe(true);
      expect(Reflect.set(forwardLogger, 'forwardRef', () => MutatedLogger)).toBe(false);
      expect(Reflect.set(optionalLogger, 'token', MutatedLogger)).toBe(false);
      expect(forwardLogger.forwardRef()).toBe(Logger);
      expect(optionalLogger.token).toBe(Logger);
    });

    it('snapshots and freezes provider inject wrappers before caller mutations can affect resolution', async () => {
      type MutableForwardRefToken<T = unknown> = {
        __forwardRef__: true;
        forwardRef: () => Token<T>;
      };
      type MutableOptionalInjectToken<T = unknown> = {
        __optional__: true;
        token: Token<T>;
      };

      class Logger {}
      class MutatedLogger {}
      const CONSUMER = Symbol('Consumer');
      const resolveLogger = () => Logger;
      const forwardLogger: MutableForwardRefToken<Logger | MutatedLogger> = {
        __forwardRef__: true,
        forwardRef: resolveLogger,
      };
      const optionalLogger: MutableOptionalInjectToken<Logger | MutatedLogger> = {
        __optional__: true,
        token: Logger,
      };

      const container = new Container().register(Logger, {
        provide: CONSUMER,
        useFactory: (forwardDependency, optionalDependency) => [forwardDependency, optionalDependency],
        inject: [forwardLogger, optionalLogger],
      });

      forwardLogger.forwardRef = () => MutatedLogger;
      optionalLogger.token = MutatedLogger;

      const provider = container.inspectResolutionState().registrations.get(CONSUMER);

      if (!provider) {
        expect.unreachable('expected introspection state to expose the normalized provider');
      }

      const storedForwardToken = provider.inject[0];
      const storedOptionalToken = provider.inject[1];

      expect(storedForwardToken).not.toBe(forwardLogger);
      expect(storedOptionalToken).not.toBe(optionalLogger);
      expect(Object.isFrozen(storedForwardToken)).toBe(true);
      expect(Object.isFrozen(storedOptionalToken)).toBe(true);

      if (
        typeof storedForwardToken !== 'object' ||
        storedForwardToken === null ||
        !('__forwardRef__' in storedForwardToken)
      ) {
        expect.unreachable('expected the first normalized inject entry to be a forwardRef wrapper');
      }
      if (
        typeof storedOptionalToken !== 'object' ||
        storedOptionalToken === null ||
        !('__optional__' in storedOptionalToken)
      ) {
        expect.unreachable('expected the second normalized inject entry to be an optional wrapper');
      }

      expect(Reflect.set(storedForwardToken, 'forwardRef', () => MutatedLogger)).toBe(false);
      expect(Reflect.set(storedOptionalToken, 'token', MutatedLogger)).toBe(false);
      expect(storedForwardToken.forwardRef()).toBe(Logger);
      expect(storedOptionalToken.token).toBe(Logger);

      const resolvedDependencies = await container.resolve<unknown[]>(CONSUMER);

      expect(resolvedDependencies[0]).toBeInstanceOf(Logger);
      expect(resolvedDependencies[1]).toBeInstanceOf(Logger);
    });
  });

  describe('optional injection', () => {
    it('injects undefined when an optional token is not registered', async () => {
      const LOGGER = Symbol('Logger');

      class MyService {
        constructor(public logger: unknown) {}
      }

      const container = new Container().register({
        provide: MyService,
        useClass: MyService,
        inject: [Optional.create(LOGGER)],
      });

      const instance = await container.resolve(MyService);

      expect(instance.logger).toBeUndefined();
    });

    it('injects the resolved value when an optional token is registered', async () => {
      const LOGGER = Symbol('Logger');

      class Logger {
        readonly name = 'logger';
      }

      class MyService {
        constructor(public logger: Logger | undefined) {}
      }

      const container = new Container().register(
        { provide: LOGGER, useClass: Logger },
        { provide: MyService, useClass: MyService, inject: [Optional.create(LOGGER)] },
      );

      const instance = await container.resolve(MyService);

      expect(instance.logger).toBeInstanceOf(Logger);
    });

    it('rechecks optional dependencies for transient providers after register()', async () => {
      const LOGGER = Symbol('Logger');

      class Logger {
        readonly name = 'registered-later';
      }

      class MyService {
        constructor(public logger: Logger | undefined) {}
      }

      const container = new Container().register({
        provide: MyService,
        scope: 'transient',
        useClass: MyService,
        inject: [Optional.create(LOGGER)],
      });

      const beforeRegister = await container.resolve<MyService>(MyService);

      container.register({ provide: LOGGER, useClass: Logger });

      const afterRegister = await container.resolve<MyService>(MyService);

      expect(beforeRegister.logger).toBeUndefined();
      expect(afterRegister.logger).toBeInstanceOf(Logger);
      expect(afterRegister.logger?.name).toBe('registered-later');
    });
  });

  describe('useExisting provider (alias)', () => {
    it('resolves the original instance via an alias token', async () => {
      class Logger {}

      const LOGGER_ALIAS = Symbol('LoggerAlias');

      const container = new Container().register(Logger, { provide: LOGGER_ALIAS, useExisting: Logger });

      const original = await container.resolve(Logger);
      const alias = await container.resolve<Logger>(LOGGER_ALIAS);

      expect(alias).toBe(original);
    });

    it('resolves the original instance through a multi-hop alias chain', async () => {
      class Logger {}

      const LOGGER_ALIAS_A = Symbol('LoggerAliasA');
      const LOGGER_ALIAS_B = Symbol('LoggerAliasB');

      const container = new Container().register(
        Logger,
        { provide: LOGGER_ALIAS_A, useExisting: Logger },
        { provide: LOGGER_ALIAS_B, useExisting: LOGGER_ALIAS_A },
      );

      const original = await container.resolve(Logger);
      const alias = await container.resolve<Logger>(LOGGER_ALIAS_B);

      expect(alias).toBe(original);
    });

    it('throws CircularDependencyError for cyclic useExisting chains during singleton scope checks', async () => {
      const TOKEN_A = Symbol('TokenA');
      const TOKEN_B = Symbol('TokenB');

      class MyService {
        constructor(readonly dependency: unknown) {}
      }

      const container = new Container().register(
        { provide: TOKEN_A, useExisting: TOKEN_B },
        { provide: TOKEN_B, useExisting: TOKEN_A },
        { provide: MyService, useClass: MyService, inject: [TOKEN_A] },
      );

      await expect(container.resolve(MyService)).rejects.toThrow(CircularDependencyError);
    });

    it('applies singleton scope mismatch checks through alias chains', async () => {
      const REQUEST_LOGGER = Symbol('RequestLogger');
      const LOGGER_ALIAS_A = Symbol('LoggerAliasA');
      const LOGGER_ALIAS_B = Symbol('LoggerAliasB');

      class RequestLogger {}

      class MyService {
        constructor(readonly logger: RequestLogger) {}
      }

      const container = new Container().register(
        { provide: REQUEST_LOGGER, useClass: RequestLogger, scope: 'request' },
        { provide: LOGGER_ALIAS_A, useExisting: REQUEST_LOGGER },
        { provide: LOGGER_ALIAS_B, useExisting: LOGGER_ALIAS_A },
        { provide: MyService, useClass: MyService, inject: [LOGGER_ALIAS_B] },
      );

      await expect(container.resolve(MyService)).rejects.toThrow(ScopeMismatchError);
    });

    it('checks each singleton alias dependency independently when aliases converge on one request-scoped provider', async () => {
      const REQUEST_LOGGER = Symbol('RequestLogger');
      const LOGGER_ALIAS_A = Symbol('LoggerAliasA');
      const LOGGER_ALIAS_B = Symbol('LoggerAliasB');
      const LOGGER_ALIAS_C = Symbol('LoggerAliasC');

      class RequestLogger {}

      class MyService {
        constructor(
          readonly loggerA: RequestLogger,
          readonly loggerB: RequestLogger,
        ) {}
      }

      const container = new Container().register(
        { provide: REQUEST_LOGGER, useClass: RequestLogger, scope: 'request' },
        { provide: LOGGER_ALIAS_A, useExisting: REQUEST_LOGGER },
        { provide: LOGGER_ALIAS_B, useExisting: LOGGER_ALIAS_A },
        { provide: LOGGER_ALIAS_C, useExisting: REQUEST_LOGGER },
        { provide: MyService, useClass: MyService, inject: [LOGGER_ALIAS_B, LOGGER_ALIAS_C] },
      );

      const error = await container.resolve(MyService).catch((value: unknown) => value);

      expect(error).toBeInstanceOf(ScopeMismatchError);
      expect(error).not.toBeInstanceOf(CircularDependencyError);
    });

    it('resolves a large alias graph without repeating factory construction after cache warmup', async () => {
      const target = Symbol('LargeGraphTarget');
      const aliases = Array.from({ length: 12 }, (_, index) => Symbol(`LargeGraphAlias${index}`));
      const createTarget = vi.fn(() => ({ value: 'target' }));

      const container = new Container().register(
        { provide: target, useFactory: createTarget },
        ...aliases.map((alias, index) => ({
          provide: alias,
          useExisting: index === 0 ? target : aliases[index - 1],
        })),
      );

      const first = await container.resolve(aliases.at(-1)!);
      const second = await container.resolve(aliases.at(-1)!);

      expect(first).toBe(second);
      expect(createTarget).toHaveBeenCalledTimes(1);
    });

    it('keeps alias chains pointed at the latest overridden target for transient consumers', async () => {
      const CONFIG = Symbol('Config');
      const CONFIG_ALIAS = Symbol('ConfigAlias');

      class Consumer {
        constructor(readonly config: string) {}
      }

      const container = new Container().register(
        { provide: CONFIG, useValue: 'initial' },
        { provide: CONFIG_ALIAS, useExisting: CONFIG },
        { provide: Consumer, scope: 'transient', useClass: Consumer, inject: [CONFIG_ALIAS] },
      );

      const initial = await container.resolve<Consumer>(Consumer);

      container.override({ provide: CONFIG, useValue: 'overridden' });

      const overridden = await container.resolve<Consumer>(Consumer);

      expect(initial.config).toBe('initial');
      expect(overridden.config).toBe('overridden');
    });
  });

  describe('has()', () => {
    it('checks local, parent, shadowed, and missing single providers through the scope chain', () => {
      const ROOT = Symbol('RootToken');
      const SHADOWED = Symbol('ShadowedToken');
      const CHILD_ONLY = Symbol('ChildOnlyToken');
      const MISSING = Symbol('MissingToken');

      const root = new Container().register(
        { provide: ROOT, useValue: 'root' },
        { provide: SHADOWED, useValue: 'root-shadowed' },
      );
      const child = root.createRequestScope().override({ provide: SHADOWED, useValue: 'child-shadowed' });
      const grandchild = child
        .createRequestScope()
        .register({ provide: CHILD_ONLY, useFactory: () => 'grandchild-only', scope: 'request' });

      expect(grandchild.has(ROOT)).toBe(true);
      expect(grandchild.has(SHADOWED)).toBe(true);
      expect(grandchild.has(CHILD_ONLY)).toBe(true);
      expect(root.has(CHILD_ONLY)).toBe(false);
      expect(grandchild.has(MISSING)).toBe(false);
    });

    it('checks parent-chain multi providers without leaking child registrations to parents', () => {
      const PLUGINS = Symbol('Plugins');
      const CHILD_PLUGINS = Symbol('ChildPlugins');

      const root = new Container().register({ provide: PLUGINS, useValue: 'root-plugin', multi: true });
      const child = root
        .createRequestScope()
        .register({ provide: CHILD_PLUGINS, useFactory: () => 'child-plugin', multi: true, scope: 'request' });

      expect(child.has(PLUGINS)).toBe(true);
      expect(child.has(CHILD_PLUGINS)).toBe(true);
      expect(root.has(CHILD_PLUGINS)).toBe(false);
    });
  });

  describe('multi-provider', () => {
    it('collects all multi providers into an array', async () => {
      const PLUGINS = Symbol('Plugins');

      class PluginA {}
      class PluginB {}

      const container = new Container().register(
        { provide: PLUGINS, useClass: PluginA, multi: true },
        { provide: PLUGINS, useClass: PluginB, multi: true },
      );

      const plugins = await container.resolve<unknown[]>(PLUGINS);

      expect(plugins).toHaveLength(2);
      expect(plugins[0]).toBeInstanceOf(PluginA);
      expect(plugins[1]).toBeInstanceOf(PluginB);
    });

    it('preserves multi-provider order across repeated resolutions and replacement', async () => {
      const PLUGINS = Symbol('Plugins');
      const container = new Container().register(
        { provide: PLUGINS, useValue: 'a', multi: true },
        { provide: PLUGINS, useValue: 'b', multi: true },
        { provide: PLUGINS, useValue: 'c', multi: true },
      );

      await expect(container.resolve<string[]>(PLUGINS)).resolves.toEqual(['a', 'b', 'c']);
      await expect(container.resolve<string[]>(PLUGINS)).resolves.toEqual(['a', 'b', 'c']);

      container.override({ provide: PLUGINS, useValue: 'replacement', multi: true });

      await expect(container.resolve<string[]>(PLUGINS)).resolves.toEqual(['replacement']);
    });

    it('collects parent and child multi providers without overriding parent registrations', async () => {
      const PLUGINS = Symbol('Plugins');
      const root = new Container().register(
        { provide: PLUGINS, useValue: 'root-a', multi: true },
        { provide: PLUGINS, useValue: 'root-b', multi: true },
      );
      const child = root
        .createRequestScope()
        .register({ provide: PLUGINS, useFactory: () => 'child-c', multi: true, scope: 'request' });

      await expect(root.resolve<string[]>(PLUGINS)).resolves.toEqual(['root-a', 'root-b']);
      await expect(child.resolve<string[]>(PLUGINS)).resolves.toEqual(['root-a', 'root-b', 'child-c']);
    });

    it('child override() replaces parent multi providers for that token', async () => {
      const PLUGINS = Symbol('Plugins');
      const root = new Container().register(
        { provide: PLUGINS, useValue: 'root-a', multi: true },
        { provide: PLUGINS, useValue: 'root-b', multi: true },
      );
      const child = root.createRequestScope().override({ provide: PLUGINS, useValue: 'child-only', multi: true });

      await expect(root.resolve<string[]>(PLUGINS)).resolves.toEqual(['root-a', 'root-b']);
      await expect(child.resolve<string[]>(PLUGINS)).resolves.toEqual(['child-only']);
    });

    it('child single override() stops parent multi-provider collection for that token', async () => {
      const PLUGINS = Symbol('Plugins');
      const root = new Container().register(
        { provide: PLUGINS, useValue: 'root-a', multi: true },
        { provide: PLUGINS, useValue: 'root-b', multi: true },
      );
      const child = root.createRequestScope().override({ provide: PLUGINS, useValue: 'child-only' });

      await expect(root.resolve<string[]>(PLUGINS)).resolves.toEqual(['root-a', 'root-b']);
      await expect(child.resolve<string>(PLUGINS)).resolves.toBe('child-only');
    });

    it('keeps request-scoped multi providers isolated per request scope', async () => {
      const PLUGINS = Symbol('Plugins');
      let created = 0;

      class RequestPlugin {
        readonly id = ++created;
      }

      const root = new Container().register({
        provide: PLUGINS,
        useClass: RequestPlugin,
        multi: true,
        scope: 'request',
      });

      await expect(root.resolve(PLUGINS)).rejects.toThrow('outside request scope');

      const requestA = root.createRequestScope();
      const requestB = root.createRequestScope();

      const a1 = await requestA.resolve<RequestPlugin[]>(PLUGINS);
      const a2 = await requestA.resolve<RequestPlugin[]>(PLUGINS);
      const b1 = await requestB.resolve<RequestPlugin[]>(PLUGINS);

      expect(a1).toHaveLength(1);
      expect(a1[0]).toBe(a2[0]);
      expect(a1[0]).not.toBe(b1[0]);
    });

    it('does not let request-scope overrides poison a root multi-provider dependency graph', async () => {
      const PLUGINS = Symbol('Plugins');

      class ConfigService {
        constructor(readonly value: string) {}
      }

      class RootPlugin {
        constructor(readonly config: ConfigService) {}
      }

      const root = new Container().register(
        { provide: ConfigService, useFactory: () => new ConfigService('root-config') },
        { provide: PLUGINS, useClass: RootPlugin, inject: [ConfigService], multi: true },
      );

      const requestScope = root.createRequestScope();
      requestScope.override({ provide: ConfigService, useFactory: () => new ConfigService('request-config') });

      const requestResolved = await requestScope.resolve<RootPlugin[]>(PLUGINS);
      const rootResolved = await root.resolve<RootPlugin[]>(PLUGINS);
      const secondRequestResolved = await root.createRequestScope().resolve<RootPlugin[]>(PLUGINS);

      expect(requestResolved).toHaveLength(1);
      expect(requestResolved[0]).toBe(rootResolved[0]);
      expect(rootResolved[0]).toBe(secondRequestResolved[0]);
      expect(rootResolved[0]?.config.value).toBe('root-config');
      expect(requestResolved[0]?.config.value).not.toBe('request-config');
    });

    it('keeps child-owned request providers out of parent lookup and caches', async () => {
      const token = Symbol('ChildRequestProvider');
      const root = new Container();
      const child = root
        .createRequestScope()
        .register({ provide: token, useFactory: () => ({ value: 'child' }), scope: 'request' });

      const first = await child.resolve<{ value: string }>(token);
      const second = await child.resolve<{ value: string }>(token);

      expect(first).toBe(second);
      expect(root.has(token)).toBe(false);
      await expect(root.resolve(token)).rejects.toThrow(ContainerResolutionError);
    });
  });

  describe('hasRequestScopedDependency', () => {
    it('detects request-scoped dependencies behind transient providers', () => {
      class RequestStore {}
      class TransientService {
        constructor(readonly store: RequestStore) {}
      }

      const container = new Container().register(
        { provide: RequestStore, scope: 'request', useClass: RequestStore },
        { provide: TransientService, scope: 'transient', useClass: TransientService, inject: [RequestStore] },
      );

      expect(container.hasRequestScopedDependency(TransientService)).toBe(true);
    });

    it('checks every multi-provider contribution conservatively', () => {
      const PLUGINS = Symbol('RequestScopedPlugins');

      class SingletonPlugin {}
      class RequestPlugin {}

      const container = new Container().register(
        { provide: PLUGINS, useClass: SingletonPlugin, multi: true },
        { provide: PLUGINS, scope: 'request', useClass: RequestPlugin, multi: true },
      );

      expect(container.hasRequestScopedDependency(PLUGINS)).toBe(true);
    });

    it('follows alias and forwardRef edges to request-scoped providers', () => {
      const REQUEST_STORE = Symbol('RequestStore');
      const STORE_ALIAS = Symbol('StoreAlias');

      class RequestStore {}
      class Consumer {
        constructor(readonly store: RequestStore) {}
      }

      const container = new Container().register(
        { provide: REQUEST_STORE, scope: 'request', useClass: RequestStore },
        { provide: STORE_ALIAS, useExisting: REQUEST_STORE },
        { provide: Consumer, useClass: Consumer, inject: [ForwardRef.create(() => STORE_ALIAS)] },
      );

      expect(container.hasRequestScopedDependency(Consumer)).toBe(true);
    });

    it('treats provider graph cycles as requiring request scope', () => {
      class ServiceA {
        constructor(readonly serviceB: ServiceB) {}
      }

      class ServiceB {
        constructor(readonly serviceA: ServiceA) {}
      }

      const container = new Container().register(
        { provide: ServiceA, useClass: ServiceA, inject: [ServiceB] },
        { provide: ServiceB, useClass: ServiceB, inject: [ServiceA] },
      );

      expect(container.hasRequestScopedDependency(ServiceA)).toBe(true);
    });

    it('does not promote missing optional dependencies without a registered request-scoped target', () => {
      const OPTIONAL_STORE = Symbol('OptionalStore');

      class Consumer {
        constructor(readonly store: unknown) {}
      }

      const container = new Container().register({
        provide: Consumer,
        useClass: Consumer,
        inject: [Optional.create(OPTIONAL_STORE)],
      });

      expect(container.hasRequestScopedDependency(Consumer)).toBe(false);
    });

    it('reflects register() and override() changes across repeated inspections', () => {
      const OPTIONAL_STORE = Symbol('OptionalStore');

      class RequestStore {}
      class SingletonStore {}
      class Consumer {
        constructor(readonly store: RequestStore | SingletonStore | undefined) {}
      }

      const container = new Container().register({
        provide: Consumer,
        useClass: Consumer,
        inject: [Optional.create(OPTIONAL_STORE)],
      });

      expect(container.hasRequestScopedDependency(Consumer)).toBe(false);

      container.register({ provide: OPTIONAL_STORE, scope: 'request', useClass: RequestStore });

      expect(container.hasRequestScopedDependency(Consumer)).toBe(true);

      container.override({ provide: OPTIONAL_STORE, useClass: SingletonStore });

      expect(container.hasRequestScopedDependency(Consumer)).toBe(false);
    });

    it('invalidates child request-scope verdict plans when parent registrations change', () => {
      const OPTIONAL_STORE = Symbol('OptionalStore');

      class RequestStore {}
      class SingletonStore {}
      class Consumer {
        constructor(readonly store: RequestStore | SingletonStore | undefined) {}
      }

      const root = new Container().register({
        provide: Consumer,
        useClass: Consumer,
        inject: [Optional.create(OPTIONAL_STORE)],
      });
      const child = root.createRequestScope();

      expect(child.hasRequestScopedDependency(Consumer)).toBe(false);

      root.register({ provide: OPTIONAL_STORE, scope: 'request', useClass: RequestStore });

      expect(child.hasRequestScopedDependency(Consumer)).toBe(true);

      root.override({ provide: OPTIONAL_STORE, useClass: SingletonStore });

      expect(child.hasRequestScopedDependency(Consumer)).toBe(false);
    });

    it('invalidates alias request-scope plans when useExisting tokens are overridden', () => {
      const REQUEST_STORE = Symbol('RequestStore');
      const STORE_ALIAS = Symbol('StoreAlias');

      class RequestStore {}
      class Consumer {
        constructor(readonly store: RequestStore | string) {}
      }

      const container = new Container().register(
        { provide: REQUEST_STORE, scope: 'request', useClass: RequestStore },
        { provide: STORE_ALIAS, useExisting: REQUEST_STORE },
        { provide: Consumer, useClass: Consumer, inject: [STORE_ALIAS] },
      );

      expect(container.hasRequestScopedDependency(Consumer)).toBe(true);

      container.override({ provide: STORE_ALIAS, useValue: 'singleton-store' });

      expect(container.hasRequestScopedDependency(Consumer)).toBe(false);
    });
  });

  describe('provider resolution plan caching', () => {
    it('invalidates child multi-provider plans when parent multi providers change', async () => {
      const PLUGINS = Symbol('Plugins');

      const root = new Container().register({ provide: PLUGINS, useValue: 'root-a', multi: true });
      const child = root.createRequestScope();

      await expect(child.resolve<string[]>(PLUGINS)).resolves.toEqual(['root-a']);

      root.register({ provide: PLUGINS, useValue: 'root-b', multi: true });

      await expect(child.resolve<string[]>(PLUGINS)).resolves.toEqual(['root-a', 'root-b']);
    });

    it('keeps transient providers uncached while reusing the provider plan', async () => {
      let created = 0;

      class TransientService {
        readonly id = ++created;
      }

      const container = new Container().register({
        provide: TransientService,
        scope: 'transient',
        useClass: TransientService,
      });

      const first = await container.resolve(TransientService);
      const second = await container.resolve(TransientService);

      expect(first).not.toBe(second);
      expect(first.id).toBe(1);
      expect(second.id).toBe(2);
    });
  });

  describe('resolution introspection', () => {
    it('preserves factory resolverClass in the read-only effective provider snapshot', () => {
      class FactoryResolver {}

      const token = Symbol('factory-resolver');
      const container = new Container().register({
        provide: token,
        resolverClass: FactoryResolver,
        useFactory: () => new FactoryResolver(),
      });

      const provider = container.inspectResolutionState().registrations.get(token);

      if (!provider) {
        expect.unreachable('expected introspection state to expose the registered factory provider');
      }

      expect(provider.resolverClass).toBe(FactoryResolver);
      expect(Object.isFrozen(provider)).toBe(true);
    });

    it('returns read-only map views and frozen provider records', async () => {
      const token = Symbol('introspection-token');
      const plugins = Symbol('introspection-plugins');
      const container = new Container().register(
        { provide: token, useValue: 'value' },
        { provide: plugins, useValue: 'plugin', multi: true },
      );

      await container.resolve(token);
      await container.resolve(plugins);

      const state = container.inspectResolutionState();
      const provider = state.registrations.get(token);
      const multiProviders = state.multiRegistrations.get(plugins);

      if (!provider || !multiProviders) {
        expect.unreachable('expected introspection state to expose registered providers');
      }

      expect(Object.isFrozen(provider)).toBe(true);
      expect(Object.isFrozen(provider.inject)).toBe(true);
      expect(Object.isFrozen(multiProviders)).toBe(true);
      expect(Reflect.get(state.registrations, 'set')).toBeUndefined();
      expect(Reflect.get(state.registrations, 'source')).toBeUndefined();
      expect(Reflect.get(state.multiRegistrations, 'clear')).toBeUndefined();
      expect(Reflect.get(state.multiRegistrations, 'source')).toBeUndefined();
      expect(Reflect.get(state.singletonCache, 'delete')).toBeUndefined();
      expect(Reflect.get(state.singletonCache, 'source')).toBeUndefined();
      expect(Reflect.get(state.multiSingletonCache, 'set')).toBeUndefined();
      expect(Reflect.get(state.multiSingletonCache, 'source')).toBeUndefined();
      expect(
        Reflect.ownKeys(state.registrations)
          .map((key) => Reflect.get(state.registrations, key))
          .some((value) => value instanceof Map),
      ).toBe(false);
      expect(
        Reflect.ownKeys(state.multiRegistrations)
          .map((key) => Reflect.get(state.multiRegistrations, key))
          .some((value) => value instanceof Map),
      ).toBe(false);
      expect(
        Reflect.ownKeys(state.singletonCache)
          .map((key) => Reflect.get(state.singletonCache, key))
          .some((value) => value instanceof Map),
      ).toBe(false);
      expect(
        Reflect.ownKeys(state.multiSingletonCache)
          .map((key) => Reflect.get(state.multiSingletonCache, key))
          .some((value) => value instanceof Map),
      ).toBe(false);
      await expect(container.resolve(token)).resolves.toBe('value');
      await expect(container.resolve<string[]>(plugins)).resolves.toEqual(['plugin']);
    });

    it('returns snapshots that do not reflect later registration or cache mutation', async () => {
      const firstToken = Symbol('first-introspection-token');
      const secondToken = Symbol('second-introspection-token');
      const plugins = Symbol('snapshot-plugins');
      const container = new Container().register(
        { provide: firstToken, useValue: 'first' },
        { provide: plugins, useValue: 'plugin-a', multi: true },
      );

      await container.resolve(firstToken);
      await container.resolve(plugins);

      const state = container.inspectResolutionState();
      const singletonCacheSize = state.singletonCache.size;
      const multiSingletonCacheSize = state.multiSingletonCache.size;

      container.register({ provide: secondToken, useValue: 'second' });
      container.override({ provide: plugins, useValue: 'plugin-b', multi: true });
      await container.resolve(secondToken);
      await container.resolve(plugins);

      expect(state.registrations.has(secondToken)).toBe(false);
      expect(state.multiRegistrations.get(plugins)?.map((provider) => provider.useValue)).toEqual(['plugin-a']);
      expect(state.singletonCache.size).toBe(singletonCacheSize);
      expect(state.multiSingletonCache.size).toBe(multiSingletonCacheSize);
    });
  });

  describe('dispose', () => {
    it('calls onDestroy for resolved singleton instances in reverse creation order', async () => {
      const events: string[] = [];

      class FirstService {
        onDestroy() {
          events.push('first');
        }
      }

      class SecondService {
        onDestroy() {
          events.push('second');
        }
      }

      const container = new Container().register(FirstService, SecondService);

      await container.resolve(FirstService);
      await container.resolve(SecondService);
      await container.dispose();

      expect(events).toEqual(['second', 'first']);
    });

    it('disposes only the request cache for request-scoped containers', async () => {
      const events: string[] = [];

      class SingletonService {
        onDestroy() {
          events.push('singleton');
        }
      }

      class RequestService {
        onDestroy() {
          events.push('request');
        }
      }

      const root = new Container().register(SingletonService, {
        provide: RequestService,
        scope: 'request',
        useClass: RequestService,
      });

      const requestScope = root.createRequestScope();

      await root.resolve(SingletonService);
      await requestScope.resolve(RequestService);
      await requestScope.dispose();

      expect(events).toEqual(['request']);

      await root.dispose();

      expect(events).toEqual(['request', 'singleton']);
    });

    it('recursively disposes nested request scopes when a non-root request scope is disposed', async () => {
      const events: string[] = [];

      class ParentRequestService {
        onDestroy() {
          events.push('parent');
        }
      }

      class ChildRequestService {
        onDestroy() {
          events.push('child');
        }
      }

      const root = new Container().register(
        { provide: ParentRequestService, scope: 'request', useClass: ParentRequestService },
        { provide: ChildRequestService, scope: 'request', useClass: ChildRequestService },
      );
      const parentScope = root.createRequestScope();
      const childScope = parentScope.createRequestScope();

      await parentScope.resolve(ParentRequestService);
      await childScope.resolve(ChildRequestService);

      await parentScope.dispose();

      expect(events).toEqual(['child', 'parent']);

      await root.dispose();

      expect(events).toEqual(['child', 'parent']);
    });

    it('removes materialized request scopes from the root child scope registry on dispose', async () => {
      class RequestStore {}

      const root = new Container().register({
        provide: RequestStore,
        scope: 'request',
        useClass: RequestStore,
      });
      const rootInternals = root as unknown as { childScopes: Set<Container> };
      const requestScope = root.createRequestScope();

      await requestScope.resolve(RequestStore);

      expect(rootInternals.childScopes.size).toBe(1);

      await requestScope.dispose();

      expect(rootInternals.childScopes.size).toBe(0);
    });

    it('does not call onDestroy more than once', async () => {
      let disposed = 0;

      class DisposableService {
        onDestroy() {
          disposed += 1;
        }
      }

      const container = new Container().register(DisposableService);

      await container.resolve(DisposableService);
      await container.dispose();
      await container.dispose();

      expect(disposed).toBe(1);
    });

    it('rejects new resolves after dispose', async () => {
      class DisposableService {
        onDestroy() {}
      }

      const container = new Container().register(DisposableService);

      await container.resolve(DisposableService);
      await container.dispose();

      await expect(container.resolve(DisposableService)).rejects.toThrow('Container has been disposed');
    });

    it('rejects request scope creation after dispose', async () => {
      const container = new Container();

      await container.dispose();

      expect(() => container.createRequestScope()).toThrow('Container has been disposed');
    });

    it('rejects register() after dispose', async () => {
      class SomeService {}
      const container = new Container();

      await container.dispose();

      expect(() => container.register(SomeService)).toThrow('Container has been disposed');
    });

    it('rejects override() after dispose', async () => {
      class SomeService {}
      const container = new Container().register(SomeService);

      await container.dispose();

      expect(() => container.override(SomeService)).toThrow('Container has been disposed');
    });

    it('continues disposal when one onDestroy fails', async () => {
      const events: string[] = [];

      class FirstService {
        onDestroy() {
          events.push('first');
          throw new Error('first failed');
        }
      }

      class SecondService {
        onDestroy() {
          events.push('second');
        }
      }

      const container = new Container().register(FirstService, SecondService);

      await container.resolve(FirstService);
      await container.resolve(SecondService);

      await expect(container.dispose()).rejects.toThrow('first failed');
      expect(events).toEqual(['second', 'first']);
    });

    it('continues root disposal after request-scope child disposal fails', async () => {
      const events: string[] = [];

      class RootService {
        onDestroy() {
          events.push('root');
        }
      }

      class RequestService {
        onDestroy() {
          events.push('request');
          throw new Error('request failed');
        }
      }

      const root = new Container().register(RootService, {
        provide: RequestService,
        scope: 'request',
        useClass: RequestService,
      });
      const requestScope = root.createRequestScope();

      await root.resolve(RootService);
      await requestScope.resolve(RequestService);

      await expect(root.dispose()).rejects.toThrow('request failed');
      expect(events).toEqual(['request', 'root']);
    });

    it('aggregates request-scope child and root disposal failures', async () => {
      const events: string[] = [];

      class RootService {
        onDestroy() {
          events.push('root');
          throw new Error('root failed');
        }
      }

      class RequestService {
        onDestroy() {
          events.push('request');
          throw new Error('request failed');
        }
      }

      const root = new Container().register(RootService, {
        provide: RequestService,
        scope: 'request',
        useClass: RequestService,
      });
      const requestScope = root.createRequestScope();

      await root.resolve(RootService);
      await requestScope.resolve(RequestService);

      const error = await root.dispose().catch((value: unknown) => value);

      expect(error).toBeInstanceOf(AggregateError);
      expect((error as AggregateError).errors).toHaveLength(2);
      expect((error as AggregateError).errors.map((failure) => (failure as Error).message)).toEqual([
        'request failed',
        'root failed',
      ]);
      expect(events).toEqual(['request', 'root']);
    });

    it('aggregates failures from multiple request-scope children before root disposal failures', async () => {
      class RootService {
        onDestroy() {
          throw new Error('root failed');
        }
      }

      class RequestService {
        constructor(readonly name: string) {}

        onDestroy() {
          throw new Error(`${this.name} failed`);
        }
      }

      const token = Symbol('multi-child-request-service');
      const root = new Container().register(RootService, {
        provide: token,
        scope: 'request',
        useFactory: () => new RequestService('first child'),
      });
      const firstRequestScope = root.createRequestScope();
      const secondRequestScope = root.createRequestScope();

      await root.resolve(RootService);
      await firstRequestScope.resolve(token);
      root.override({
        provide: token,
        scope: 'request',
        useFactory: () => new RequestService('second child'),
      });
      await secondRequestScope.resolve(token);

      const error = await root.dispose().catch((value: unknown) => value);

      expect(error).toBeInstanceOf(AggregateError);
      expect((error as AggregateError).errors.map((failure) => (failure as Error).message)).toEqual([
        'first child failed',
        'second child failed',
        'root failed',
      ]);
    });

    it('disposes stale overridden singleton instances immediately and exactly once', async () => {
      const events: string[] = [];

      class FirstService {
        onDestroy() {
          events.push('first');
        }
      }

      class SecondService {
        onDestroy() {
          events.push('second');
        }
      }

      const token = Symbol('disposable-token');
      const container = new Container().register({ provide: token, useClass: FirstService });

      await container.resolve(token);
      container.override({ provide: token, useClass: SecondService });
      await Promise.resolve();
      await container.resolve(token);

      await container.dispose();

      expect(events).toEqual(['first', 'second']);
    });

    it('waits for stale async singleton disposal before resolving replacements', async () => {
      const events: string[] = [];
      let releaseStaleDisposal!: () => void;
      const staleDisposal = new Promise<void>((resolve) => {
        releaseStaleDisposal = resolve;
      });

      class FirstService {
        async onDestroy() {
          events.push('first:start');
          await staleDisposal;
          events.push('first:end');
        }
      }

      class SecondService {
        onDestroy() {
          events.push('second');
        }
      }

      const token = Symbol('async-stale-disposal-token');
      const container = new Container().register({ provide: token, useClass: FirstService });

      await container.resolve(token);
      container.override({ provide: token, useClass: SecondService });

      const replacement = container.resolve(token).then(() => events.push('resolved'));
      await Promise.resolve();

      expect(events).toEqual(['first:start']);

      releaseStaleDisposal();
      await replacement;
      await container.dispose();

      expect(events).toEqual(['first:start', 'first:end', 'resolved', 'second']);
    });

    it('surfaces stale disposal failures before resolving replacements', async () => {
      class FirstService {
        onDestroy() {
          throw new Error('stale failed');
        }
      }

      class SecondService {}

      const token = Symbol('failing-stale-disposal-token');
      const container = new Container().register({ provide: token, useClass: FirstService });

      await container.resolve(token);
      container.override({ provide: token, useClass: SecondService });

      await expect(container.resolve(token)).rejects.toThrow('stale failed');
      await expect(container.resolve(token)).resolves.toBeInstanceOf(SecondService);
      await expect(container.dispose()).rejects.toThrow('stale failed');
    });

    it('disposes stale singleton consumers invalidated by dependency overrides exactly once', async () => {
      const events: string[] = [];
      const CONFIG = Symbol('DisposableConsumerConfig');

      class Consumer {
        constructor(readonly config: string) {}

        onDestroy() {
          events.push(`consumer:${this.config}`);
        }
      }

      const container = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: Consumer, useClass: Consumer, inject: [CONFIG] },
      );

      await container.resolve(Consumer);

      container.override({ provide: CONFIG, useValue: 'after-override' });
      await Promise.resolve();
      await container.resolve(Consumer);
      await container.dispose();

      expect(events).toEqual(['consumer:before-override', 'consumer:after-override']);
    });

    it('disposes stale nested request-scope consumers invalidated by ancestor overrides exactly once', async () => {
      const events: string[] = [];
      const CONFIG = Symbol('NestedDisposableConsumerConfig');

      class RequestConsumer {
        constructor(readonly config: string) {}

        onDestroy() {
          events.push(`consumer:${this.config}`);
        }
      }

      const root = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: RequestConsumer, scope: 'request', useClass: RequestConsumer, inject: [CONFIG] },
      );
      const parentScope = root.createRequestScope();
      const descendantScope = parentScope.createRequestScope();

      await descendantScope.resolve(RequestConsumer);

      root.override({ provide: CONFIG, useValue: 'after-override' });
      await Promise.resolve();

      expect(events).toEqual(['consumer:before-override']);

      await descendantScope.resolve(RequestConsumer);
      await parentScope.dispose();
      await root.dispose();

      expect(events).toEqual(['consumer:before-override', 'consumer:after-override']);
    });

    it('disposes stale request-scope descendants before resolving replacements', async () => {
      const events: string[] = [];
      const CONFIG = Symbol('RequestDescendantConfig');
      let releaseStaleDisposal!: () => void;
      const staleDisposal = new Promise<void>((resolve) => {
        releaseStaleDisposal = resolve;
      });

      class RequestConsumer {
        constructor(readonly config: string) {}

        async onDestroy() {
          events.push(`destroy:start:${this.config}`);
          await staleDisposal;
          events.push(`destroy:end:${this.config}`);
        }
      }

      const root = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: RequestConsumer, scope: 'request', useClass: RequestConsumer, inject: [CONFIG] },
      );
      const requestScope = root.createRequestScope();

      await requestScope.resolve(RequestConsumer);
      root.override({ provide: CONFIG, useValue: 'after-override' });

      const replacement = requestScope
        .resolve<RequestConsumer>(RequestConsumer)
        .then((consumer) => events.push(`resolved:${consumer.config}`));
      await Promise.resolve();

      expect(events).toEqual(['destroy:start:before-override']);

      releaseStaleDisposal();
      await replacement;
      await requestScope.dispose();
      await root.dispose();

      expect(events).toEqual([
        'destroy:start:before-override',
        'destroy:end:before-override',
        'resolved:after-override',
        'destroy:start:after-override',
        'destroy:end:after-override',
      ]);
    });

    it('waits for descendant stale disposal before resolving a root replacement', async () => {
      const events: string[] = [];
      const CONFIG = Symbol('RootReplacementConfig');
      let releaseStaleDisposal!: () => void;
      const staleDisposal = new Promise<void>((resolve) => {
        releaseStaleDisposal = resolve;
      });

      class RequestConsumer {
        constructor(readonly config: string) {}

        async onDestroy() {
          events.push(`destroy:start:${this.config}`);
          await staleDisposal;
          events.push(`destroy:end:${this.config}`);
        }
      }

      const root = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: RequestConsumer, scope: 'request', useClass: RequestConsumer, inject: [CONFIG] },
      );
      const requestScope = root.createRequestScope();

      await requestScope.resolve(RequestConsumer);
      root.override({ provide: CONFIG, useValue: 'after-override' });

      const replacement = root.resolve<string>(CONFIG).then((config) => events.push(`resolved:${config}`));
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(events).toEqual(['destroy:start:before-override']);

      releaseStaleDisposal();
      await replacement;
      await root.dispose();

      expect(events).toEqual([
        'destroy:start:before-override',
        'destroy:end:before-override',
        'resolved:after-override',
      ]);
    });

    it('surfaces descendant stale disposal failures before resolving a root replacement', async () => {
      const CONFIG = Symbol('FailingDescendantConfig');

      class RequestConsumer {
        onDestroy() {
          throw new Error('descendant stale failed');
        }
      }

      const root = new Container().register(
        { provide: CONFIG, useValue: 'before-override' },
        { provide: RequestConsumer, scope: 'request', useClass: RequestConsumer, inject: [CONFIG] },
      );
      const requestScope = root.createRequestScope();

      await requestScope.resolve(RequestConsumer);
      root.override({ provide: CONFIG, useValue: 'after-override' });

      await expect(root.resolve(CONFIG)).rejects.toThrow('descendant stale failed');
      await expect(root.resolve(CONFIG)).resolves.toBe('after-override');
      await expect(root.dispose()).rejects.toThrow('descendant stale failed');
    });

    it('does not delay unrelated root resolution for a child-local override', async () => {
      const events: string[] = [];
      const ROOT_VALUE = Symbol('UnrelatedRootValue');
      const CHILD_SERVICE = Symbol('ChildLocalService');
      let releaseStaleDisposal!: () => void;
      const staleDisposal = new Promise<void>((resolve) => {
        releaseStaleDisposal = resolve;
      });

      class FirstChildService {
        async onDestroy() {
          events.push('child:destroy:start');
          await staleDisposal;
          events.push('child:destroy:end');
        }
      }

      class SecondChildService {}

      const root = new Container().register({ provide: ROOT_VALUE, useValue: 'root' });
      const requestScope = root
        .createRequestScope()
        .override({ provide: CHILD_SERVICE, scope: 'request', useClass: FirstChildService });

      await requestScope.resolve(CHILD_SERVICE);
      requestScope.override({ provide: CHILD_SERVICE, scope: 'request', useClass: SecondChildService });

      const rootResolution = root.resolve<string>(ROOT_VALUE).then((value) => events.push(`root:resolved:${value}`));
      await new Promise<void>((resolve) => setImmediate(resolve));
      const eventsBeforeRelease = [...events];

      releaseStaleDisposal();
      await rootResolution;
      await requestScope.resolve(CHILD_SERVICE);
      await root.dispose();

      expect(eventsBeforeRelease).toEqual(['child:destroy:start', 'root:resolved:root']);
    });

    it('does not leak child-local stale disposal failures into unrelated root resolution', async () => {
      const ROOT_VALUE = Symbol('FailureIsolatedRootValue');
      const CHILD_SERVICE = Symbol('FailingChildLocalService');

      class FirstChildService {
        onDestroy() {
          throw new Error('child-local stale failed');
        }
      }

      class SecondChildService {}

      const root = new Container().register({ provide: ROOT_VALUE, useValue: 'root' });
      const requestScope = root
        .createRequestScope()
        .override({ provide: CHILD_SERVICE, scope: 'request', useClass: FirstChildService });

      await requestScope.resolve(CHILD_SERVICE);
      requestScope.override({ provide: CHILD_SERVICE, scope: 'request', useClass: SecondChildService });

      await expect(root.resolve(ROOT_VALUE)).resolves.toBe('root');
      await expect(requestScope.resolve(CHILD_SERVICE)).rejects.toThrow('child-local stale failed');
      await expect(requestScope.resolve(CHILD_SERVICE)).resolves.toBeInstanceOf(SecondChildService);
      await expect(root.dispose()).rejects.toThrow('child-local stale failed');
    });

    it('disposes stale overridden multi singleton instances immediately and exactly once', async () => {
      const events: string[] = [];
      const token = Symbol('multi-rotating-disposable-token');

      class PluginA {
        onDestroy() {
          events.push('plugin-a');
        }
      }

      class PluginB {
        onDestroy() {
          events.push('plugin-b');
        }
      }

      class PluginC {
        onDestroy() {
          events.push('plugin-c');
        }
      }

      const container = new Container().register(
        { provide: token, useClass: PluginA, multi: true },
        { provide: token, useClass: PluginB, multi: true },
      );

      await container.resolve(token);

      container.override({ provide: token, useClass: PluginC, multi: true });
      await Promise.resolve();

      expect(events.slice().sort()).toEqual(['plugin-a', 'plugin-b']);

      await container.resolve(token);
      await container.dispose();

      expect(events.filter((event) => event === 'plugin-a')).toHaveLength(1);
      expect(events.filter((event) => event === 'plugin-b')).toHaveLength(1);
      expect(events.filter((event) => event === 'plugin-c')).toHaveLength(1);
    });

    it('does not retain stale singleton instances across repeated overrides', async () => {
      const events: string[] = [];
      const token = Symbol('rotating-disposable-token');

      class VersionedService {
        constructor(private readonly name: string) {}

        onDestroy() {
          events.push(this.name);
        }
      }

      const container = new Container().register({
        provide: token,
        useFactory: () => new VersionedService('v1'),
      });

      await container.resolve(token);

      container.override({
        provide: token,
        useFactory: () => new VersionedService('v2'),
      });
      await Promise.resolve();
      await container.resolve(token);

      container.override({
        provide: token,
        useFactory: () => new VersionedService('v3'),
      });
      await Promise.resolve();
      await container.resolve(token);

      await container.dispose();

      expect(events).toEqual(['v1', 'v2', 'v3']);
    });
    it('calls onDestroy for resolved multi-provider singleton instances on dispose', async () => {
      const events: string[] = [];
      const token = Symbol('multi-disposable');

      class PluginA {
        onDestroy() {
          events.push('plugin-a');
        }
      }

      class PluginB {
        onDestroy() {
          events.push('plugin-b');
        }
      }

      const container = new Container().register(
        { provide: token, useClass: PluginA, multi: true },
        { provide: token, useClass: PluginB, multi: true },
      );

      await container.resolve(token);
      await container.dispose();

      expect(events).toContain('plugin-a');
      expect(events).toContain('plugin-b');
    });

    it('evicts multi singleton cache when override uses non-default scope', async () => {
      const events: string[] = [];
      const token = Symbol('multi-non-default-scope-override');

      class PluginA {
        onDestroy() {
          events.push('plugin-a');
        }
      }

      class PluginB {
        onDestroy() {
          events.push('plugin-b');
        }
      }

      const container = new Container().register({ provide: token, useClass: PluginA, multi: true });

      await container.resolve(token);

      container.override({ provide: token, useClass: PluginB, multi: true, scope: 'transient' });
      await Promise.resolve();

      expect(events).toContain('plugin-a');

      await container.dispose();

      expect(events.filter((e) => e === 'plugin-a')).toHaveLength(1);
    });
  });
});

describe('Recovery-oriented error context', () => {
  it('ContainerResolutionError for missing provider includes token name and hint', async () => {
    const TOKEN = Symbol('MissingService');
    const container = new Container();

    const error = await container.resolve(TOKEN).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ContainerResolutionError);
    const message = (error as ContainerResolutionError).message;
    expect(message).toContain('MissingService');
    expect(message).toContain('Hint:');
    expect(message).toContain('provider');
  });

  it('ContainerResolutionError for disposed container includes hint', async () => {
    const container = new Container();
    await container.dispose();

    const error = await container.resolve(Symbol('any')).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ContainerResolutionError);
    expect((error as ContainerResolutionError).message).toContain('Hint:');
  });

  it('RequestScopeResolutionError includes token name and hint about createRequestScope', async () => {
    class RequestService {}

    const root = new Container().register({
      provide: RequestService,
      scope: 'request',
      useClass: RequestService,
    });

    const error = await root.resolve(RequestService).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RequestScopeResolutionError);
    const message = (error as RequestScopeResolutionError).message;
    expect(message).toContain('RequestService');
    expect(message).toContain('Hint:');
    expect(message).toContain('createRequestScope');
  });

  it('ScopeMismatchError includes token names and hint when singleton depends on request-scoped', async () => {
    class RequestDep {}
    class SingletonService {
      constructor(readonly dep: RequestDep) {}
    }

    const container = new Container().register(
      { provide: RequestDep, scope: 'request', useClass: RequestDep },
      { provide: SingletonService, useClass: SingletonService, inject: [RequestDep] },
    );

    const error = await container.resolve(SingletonService).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ScopeMismatchError);
    const message = (error as ScopeMismatchError).message;
    expect(message).toContain('SingletonService');
    expect(message).toContain('RequestDep');
    expect(message).toContain('Hint:');
  });

  it.each([
    { token: class SingletonService {}, name: 'SingletonService' },
    { token: 'singleton-token', name: 'singleton-token' },
    { token: Symbol('singleton-token'), name: 'Symbol(singleton-token)' },
  ])('ScopeMismatchError formats $name when registering singleton on request scope (#4022)', ({ token, name }) => {
    const root = new Container();
    const requestScope = root.createRequestScope();

    try {
      requestScope.register({ provide: token, useValue: 'value' });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ScopeMismatchError);
      if (!(error instanceof ScopeMismatchError)) {
        throw error;
      }

      expect(error.message.split('\n')[0]).toBe(
        `Singleton provider ${name} cannot be registered on a request-scope container.`,
      );
      expect(error.code).toBe('SCOPE_MISMATCH');
      expect(error.meta).toEqual({
        token: name,
        scope: 'singleton',
        hint: 'Register it on the root container before creating the request scope, or use container.override() within the request scope instead.',
      });
      expect(error.message).toContain('Hint:');
      expect(error.message).toContain('root container');
    }
  });

  it('DuplicateProviderError includes token name and hint', () => {
    class MyService {}

    try {
      new Container().register(MyService, MyService);
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DuplicateProviderError);
      const message = (error as DuplicateProviderError).message;
      expect(message).toContain('MyService');
      expect(message).toContain('Hint:');
      expect(message).toContain('override');
    }
  });

  it('CircularDependencyError includes dependency chain and hint', async () => {
    class ServiceA {
      constructor(public b: ServiceB) {}
    }

    class ServiceB {
      constructor(public a: ServiceA) {}
    }

    const container = new Container().register(
      { provide: ServiceA, useClass: ServiceA, inject: [ServiceB] },
      { provide: ServiceB, useClass: ServiceB, inject: [ServiceA] },
    );

    const error = await container.resolve(ServiceA).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CircularDependencyError);
    const message = (error as CircularDependencyError).message;
    expect(message).toContain('Dependency chain:');
    expect(message).toContain('Hint:');
    expect(message).toContain('ForwardRef.create');
  });

  it('error meta includes machine-readable token for ContainerResolutionError', async () => {
    const TOKEN = Symbol('MyToken');
    const container = new Container();

    const error = await container.resolve(TOKEN).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ContainerResolutionError);
    expect((error as ContainerResolutionError).meta).toBeDefined();
    expect((error as ContainerResolutionError).meta!['token']).toContain('MyToken');
    expect((error as ContainerResolutionError).meta!['hint']).toBeDefined();
  });
});
