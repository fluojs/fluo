// Preserve occurrence order in the CLI message as well as the exception:
// JSON and stderr do not serialize Error.cause or AggregateError.errors.
export const message = error => error instanceof Error ? error.message : String(error);

export function subsequent(primary, secondary) {
  if (primary === undefined) return secondary;
  return new AggregateError([primary, secondary], `${message(primary)}\nSecondary: ${message(secondary)}`, { cause: primary });
}

export function withCleanup(operation, ...cleanups) {
  const errors = [];
  let value;
  try {
    value = operation();
  } catch (error) {
    errors.push(error);
  }
  for (const cleanup of cleanups) {
    try { cleanup(); }
    catch (error) { errors.push(error); }
  }
  if (errors.length) throw errors.reduce(subsequent);
  return value;
}

export function termination(result) {
  if (result.error || result.signal || result.status !== 0) {
    return result.error?.message ?? result.signal ?? `exit ${result.status}`;
  }
}
