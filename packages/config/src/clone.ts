import { fallbackClone } from '@fluojs/core/internal';

function containsBuffer(value: unknown, seen: WeakSet<object>): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return false;
  }
  if (ArrayBuffer.isView(value)) {
    return globalThis.Buffer?.isBuffer(value) === true;
  }
  seen.add(value);

  if (value instanceof Map) {
    for (const [key, entry] of value) {
      if (containsBuffer(key, seen) || containsBuffer(entry, seen)) {
        return true;
      }
    }
    return false;
  }
  if (value instanceof Set) {
    for (const entry of value) {
      if (containsBuffer(entry, seen)) {
        return true;
      }
    }
    return false;
  }
  return Reflect.ownKeys(value).some((key) => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return property !== undefined && 'value' in property && containsBuffer(property.value, seen);
  });
}

function cloneBufferGraph(value: unknown, seen: WeakMap<object, object>): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const previous = seen.get(value);
  if (previous !== undefined) {
    return previous;
  }

  const prototype: object | null = Object.getPrototypeOf(value);
  if (value instanceof Map && prototype === Map.prototype) {
    const copy = new Map<unknown, unknown>();
    seen.set(value, copy);
    for (const [key, entry] of value) {
      copy.set(cloneBufferGraph(key, seen), cloneBufferGraph(entry, seen));
    }
    return copy;
  }
  if (value instanceof Set && prototype === Set.prototype) {
    const copy = new Set<unknown>();
    seen.set(value, copy);
    for (const entry of value) {
      copy.add(cloneBufferGraph(entry, seen));
    }
    return copy;
  }
  if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) {
    const copy = fallbackClone(value);
    seen.set(value, copy);
    return copy;
  }

  const copy: object = Array.isArray(value) ? [] : Object.create(prototype);
  seen.set(value, copy);
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (property === undefined) {
      continue;
    }
    if ('value' in property) {
      Object.defineProperty(copy, key, { ...property, value: cloneBufferGraph(property.value, seen) });
    } else {
      // Snapshot plain-data getters as values so a closure cannot expose caller-owned storage.
      const entry: unknown = property.get?.call(value);
      Object.defineProperty(copy, key, {
        configurable: property.configurable,
        enumerable: property.enumerable,
        value: cloneBufferGraph(entry, seen),
        writable: true,
      });
    }
  }
  return copy;
}

/**
 * Clone config dictionary.
 *
 * @param value The value.
 * @returns The clone config dictionary result.
 */
export function cloneConfigDictionary<T>(value: T): T {
  // structuredClone preserves bytes but erases the Node Buffer prototype.
  if (globalThis.Buffer && containsBuffer(value, new WeakSet())) {
    return cloneBufferGraph(value, new WeakMap()) as T;
  }

  try {
    return structuredClone(value);
  } catch {
    return fallbackClone(value);
  }
}
