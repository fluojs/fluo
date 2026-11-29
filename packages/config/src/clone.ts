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
  return Object.values(Object.getOwnPropertyDescriptors(value)).some(
    (property) => property.enumerable && 'value' in property && containsBuffer(property.value, seen),
  );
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
    return fallbackClone(value);
  }

  try {
    return structuredClone(value);
  } catch {
    return fallbackClone(value);
  }
}
