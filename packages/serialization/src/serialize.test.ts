import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { Exclude } from './decorators/exclude.js';
import { Expose } from './decorators/expose.js';
import { Transform } from './decorators/transform.js';
import { Expose as PublicExpose, Transform as PublicTransform, serialize as publicSerialize } from './index.js';
import { serialize } from './serialize.js';

describe('serialize', () => {
  it('removes excluded fields from serialized output', () => {
    class UserView {
      id: string;

      @Exclude()
      password: string;

      constructor(id: string, password: string) {
        this.id = id;
        this.password = password;
      }
    }

    expect(serialize(new UserView('u-1', 'secret'))).toEqual({ id: 'u-1' });
  });

  it('keeps only exposed fields when excludeExtraneous is enabled', () => {
    @Expose({ excludeExtraneous: true })
    class UserView {
      @Expose()
      id: string;

      email: string;

      constructor(id: string, email: string) {
        this.id = id;
        this.email = email;
      }
    }

    expect(serialize(new UserView('u-1', 'u-1@example.com'))).toEqual({ id: 'u-1' });
  });

  it('applies transform functions before recursive serialization', () => {
    class UserView {
      @Transform((value) => String(value).toUpperCase())
      displayName: string;

      constructor(displayName: string) {
        this.displayName = displayName;
      }
    }

    expect(serialize(new UserView('fluo'))).toEqual({ displayName: 'FLUO' });
  });

  it('recursively serializes a decorated DTO returned by a transform so its excluded fields are stripped', () => {
    class CredentialView {
      id: string;

      @Exclude()
      secret: string;

      constructor(id: string, secret: string) {
        this.id = id;
        this.secret = secret;
      }
    }

    class AccountView {
      @Transform((value) => new CredentialView(String(value), 'hidden'))
      credential: unknown;

      constructor(credentialId: string) {
        this.credential = credentialId;
      }
    }

    expect(serialize(new AccountView('c-1'))).toEqual({ credential: { id: 'c-1' } });
  });

  it('supports the documented public DTO population and value-only transform pattern', () => {
    type InternalPostRecord = {
      id: string;
      title: string;
      body: string;
      published: boolean;
    };

    const transformCalls: Array<readonly unknown[]> = [];

    @PublicExpose({ excludeExtraneous: true })
    class PublicPostDto {
      @PublicExpose()
      id = '';

      @PublicExpose()
      title = '';

      @PublicExpose()
      @PublicTransform((...args: unknown[]) => {
        transformCalls.push(args);
        return String(args[0]).trim();
      })
      body = '';

      @PublicExpose()
      published = false;
    }

    const internalRecord: InternalPostRecord = {
      id: 'post-1',
      title: 'Intro',
      body: '  Hello fluo  ',
      published: true,
    };

    const dto = Object.assign(new PublicPostDto(), {
      id: internalRecord.id,
      title: internalRecord.title,
      body: internalRecord.body,
      published: internalRecord.published,
    });

    const serialized = publicSerialize(dto);

    expect(transformCalls).toStrictEqual([[internalRecord.body]]);
    expect(serialized).toEqual({
      id: 'post-1',
      title: 'Intro',
      body: 'Hello fluo',
      published: true,
    });
  });

  it('serializes nested metadata-bearing objects and arrays recursively', () => {
    class ProfileView {
      @Exclude()
      secret: string;

      nickname: string;

      constructor(nickname: string, secret: string) {
        this.nickname = nickname;
        this.secret = secret;
      }
    }

    class UserView {
      @Expose()
      profile: ProfileView;

      @Expose()
      profiles: ProfileView[];

      constructor(profile: ProfileView, profiles: ProfileView[]) {
        this.profile = profile;
        this.profiles = profiles;
      }
    }

    expect(
      serialize(
        new UserView(
          new ProfileView('alpha', 'hidden-1'),
          [new ProfileView('beta', 'hidden-2')],
        ),
      ),
    ).toEqual({
      profile: { nickname: 'alpha' },
      profiles: [{ nickname: 'beta' }],
    });
  });

  it('recurses into class instances without metadata so decorated child fields are respected', () => {
    class Inner {
      @Exclude()
      secret: string;

      public: string;

      constructor(secret: string, pub: string) {
        this.secret = secret;
        this.public = pub;
      }
    }

    class Outer {
      inner: Inner;

      constructor(inner: Inner) {
        this.inner = inner;
      }
    }

    const result = serialize(new Outer(new Inner('should-not-appear', 'visible'))) as {
      inner: Record<string, unknown>;
    };

    expect(result.inner.public).toBe('visible');
    expect(result.inner.secret).toBeUndefined();
  });

  it('does not alter plain objects without serialization metadata', () => {
    const plain = {
      id: 'p-1',
      nested: {
        ok: true,
      },
    };

    expect(serialize(plain)).toEqual(plain);
  });

  it('serializes cyclic object graphs into JSON-safe output', () => {
    class NodeView {
      @Expose()
      name: string;

      @Expose()
      next?: NodeView;

      constructor(name: string) {
        this.name = name;
      }
    }

    const root = new NodeView('root');
    root.next = root;
    const serialized = serialize(root) as { name: string; next?: unknown };

    expect(serialized.name).toBe('root');
    expect(serialized.next).toBeUndefined();
    expect(() => JSON.stringify(serialized)).not.toThrow();
  });

  it('cuts self-referential arrays to undefined', () => {
    const input: unknown[] = ['root'];
    input.push(input);

    const serialized = serialize(input) as unknown[];

    expect(serialized).toEqual(['root', undefined]);
    expect(() => JSON.stringify(serialized)).not.toThrow();
  });

  it('handles mixed object-array cycles without recursion', () => {
    const input: { id: string; children: unknown[] } = {
      children: [],
      id: 'root',
    };
    input.children.push({ id: 'child', parent: input });

    const serialized = serialize(input) as {
      children: Array<{ id: string; parent?: unknown }>;
      id: string;
    };

    expect(serialized).toEqual({
      children: [{ id: 'child', parent: undefined }],
      id: 'root',
    });
    expect(() => JSON.stringify(serialized)).not.toThrow();
  });

  it('preserves shared references across array and object boundaries', () => {
    const shared = { id: 'shared-node' };
    const input = {
      items: [shared],
      primary: shared,
    };

    const serialized = serialize(input) as {
      items: Array<{ id: string }>;
      primary: { id: string };
    };

    expect(serialized.items[0]).toEqual({ id: 'shared-node' });
    expect(serialized.primary).toEqual({ id: 'shared-node' });
    expect(serialized.primary).toBe(serialized.items[0]);
  });

  it('preserves shared references instead of dropping revisited objects', () => {
    const shared = { id: 'shared-node' };
    const input = {
      first: shared,
      second: shared,
    };

    const serialized = serialize(input) as {
      first?: { id: string };
      second?: { id: string };
    };

    expect(serialized.first).toEqual({ id: 'shared-node' });
    expect(serialized.second).toEqual({ id: 'shared-node' });
    expect(serialized.second).toBe(serialized.first);
  });

  it('reuses one serialized array when nested branches share an input array', () => {
    const shared = ['alpha', 'beta'];
    const input = {
      first: { items: shared },
      second: { items: shared },
    };

    const serialized = serialize(input) as typeof input;

    expect(serialized.first.items).toEqual(['alpha', 'beta']);
    expect(serialized.second.items).toBe(serialized.first.items);
    expect(serialized.first.items).not.toBe(shared);
  });

  it('preserves shared decorated class-instance references across sibling fields', () => {
    class ProfileView {
      @Expose()
      id: string;

      @Exclude()
      secret: string;

      constructor(id: string, secret: string) {
        this.id = id;
        this.secret = secret;
      }
    }

    const shared = new ProfileView('shared-profile', 'hidden');
    const input = {
      first: shared,
      second: shared,
    };

    const serialized = serialize(input) as {
      first?: { id: string };
      second?: { id: string };
    };

    expect(serialized.first).toEqual({ id: 'shared-profile' });
    expect(serialized.second).toEqual({ id: 'shared-profile' });
    expect(serialized.second).toBe(serialized.first);
  });

  it('inherits base-class expose, exclude, and transform metadata on derived instances', () => {
    @Expose({ excludeExtraneous: true })
    class BaseView {
      @Expose()
      id: string;

      @Expose()
      @Transform((value) => String(value).toUpperCase())
      name: string;

      @Exclude()
      internalToken: string;

      constructor(id: string, name: string, internalToken: string) {
        this.id = id;
        this.name = name;
        this.internalToken = internalToken;
      }
    }

    class DerivedView extends BaseView {
      @Expose()
      role: string;

      constructor(id: string, name: string, internalToken: string, role: string) {
        super(id, name, internalToken);
        this.role = role;
      }
    }

    expect(serialize(new DerivedView('u-1', 'fluo', 'secret', 'admin'))).toEqual({
      id: 'u-1',
      name: 'FLUO',
      role: 'admin',
    });
  });

  it('isolates inherited field metadata when a child overrides a base field', () => {
    // Given
    @Expose({ excludeExtraneous: true })
    class BaseView {
      @Expose()
      id = 'base-1';

      @Expose()
      secret = 'base-secret';
    }

    class ChildView extends BaseView {
      @Exclude()
      override secret = 'child-secret';
    }

    class SiblingView extends BaseView {}

    // When
    const base = serialize(new BaseView());
    const child = serialize(new ChildView());
    const sibling = serialize(new SiblingView());

    // Then
    expect(base).toEqual({
      id: 'base-1',
      secret: 'base-secret',
    });
    expect(child).toEqual({ id: 'base-1' });
    expect(sibling).toEqual({
      id: 'base-1',
      secret: 'base-secret',
    });
  });

  it('isolates inherited class options when a child overrides excludeExtraneous', () => {
    // Given
    @Expose({ excludeExtraneous: true })
    class BaseView {
      @Expose()
      id = 'base-1';

      internalState = 'base-only';
    }

    @Expose({ excludeExtraneous: false })
    class ChildView extends BaseView {}

    class SiblingView extends BaseView {}

    // When
    const base = serialize(new BaseView());
    const child = serialize(new ChildView());
    const sibling = serialize(new SiblingView());

    // Then
    expect(base).toEqual({ id: 'base-1' });
    expect(child).toEqual({
      id: 'base-1',
      internalState: 'base-only',
    });
    expect(sibling).toEqual({ id: 'base-1' });
  });

  it('preserves inherited excludeExtraneous when derived classes use class-level Expose without options', () => {
    @Expose({ excludeExtraneous: true })
    class BaseView {
      @Expose()
      id = 'u-1';

      inheritedInternal = 'hidden-base';
    }

    @Expose()
    class DerivedView extends BaseView {
      @Expose()
      role = 'admin';

      derivedInternal = 'hidden-derived';
    }

    expect(serialize(new DerivedView())).toEqual({
      id: 'u-1',
      role: 'admin',
    });
  });

  it('lets derived classes explicitly override inherited excludeExtraneous with false', () => {
    @Expose({ excludeExtraneous: true })
    class BaseView {
      @Expose()
      id = 'u-1';

      @Exclude()
      inheritedSecret = 'hidden';
    }

    @Expose({ excludeExtraneous: false })
    class DerivedView extends BaseView {
      role = 'admin';
    }

    expect(serialize(new DerivedView())).toEqual({
      id: 'u-1',
      role: 'admin',
    });
  });

  it('executes inherited transforms once each in declaration order', () => {
    // Given
    let transformCalls = 0;

    class BaseView {
      @Transform((value) => {
        transformCalls += 1;
        return `${String(value)}B`;
      })
      label: string;

      constructor(label: string) {
        this.label = label;
      }
    }

    class DerivedView extends BaseView {
      @Transform((value) => {
        transformCalls += 1;
        return `${String(value)}C`;
      })
      override label: string;

      constructor(label: string) {
        super(label);
        this.label = label;
      }
    }

    // When
    const serialized = serialize(new DerivedView('x'));

    // Then
    expect(serialized).toEqual({ label: 'xBC' });
    expect(transformCalls).toBe(2);
  });

  it('does not emit undecorated undefined fields when excludeExtraneous is enabled', () => {
    @Expose({ excludeExtraneous: true })
    class UserView {
      @Expose()
      id = 'u-1';

      optional?: string;
    }

    expect(serialize(new UserView())).toEqual({ id: 'u-1' });
  });

  it('serializes enumerable symbol-keyed properties in plain objects', () => {
    const token = Symbol('token');
    const input: Record<string | symbol, unknown> = {
      regular: 'value',
      [token]: { nested: true },
    };

    const serialized = serialize(input) as Record<string | symbol, unknown>;

    expect(serialized.regular).toBe('value');
    expect(serialized[token]).toEqual({ nested: true });
  });

  it('does not leak non-enumerable symbol-keyed properties from decorated instances', () => {
    const publicToken = Symbol('public-token');
    const internalToken = Symbol('internal-token');

    class TokenView {
      @Expose()
      id = 'view-1';

      constructor() {
        Object.defineProperty(this, publicToken, {
          configurable: true,
          enumerable: true,
          value: 'public',
          writable: true,
        });
        Object.defineProperty(this, internalToken, {
          configurable: true,
          enumerable: false,
          value: 'secret',
          writable: true,
        });
      }
    }

    const serialized = serialize(new TokenView()) as Record<string | symbol, unknown>;

    expect(serialized.id).toBe('view-1');
    expect(serialized[publicToken]).toBe('public');
    expect(serialized[internalToken]).toBeUndefined();
  });

  it('serializes null-prototype records without crashing', () => {
    const input = Object.create(null) as Record<string, unknown>;
    input.id = 'p-1';
    input.nested = Object.create(null) as Record<string, unknown>;
    (input.nested as Record<string, unknown>).ok = true;

    expect(serialize(input)).toEqual({
      id: 'p-1',
      nested: { ok: true },
    });
  });

  it('serializes own __proto__ keys as data without polluting output prototypes', () => {
    const input = { safe: true } as Record<string, unknown>;

    Object.defineProperty(input, '__proto__', {
      configurable: true,
      enumerable: true,
      value: {
        polluted: true,
      },
      writable: true,
    });

    const serialized = serialize(input) as Record<string, unknown>;

    expect(Object.keys(serialized)).toEqual(['safe', '__proto__']);
    expect(Object.getPrototypeOf(serialized)).toBe(Object.prototype);
    expect(Object.hasOwn(serialized, '__proto__')).toBe(true);
    expect(serialized.safe).toBe(true);
    expect(serialized.__proto__).toEqual({ polluted: true });
    expect((serialized as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('serializes exposed own __proto__ keys on decorated instances without prototype mutation', () => {
    @Expose({ excludeExtraneous: true })
    class DangerousView {
      @Expose()
      safe = true;

      @Expose()
      ['__proto__']!: Record<string, unknown>;

      constructor() {
        Object.defineProperty(this, '__proto__', {
          configurable: true,
          enumerable: true,
          value: {
            polluted: true,
          },
          writable: true,
        });
      }
    }

    const serialized = serialize(new DangerousView()) as Record<string, unknown>;

    expect(Object.keys(serialized)).toEqual(['safe', '__proto__']);
    expect(Object.getPrototypeOf(serialized)).toBe(Object.prototype);
    expect(Object.hasOwn(serialized, '__proto__')).toBe(true);
    expect(serialized.safe).toBe(true);
    expect(serialized.__proto__).toEqual({ polluted: true });
    expect((serialized as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('treats plain objects with unsafe constructor fields as plain records', () => {
    const input = {
      constructor: {
        danger: true,
      },
      nested: {
        constructor: 'still-data',
        ok: true,
      },
      ok: true,
    };

    expect(serialize(input)).toEqual(input);
  });

  it('keeps own prototype keys as plain data fields', () => {
    const input = {
      prototype: {
        safe: true,
      },
      nested: {
        prototype: 'still-data',
      },
    };

    const serialized = serialize(input) as {
      prototype: { safe: boolean };
      nested: { prototype: string };
    };

    expect(Object.getPrototypeOf(serialized)).toBe(Object.prototype);
    expect(serialized).toEqual(input);
  });

  it('preserves non-JSON leaf values instead of coercing them implicitly', () => {
    const createdAt = new Date('2026-03-24T00:00:00.000Z');
    const onSerialize = () => 'ok';
    const marker = Symbol.for('fluo.serialization.marker');
    const input = {
      createdAt,
      nested: {
        handler: onSerialize,
        marker,
      },
      total: 1n,
    };

    const serialized = serialize(input) as {
      createdAt: Date;
      nested: { handler: typeof onSerialize; marker: symbol };
      total: bigint;
    };

    expect(serialized.createdAt).toBe(createdAt);
    expect(serialized.nested.handler).toBe(onSerialize);
    expect(serialized.nested.marker).toBe(marker);
    expect(serialized.total).toBe(1n);
  });

  it('preserves every documented opaque built-in instead of flattening them as DTO-like instances', () => {
    const createdAt = new Date('2026-03-24T00:00:00.000Z');
    const roles = new Map([['admin', true]]);
    const tags = new Set(['framework']);
    const profileUrl = new URL('https://fluo.dev/users/u-1');
    const searchParams = new URLSearchParams([['role', 'admin']]);
    const routePattern = /^\/users\/[a-z0-9-]+$/u;
    const failure = new Error('not serialized as an empty object');
    const binaryBuffer = new ArrayBuffer(8);
    const typedScores = new Uint16Array([100, 200]);
    const weakRoles = new WeakMap<object, string>();
    const weakTags = new WeakSet<object>();
    const pendingProfile = Promise.resolve({ id: 'u-1' });

    class UserView {
      @Expose()
      createdAt = createdAt;

      @Expose()
      roles = roles;

      @Expose()
      tags = tags;

      @Expose()
      profileUrl = profileUrl;

      @Expose()
      searchParams = searchParams;

      @Expose()
      routePattern = routePattern;

      @Expose()
      failure = failure;

      @Expose()
      binaryBuffer = binaryBuffer;

      @Expose()
      typedScores = typedScores;

      @Expose()
      weakRoles = weakRoles;

      @Expose()
      weakTags = weakTags;

      @Expose()
      pendingProfile = pendingProfile;
    }

    const serialized = serialize(new UserView()) as {
      createdAt: Date;
      roles: Map<string, boolean>;
      tags: Set<string>;
      profileUrl: URL;
      searchParams: URLSearchParams;
      routePattern: RegExp;
      failure: Error;
      binaryBuffer: ArrayBuffer;
      typedScores: Uint16Array;
      weakRoles: WeakMap<object, string>;
      weakTags: WeakSet<object>;
      pendingProfile: Promise<{ id: string }>;
    };

    expect(serialized.createdAt).toBe(createdAt);
    expect(serialized.roles).toBe(roles);
    expect(serialized.tags).toBe(tags);
    expect(serialized.profileUrl).toBe(profileUrl);
    expect(serialized.searchParams).toBe(searchParams);
    expect(serialized.routePattern).toBe(routePattern);
    expect(serialized.failure).toBe(failure);
    expect(serialized.binaryBuffer).toBe(binaryBuffer);
    expect(serialized.typedScores).toBe(typedScores);
    expect(serialized.weakRoles).toBe(weakRoles);
    expect(serialized.weakTags).toBe(weakTags);
    expect(serialized.pendingProfile).toBe(pendingProfile);
  });

  it('preserves cross-realm built-ins directly and nested with reference identity', () => {
    const foreign = runInNewContext(`({
      date: new Date(0),
      map: new Map([['admin', true]]),
      set: new Set(['framework']),
      error: new Error('foreign failure'),
      regexp: /^foreign$/u,
      buffer: new ArrayBuffer(4),
      promise: Promise.resolve(1),
    })`) as Record<string, object>;

    for (const value of Object.values(foreign)) {
      expect(value instanceof Object).toBe(false);
      expect(serialize(value)).toBe(value);
    }

    const serialized = serialize({ nested: foreign, list: Object.values(foreign) }) as {
      list: object[];
      nested: Record<string, object>;
    };

    for (const [key, value] of Object.entries(foreign)) {
      expect(serialized.nested[key]).toBe(value);
    }
    expect(serialized.list).toEqual(Object.values(foreign));
    serialized.list.forEach((value, index) => {
      expect(value).toBe(Object.values(foreign)[index]);
    });
  });

  it('preserves foreign-realm URL and URLSearchParams through internal brand checks while walking spoofed tags', () => {
    // node:vm contexts expose no URL globals, so a host URL re-parented onto a foreign-realm prototype models a
    // cross-realm instance: its toString tag survives and `instanceof` fails, while its internal state is intact.
    const foreignUrlPrototype = runInNewContext('({ [Symbol.toStringTag]: "URL" })') as object;
    const foreignParamsPrototype = runInNewContext('({ [Symbol.toStringTag]: "URLSearchParams" })') as object;
    const url = Object.setPrototypeOf(new URL('https://fluo.test/users?id=1'), foreignUrlPrototype) as object;
    const params = Object.setPrototypeOf(new URLSearchParams('page=2'), foreignParamsPrototype) as object;

    for (const value of [url, params]) {
      expect(value instanceof URL || value instanceof URLSearchParams).toBe(false);
      expect(serialize(value)).toBe(value);
    }

    const serialized = serialize({ nested: { url, params }, list: [url, params] }) as {
      list: object[];
      nested: { params: object; url: object };
    };

    expect(serialized.nested.url).toBe(url);
    expect(serialized.nested.params).toBe(params);
    expect(serialized.list[0]).toBe(url);
    expect(serialized.list[1]).toBe(params);

    const spoofedUrl = Object.assign(Object.create(foreignUrlPrototype) as object, { href: 'https://spoof.test' });
    const spoofedParams = Object.assign(Object.create(foreignParamsPrototype) as object, { page: '2' });

    expect(serialize(spoofedUrl)).toEqual({ href: 'https://spoof.test' });
    expect(serialize(spoofedUrl)).not.toBe(spoofedUrl);
    expect(serialize(spoofedParams)).toEqual({ page: '2' });
    expect(serialize(spoofedParams)).not.toBe(spoofedParams);
  });

  it('passes undecorated toJSON value objects through so the JSON writer applies their own representation', () => {
    class Money {
      constructor(public cents: number) {}

      toJSON(): string {
        return (this.cents / 100).toFixed(2);
      }
    }

    class Id {
      #hex = 'abc';

      toJSON(): string {
        return this.#hex;
      }
    }

    const money = new Money(1234);
    const id = new Id();
    const serialized = serialize({ m: money, id, items: [money, id] }) as {
      id: Id;
      items: unknown[];
      m: Money;
    };

    expect(serialize(money)).toBe(money);
    expect(serialized.m).toBe(money);
    expect(serialized.id).toBe(id);
    expect(serialized.items[0]).toBe(money);
    expect(serialized.items[1]).toBe(id);
    expect(JSON.stringify(serialized)).toBe('{"m":"12.34","id":"abc","items":["12.34","abc"]}');
  });

  it('passes plain and null-prototype records with a callable toJSON through unchanged', () => {
    const price = { cents: 1234 };
    Object.defineProperty(price, 'toJSON', { value: () => '12.34' });
    const tag = Object.assign(Object.create(null) as Record<string, unknown>, {
      label: 'raw',
      toJSON: () => 'tag',
    });
    const serialized = serialize({ items: [price, tag], price, tag }) as {
      items: unknown[];
      price: unknown;
      tag: unknown;
    };

    expect(serialize(price)).toBe(price);
    expect(serialize(tag)).toBe(tag);
    expect(serialized.price).toBe(price);
    expect(serialized.tag).toBe(tag);
    expect(serialized.items[0]).toBe(price);
    expect(serialized.items[1]).toBe(tag);
    expect(JSON.stringify(serialized)).toBe('{"items":["12.34","tag"],"price":"12.34","tag":"tag"}');
  });

  it('still walks plain records whose toJSON is not callable', () => {
    const record = { id: 'r-1', toJSON: 'not-callable' };
    const serialized = serialize(record);

    expect(serialized).not.toBe(record);
    expect(serialized).toEqual({ id: 'r-1', toJSON: 'not-callable' });
  });

  it('keeps metadata-driven shaping for decorated classes that define toJSON', () => {
    class AccountView {
      id: string;

      @Exclude()
      password: string;

      constructor(id: string, password: string) {
        this.id = id;
        this.password = password;
      }

      toJSON(): string {
        return `account:${this.id}:${this.password}`;
      }
    }

    const account = new AccountView('a-1', 'secret');

    expect(serialize(account)).toEqual({ id: 'a-1' });
    expect(JSON.stringify(serialize({ accounts: [account] }))).toBe('{"accounts":[{"id":"a-1"}]}');
  });

  it('preserves ReadableStream and Blob values as opaque pass-through values', () => {
    const stream = new ReadableStream<Uint8Array>();
    const blob = new Blob(['x']);
    const serialized = serialize({ blob, stream }) as { blob: Blob; stream: ReadableStream<Uint8Array> };

    expect(serialize(stream)).toBe(stream);
    expect(serialize(blob)).toBe(blob);
    expect(serialized.stream).toBe(stream);
    expect(serialized.blob).toBe(blob);
  });

  it('preserves native File values as opaque pass-through values', () => {
    const file = new File(['fluo'], 'native.txt');
    const serialized = serialize({ file }) as { file: File };

    expect(serialize(file)).toBe(file);
    expect(serialized.file).toBe(file);
    expect(JSON.stringify(serialized)).toBe(JSON.stringify({ file }));
  });

  it('still walks ordinary DTOs and records that only resemble opaque values', () => {
    class Nested {
      visible = 'yes';

      @Exclude()
      hidden = 'no';
    }

    class PlainHolder {
      size = 1;
      nested = new Nested();
    }

    // Thenable lookalike: the key is computed so lint/suspicious/noThenProperty does not flag the fixture.
    const thenKey = 'then';
    const record = Object.assign(Object.create(null) as Record<string, unknown>, { size: 2, [thenKey]: 'not-a-promise' });

    expect(serialize(new PlainHolder())).toEqual({ nested: { visible: 'yes' }, size: 1 });
    expect(serialize(record)).toEqual({ size: 2, [thenKey]: 'not-a-promise' });
    class MapLookalike {
      size = 3;

      get [Symbol.toStringTag](): string {
        return 'Map';
      }
    }

    const lookalike = new MapLookalike();
    const serializedLookalike = serialize(lookalike);

    expect(serializedLookalike).not.toBe(lookalike);
    expect(serializedLookalike).toEqual({ size: 3 });
  });

  it.each(['Error', 'Promise', 'Blob', 'File', 'ReadableStream'])(
    'still walks DTOs that spoof the %s tag and strips excluded fields on them and their descendants',
    (tag: string) => {
      class Nested {
        visible = 'yes';

        @Exclude()
        hidden = 'no';
      }

      class UndecoratedSpoof {
        id = 'u-1';
        nested = new Nested();

        get [Symbol.toStringTag](): string {
          return tag;
        }
      }

      class DecoratedSpoof {
        id = 'd-1';

        @Exclude()
        secret = 'hidden';

        nested = new Nested();

        get [Symbol.toStringTag](): string {
          return tag;
        }
      }

      const undecorated = new UndecoratedSpoof();
      const decorated = new DecoratedSpoof();

      expect(Object.prototype.toString.call(undecorated)).toBe(`[object ${tag}]`);
      expect(serialize(undecorated)).not.toBe(undecorated);
      expect(serialize(undecorated)).toEqual({ id: 'u-1', nested: { visible: 'yes' } });
      expect(serialize({ items: [decorated] })).toEqual({ items: [{ id: 'd-1', nested: { visible: 'yes' } }] });
    },
  );

  it('keeps metadata-driven shaping over toJSON for classes with explicit excludeExtraneous: false', () => {
    @Expose({ excludeExtraneous: false })
    class ExplicitView {
      id = 'a';

      toJSON(): string {
        return 'custom';
      }
    }

    const view = new ExplicitView();

    expect(serialize(view)).not.toBe(view);
    expect(serialize(view)).toEqual({ id: 'a' });
    expect(JSON.stringify(serialize({ view }))).toBe('{"view":{"id":"a"}}');
  });

  it('serializes exposed own constructor keys on decorated instances without prototype mutation', () => {
    @Expose({ excludeExtraneous: false })
    class DangerousView {
      @Expose()
      safe = true;

      constructor() {
        Object.defineProperty(this, 'constructor', {
          configurable: true,
          enumerable: true,
          value: {
            polluted: true,
          },
          writable: true,
        });
      }
    }

    const serialized = serialize(new DangerousView()) as Record<string, unknown>;

    expect(Object.keys(serialized)).toEqual(['safe', 'constructor']);
    expect(Object.getPrototypeOf(serialized)).toBe(Object.prototype);
    expect(Object.hasOwn(serialized, 'constructor')).toBe(true);
    expect(serialized.safe).toBe(true);
    expect(serialized.constructor).toEqual({ polluted: true });
    expect((serialized as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('serializes exposed own prototype keys on decorated instances without prototype mutation', () => {
    @Expose({ excludeExtraneous: true })
    class DangerousView {
      @Expose()
      safe = true;

      @Expose()
      prototype!: Record<string, unknown>;

      constructor() {
        Object.defineProperty(this, 'prototype', {
          configurable: true,
          enumerable: true,
          value: {
            polluted: true,
          },
          writable: true,
        });
      }
    }

    const serialized = serialize(new DangerousView()) as Record<string, unknown>;

    expect(Object.keys(serialized)).toEqual(['safe', 'prototype']);
    expect(Object.getPrototypeOf(serialized)).toBe(Object.prototype);
    expect(Object.hasOwn(serialized, 'prototype')).toBe(true);
    expect(serialized.safe).toBe(true);
    expect(serialized.prototype).toEqual({ polluted: true });
    expect((serialized as { polluted?: boolean }).polluted).toBeUndefined();
  });
});
