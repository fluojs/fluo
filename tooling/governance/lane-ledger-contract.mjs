export function assert(condition, path, message) {
  if (!condition) {
    throw new Error(`${path}: ${message}`);
  }
}

export function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}
