import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import { cloneMutableValue } from './metadata/shared.js';
import { cloneWithFallback, fallbackClone } from './utils.js';

describe('fallbackClone', () => {
  it('preserves circular references, symbol keys, and custom prototypes', () => {
    const marker = Symbol('marker');

    class RichValue {
      name: string;
      self?: unknown;

      constructor(name: string) {
        this.name = name;
      }

      getLabel() {
        return `value:${this.name}`;
      }
    }

    const source = new RichValue('root') as RichValue & { child?: unknown; [marker]?: unknown };
    source.child = { nested: true };
    source.self = source;
    source[marker] = { enabled: true };

    const cloned = fallbackClone(source);

    expect(cloned).toBeInstanceOf(RichValue);
    expect(cloned).not.toBe(source);
    expect(cloned.getLabel()).toBe('value:root');
    expect(cloned.self).toBe(cloned);
    expect(cloned.child).toEqual({ nested: true });
    expect(cloned.child).not.toBe(source.child);
    expect(cloned[marker]).toEqual({ enabled: true });
    expect(cloned[marker]).not.toBe(source[marker]);
  });

  it('copies Buffer values without the deprecated Buffer constructor', () => {
    const emitWarning = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);

    try {
      const source = Buffer.from('ab');
      const cloned = fallbackClone(source);

      expect(emitWarning).not.toHaveBeenCalled();
      expect(Buffer.isBuffer(cloned)).toBe(true);
      expect(cloned).not.toBe(source);
      expect(cloned.toString()).toBe('ab');
      cloned[0] = 0x7a;
      expect(source.toString()).toBe('ab');
    } finally {
      emitWarning.mockRestore();
    }
  });

  it('keeps typed array subclasses and views detached with equal contents', () => {
    class TaggedBytes extends Uint8Array {
      tag() {
        return `bytes:${this.length}`;
      }
    }

    const backing = new ArrayBuffer(8);
    const source = {
      bytes: new Uint8Array([1, 2, 3]),
      floats: new Float64Array([1.5, -2]),
      view: new DataView(backing, 2, 4),
      tagged: new TaggedBytes([4, 5]),
      window: new Uint16Array(backing, 2, 2),
    };
    source.view.setUint8(0, 9);

    const cloned = fallbackClone(source);

    expect(cloned.bytes).toEqual(source.bytes);
    expect(cloned.bytes.buffer).not.toBe(source.bytes.buffer);
    expect(cloned.floats).toBeInstanceOf(Float64Array);
    expect(Array.from(cloned.floats)).toEqual([1.5, -2]);
    expect(cloned.view.byteLength).toBe(4);
    expect(cloned.view.getUint8(0)).toBe(9);
    expect(cloned.view.buffer).not.toBe(backing);
    expect(cloned.tagged).toBeInstanceOf(TaggedBytes);
    expect(cloned.tagged.tag()).toBe('bytes:2');
    expect(Array.from(cloned.tagged)).toEqual([4, 5]);
    expect(cloned.window.length).toBe(2);
    expect(cloned.window.byteOffset).toBe(0);
    expect(cloned.window.buffer.byteLength).toBe(4);
    cloned.bytes[0] = 0;
    expect(source.bytes[0]).toBe(1);
  });

  it('returns instances whose classes declare private members by reference', () => {
    class PrivateValue {
      #secret = 1;
      label = 'public';

      get secret() {
        return this.#secret;
      }
    }

    class DerivedPrivateValue extends PrivateValue {}

    class PrivateMethodValue {
      #read() {
        return 'method';
      }

      read() {
        return this.#read();
      }
    }

    const source = {
      direct: new PrivateValue(),
      derived: new DerivedPrivateValue(),
      method: new PrivateMethodValue(),
      nested: [{ value: 1 }],
    };

    const cloned = fallbackClone(source);
    const direct = cloneWithFallback(source.direct);

    expect(cloned).not.toBe(source);
    expect(cloned.nested[0]).not.toBe(source.nested[0]);
    expect(cloned.direct).toBe(source.direct);
    expect(cloned.derived).toBe(source.derived);
    expect(cloned.method).toBe(source.method);
    expect(direct).toBe(source.direct);
    expect(cloned.direct.secret).toBe(1);
    expect(cloned.derived.secret).toBe(1);
    expect(cloned.method.read()).toBe('method');
  });

  it('returns classes whose source merely contains private-name-like text by reference', () => {
    class PublicValue {
      pattern = /#tag/;
      options = { retries: 1 };
    }

    const source = new PublicValue();
    const cloned = fallbackClone(source);

    expect(cloned).toBe(source);
  });

  it('deep-copies plain classes whose source contains no private-name text', () => {
    class PublicValue {
      pattern = /tag/;
      options = { retries: 1 };
    }

    const source = new PublicValue();
    const cloned = fallbackClone(source);

    expect(cloned).not.toBe(source);
    expect(cloned).toBeInstanceOf(PublicValue);
    cloned.options.retries = 2;
    expect(source.options.retries).toBe(1);
  });

  it('detects private members declared after a control-statement regular expression containing a quote', () => {
    class Secret {
      enabled = true;

      check() {
        if (this.enabled) /'/.test('x');
      }

      #secret = 1;

      get secret() {
        return this.#secret;
      }
    }

    const source = new Secret();
    const cloned = fallbackClone(source);

    expect(cloned).toBe(source);
    expect(cloned.secret).toBe(1);
  });

  it('detects private members declared after a regular expression literal containing a quote', () => {
    class Secret {
      pattern = /'/;
      #secret = 1;

      get secret() {
        return this.#secret;
      }
    }

    const source = new Secret();
    const cloned = fallbackClone(source);

    expect(cloned).toBe(source);
    expect(cloned.secret).toBe(1);
  });

  it('returns typed array subclasses that declare private members by reference', () => {
    class SecretBytes extends Uint8Array {
      #secret = 1;

      get secret() {
        return this.#secret;
      }
    }

    const source = new SecretBytes([1, 2]);
    const cloned = fallbackClone({ bytes: source });

    expect(cloned.bytes).toBe(source);
    expect(cloned.bytes.secret).toBe(1);
  });

  it('returns instances whose class constructor is shadowed on the prototype by reference', () => {
    class Secret {
      #value = 1;

      get value() {
        return this.#value;
      }

      ['constructor']() {}
    }

    class OpaqueSecret {
      #value = 1;

      ['constructor']() {}
    }

    const source = new Secret();
    const opaque = new OpaqueSecret();
    const cloned = fallbackClone({ source, opaque });

    expect(cloned.source).toBe(source);
    expect(cloned.source.value).toBe(1);
    expect(cloned.opaque).toBe(opaque);
  });

  it('returns private-stamped objects whose own accessors or function properties read private fields by reference', () => {
    class Base {
      constructor(value: object) {
        // oxlint-disable-next-line eslint/no-constructor-return -- The fixture stamps private fields onto an arbitrary object.
        return value;
      }
    }

    class GetterSecret extends Base {
      #value = 1;

      constructor(value: object) {
        super(value);
        Object.defineProperty(this, 'value', {
          get: () => this.#value,
        });
      }
    }

    class ReviewerSecret extends Base {
      #value = 1;

      constructor(value: object) {
        super(value);
        Object.defineProperty(this, 'value', {
          get(this: ReviewerSecret) {
            return this.#value;
          },
        });
      }
    }

    class SetterSecret extends Base {
      #value = 1;

      constructor(value: object) {
        super(value);
        Object.defineProperty(this, 'value', {
          set(this: SetterSecret, next: number) {
            this.#value = next;
          },
        });
      }
    }

    class FunctionSecret extends Base {
      #value = 1;

      constructor(value: object) {
        super(value);
        (this as unknown as { read: () => number }).read = function (this: FunctionSecret) {
          return this.#value;
        };
      }
    }

    class ArrowSecret extends Base {
      #value = 1;

      constructor(value: object) {
        super(value);
        (this as unknown as { read: () => number }).read = () => this.#value;
      }
    }

    const getter = new GetterSecret({}) as unknown as { value: number };
    const reviewer = new ReviewerSecret({}) as unknown as { value: number };
    const setter = new SetterSecret({}) as unknown as { value: number };
    const fn = new FunctionSecret({}) as unknown as { read: () => number };
    const arrow = new ArrowSecret({}) as unknown as { read: () => number };

    expect(Object.getPrototypeOf(reviewer)).toBe(Object.prototype);

    const plain = { value: 1 };
    const cloned = fallbackClone({ getter, reviewer, setter, fn, arrow, plain });

    expect(cloned.getter).toBe(getter);
    expect(cloned.reviewer).toBe(reviewer);
    expect(cloned.reviewer.value).toBe(1);
    expect(fallbackClone(reviewer)).toBe(reviewer);
    expect(cloned.setter).toBe(setter);
    expect(cloned.fn).toBe(fn);
    expect(cloned.fn.read()).toBe(1);
    expect(cloned.arrow).toBe(arrow);
    expect(cloned.plain).not.toBe(plain);
    expect(cloned.plain).toEqual(plain);
  });

  it('returns private-stamped objects whose own getter reads private state through a helper by reference', () => {
    class Base {
      constructor(value: object) {
        // oxlint-disable-next-line eslint/no-constructor-return -- The fixture stamps private fields onto an arbitrary object.
        return value;
      }
    }

    class Secret extends Base {
      #v = 1;

      static read(value: Secret) {
        return value.#v;
      }

      constructor(value: object) {
        super(value);
        Object.defineProperty(this, 'value', {
          get(this: Secret) {
            return Secret.read(this);
          },
        });
      }
    }

    const source = new Secret({}) as unknown as { value: number };

    expect(Object.getPrototypeOf(source)).toBe(Object.prototype);

    const cloned = fallbackClone({ source });

    expect(fallbackClone(source)).toBe(source);
    expect(cloned.source).toBe(source);
    expect(cloned.source.value).toBe(1);
  });

  it('returns objects with own accessors or own functions referencing this or a private name by reference', () => {
    const method = {
      options: { retries: 1 },
      read() {
        return this.options.retries;
      },
    };
    const accessor = {
      options: { retries: 1 },
      get retries() {
        return 1;
      },
    };
    const privateName = { options: { retries: 1 }, read: () => '#v' };

    const cloned = fallbackClone({ method, accessor, privateName });

    expect(cloned.method).toBe(method);
    expect(cloned.method.read()).toBe(1);
    expect(cloned.accessor).toBe(accessor);
    expect(cloned.privateName).toBe(privateName);
  });

  it('deep-copies data-only objects and instances whose own functions avoid this and private names', () => {
    class Plain {
      nested = { count: 1 };
      format = (value: number) => `n${value}`;
    }
    const instance = new Plain();
    const source = { options: { retries: 1 }, instance, notify: () => undefined };

    const cloned = fallbackClone(source);

    expect(cloned).not.toBe(source);
    expect(cloned.notify).toBe(source.notify);
    expect(cloned.instance).not.toBe(instance);
    expect(cloned.instance).toBeInstanceOf(Plain);
    expect(cloned.instance.format(2)).toBe('n2');
    cloned.options.retries = 2;
    cloned.instance.nested.count = 2;
    expect(source.options.retries).toBe(1);
    expect(instance.nested.count).toBe(1);
  });

  it('copies typed arrays created in another realm', () => {
    const source = runInNewContext('new Uint8Array([1, 2])') as Uint8Array;
    const cloned = fallbackClone({ bytes: source });

    expect(cloned.bytes).not.toBe(source);
    expect(Object.getPrototypeOf(cloned.bytes)).toBe(Object.getPrototypeOf(source));
    expect(Array.from(cloned.bytes)).toEqual([1, 2]);
    expect(cloned.bytes.buffer).not.toBe(source.buffer);
    cloned.bytes[0] = 9;
    expect(source[0]).toBe(1);
  });

  it('copies typed array subclass own fields, symbol keys, and circular references', () => {
    const marker = Symbol('marker');

    class Bytes extends Uint8Array {
      meta = { id: 1 };
      self?: Bytes;
      [marker]?: { enabled: boolean };

      get id() {
        return this.meta.id;
      }
    }

    const source = new Bytes([1, 2]);
    source.meta.id = 7;
    source.self = source;
    source[marker] = { enabled: true };
    const cloned = fallbackClone({ bytes: source, again: source });

    expect(cloned.bytes).not.toBe(source);
    expect(cloned.bytes).toBeInstanceOf(Bytes);
    expect(cloned.bytes.id).toBe(7);
    expect(cloned.bytes.meta).not.toBe(source.meta);
    expect(cloned.bytes.self).toBe(cloned.bytes);
    expect(cloned.again).toBe(cloned.bytes);
    expect(cloned.bytes[marker]).toEqual({ enabled: true });
    expect(cloned.bytes[marker]).not.toBe(source[marker]);
    expect(Array.from(cloned.bytes)).toEqual([1, 2]);
    expect(Object.keys(cloned.bytes)).toEqual(Object.keys(source));
  });

  it('copies Buffer own properties', () => {
    const marker = Symbol('marker');
    const source = Object.assign(Buffer.from('ab'), { label: { name: 'payload' }, [marker]: 1 });
    const cloned = fallbackClone(source);

    expect(Buffer.isBuffer(cloned)).toBe(true);
    expect(cloned.toString()).toBe('ab');
    expect(cloned.label).toEqual({ name: 'payload' });
    expect(cloned.label).not.toBe(source.label);
    expect(cloned[marker]).toBe(1);
  });

  it('keeps DataView and ArrayBuffer subclasses and own properties without calling their constructors', () => {
    let constructed = 0;

    class TrackedBuffer extends ArrayBuffer {
      label = 'buffer';

      constructor(length: number) {
        super(length);
        constructed += 1;
      }
    }

    // TypeScript's generic DataView constructor signature cannot be extended directly (TS2508).
    const DataViewBase: new (buffer: ArrayBuffer) => DataView = DataView;

    class TrackedView extends DataViewBase {
      label = 'view';

      constructor(buffer: ArrayBuffer) {
        super(buffer);
        constructed += 1;
      }

      first() {
        return this.getUint8(0);
      }
    }

    const buffer = new TrackedBuffer(4);
    const view = new TrackedView(buffer);
    view.setUint8(0, 5);
    const bytes = new Uint8Array(buffer, 1, 2);
    bytes[0] = 6;
    constructed = 0;
    const cloned = fallbackClone({ buffer, view, bytes });

    expect(constructed).toBe(0);
    expect(cloned.buffer).toBeInstanceOf(TrackedBuffer);
    expect(cloned.buffer).not.toBe(buffer);
    expect(cloned.buffer.label).toBe('buffer');
    expect(Array.from(new Uint8Array(cloned.buffer))).toEqual([5, 6, 0, 0]);
    expect(cloned.view).toBeInstanceOf(TrackedView);
    expect(cloned.view.label).toBe('view');
    expect(cloned.view.first()).toBe(5);
    expect(cloned.view.buffer).not.toBe(buffer);
    expect(Array.from(cloned.bytes)).toEqual([6, 0]);
    cloned.view.setUint8(0, 9);
    expect(view.getUint8(0)).toBe(5);
  });

  it('copies DataView values created in another realm', () => {
    const source = runInNewContext(
      'const view = new DataView(new ArrayBuffer(2)); view.setUint8(1, 3); view',
    ) as DataView;
    const cloned = fallbackClone({ view: source });

    expect(cloned.view).not.toBe(source);
    expect(Object.getPrototypeOf(cloned.view)).toBe(Object.getPrototypeOf(source));
    expect(cloned.view.getUint8(1)).toBe(3);
    cloned.view.setUint8(1, 9);
    expect(source.getUint8(1)).toBe(3);
  });
});

describe('cloneWithFallback', () => {
  it('clones a million-element array with equal contents detached from the source', () => {
    const source = Array.from({ length: 1_000_000 }, (_, index) => index);

    const cloned = cloneWithFallback(source);

    expect(cloned).toHaveLength(source.length);
    expect(source.every((value, index) => value === cloned[index])).toBe(true);
    expect(cloned).not.toBe(source);
    cloned[0] = -1;
    expect(source[0]).toBe(0);
  });

  it('preserves array own properties and holes', () => {
    const marker = Symbol('marker');
    const items: unknown[] = new Array(3);
    items[0] = 1;
    items[2] = { nested: true };
    const source = Object.assign(items, { meta: { id: 1 }, [marker]: 'tag' });
    Object.defineProperty(source, 'hidden', { value: { secret: true }, enumerable: false });

    const cloned = cloneWithFallback(source);

    expect(Reflect.ownKeys(cloned)).toEqual(Reflect.ownKeys(source));
    expect(1 in cloned).toBe(false);
    expect(cloned).toHaveLength(3);
    expect(cloned.meta).toEqual({ id: 1 });
    expect(cloned.meta).not.toBe(source.meta);
    expect(cloned[marker]).toBe('tag');
    expect(Object.getOwnPropertyDescriptor(cloned, 'hidden')).toMatchObject({
      value: { secret: true },
      enumerable: false,
    });
    expect(cloned[2]).not.toBe(source[2]);
  });

  it('preserves the issue #4014 event prototype regardless of function siblings', () => {
    class Ev {
      id = 1;
      get label() {
        return `x${this.id}`;
      }
    }
    const source = new Ev();
    const fn = () => {};

    const direct = cloneWithFallback(source);
    const container = cloneWithFallback({ ev: source, fn });
    const nested = container.ev;

    expect(container.fn).toBe(fn);
    for (const cloned of [direct, nested]) {
      expect(cloned).not.toBe(source);
      expect(cloned).toBeInstanceOf(Ev);
      expect(cloned.label).toBe('x1');
    }
  });

  it.each(['native', 'throwing', 'missing'] as const)(
    'preserves nested prototypes and own keys with %s structuredClone',
    (mode) => {
      class Value {
        id = 1;
        get label() {
          return `x${this.id}`;
        }
        describe() {
          return this.label;
        }
      }
      const marker = Symbol('marker');
      const value = new Value();
      const source = {
        value,
        array: [value],
        map: new Map([[value, value]]),
        set: new Set([value]),
        [marker]: { value },
      };
      Object.defineProperty(source, 'hidden', { value: { value }, enumerable: false });
      if (mode === 'throwing') {
        vi.stubGlobal('structuredClone', () => {
          throw new DOMException('', 'DataCloneError');
        });
      } else if (mode === 'missing') {
        vi.stubGlobal('structuredClone', undefined);
      }

      try {
        const cloned = cloneWithFallback(source);

        expect(Reflect.ownKeys(cloned)).toEqual(Reflect.ownKeys(source));
        expect(Object.getOwnPropertyDescriptor(cloned, 'hidden')?.enumerable).toBe(false);
        expect(cloned[marker]).not.toBe(source[marker]);
        expect(cloned[marker].value).toBe(cloned.value);
        expect(cloned.array[0]).toBe(cloned.value);
        expect(cloned.map.get(cloned.value)).toBe(cloned.value);
        expect(cloned.set.has(cloned.value)).toBe(true);
        expect(cloned.value).not.toBe(value);
        expect(Object.getPrototypeOf(cloned.value)).toBe(Value.prototype);
        expect(cloned.value.describe()).toBe('x1');
        cloned.value.id = 2;
        expect(value.id).toBe(1);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('keeps plain data detached with native structuredClone available', () => {
    const matcher = /clone/gi;
    matcher.lastIndex = 2;
    const buffer = new Uint8Array([1, 2, 3]).buffer;
    const source = {
      plain: { ok: true },
      nullPrototype: Object.create(null),
      date: new Date('2026-01-02T03:04:05Z'),
      matcher,
      buffer,
      bytes: new Uint8Array([3, 2, 1]),
      view: new DataView(buffer),
    };

    const cloned = cloneWithFallback(source);

    expect(Object.getPrototypeOf(cloned.plain)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(cloned.nullPrototype)).toBeNull();
    expect(cloned.date).toEqual(source.date);
    expect(cloned.matcher.lastIndex).toBe(2);
    expect(cloned.buffer).toEqual(buffer);
    expect(cloned.bytes).toEqual(source.bytes);
    expect(cloned.view.getUint8(1)).toBe(2);
    for (const key of ['plain', 'nullPrototype', 'date', 'matcher', 'buffer', 'bytes', 'view'] as const) {
      expect(cloned[key]).not.toBe(source[key]);
    }
    for (const primitive of [undefined, null, true, 1, 2n, 'value', Symbol('value')]) {
      expect(cloneWithFallback(primitive)).toBe(primitive);
    }
  });

  it('uses the fallback clone for circular, symbol-keyed, and complex nested values', () => {
    // Given
    const marker = Symbol('marker');
    type CircularFixture = {
      readonly nested: {
        readonly createdAt: Date;
        readonly keyed: Map<string, Set<Uint8Array>>;
        readonly matcher: RegExp;
      };
      self?: CircularFixture;
      readonly [marker]: { readonly enabled: boolean };
    };
    const source: CircularFixture = {
      nested: {
        createdAt: new Date('2026-01-02T03:04:05.000Z'),
        keyed: new Map([['payload', new Set([new Uint8Array([3, 1, 4])])]]),
        matcher: /fallback/gi,
      },
      [marker]: { enabled: true },
    };
    source.nested.matcher.lastIndex = 2;
    source.self = source;
    const structuredCloneSpy = vi.spyOn(globalThis, 'structuredClone').mockImplementation(() => {
      throw new DOMException('', 'DataCloneError');
    });

    try {
      // When
      const cloned = cloneWithFallback(source);

      // Then
      expect(cloned).not.toBe(source);
      expect(cloned.self).toBe(cloned);
      expect(cloned[marker]).toEqual({ enabled: true });
      expect(cloned[marker]).not.toBe(source[marker]);
      expect(cloned.nested).not.toBe(source.nested);
      expect(cloned.nested.createdAt).toEqual(new Date('2026-01-02T03:04:05.000Z'));
      expect(cloned.nested.createdAt).not.toBe(source.nested.createdAt);
      expect(cloned.nested.matcher).toEqual(/fallback/gi);
      expect(cloned.nested.matcher.lastIndex).toBe(2);
      expect(cloned.nested.matcher).not.toBe(source.nested.matcher);
      expect(cloned.nested.keyed).not.toBe(source.nested.keyed);

      const clonedSet = cloned.nested.keyed.get('payload');
      const sourceSet = source.nested.keyed.get('payload');
      const clonedBytes = clonedSet?.values().next().value;
      const sourceBytes = sourceSet?.values().next().value;

      expect(clonedSet).toEqual(new Set([new Uint8Array([3, 1, 4])]));
      expect(clonedSet).not.toBe(sourceSet);
      expect(clonedBytes).toEqual(new Uint8Array([3, 1, 4]));
      expect(clonedBytes).not.toBe(sourceBytes);
    } finally {
      structuredCloneSpy.mockRestore();
    }
  });
});

describe('cloneMutableValue', () => {
  it('reuses the hardened fallback clone path for richer metadata payloads', () => {
    const marker = Symbol('marker');
    const source = {
      nested: { ok: true },
      self: undefined as unknown,
      [marker]: new Map([[{ key: 'entry' }, new Set([{ deep: true }])]]),
    };

    source.self = source;

    const cloned = cloneMutableValue(source);

    expect(cloned).not.toBe(source);
    expect(cloned.self).toBe(cloned);
    expect(cloned.nested).toEqual({ ok: true });
    expect(cloned.nested).not.toBe(source.nested);
    expect(cloned[marker]).toBeInstanceOf(Map);

    const [clonedKey, clonedValue] = Array.from(cloned[marker].entries())[0] ?? [];
    const [originalKey] = Array.from(source[marker].keys());
    const [firstSetValue] = Array.from((clonedValue as Set<{ deep: boolean }>).values());

    expect(clonedKey).toEqual({ key: 'entry' });
    expect(clonedKey).not.toBe(originalKey);
    expect(clonedValue).toBeInstanceOf(Set);
    expect(firstSetValue).toEqual({ deep: true });
  });
});
