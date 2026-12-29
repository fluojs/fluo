// Preserve occurrence order in the CLI message as well as the exception:
// JSON and stderr do not serialize Error.cause or AggregateError.errors.
export const message = (error) => (error instanceof Error ? error.message : String(error));

export async function runStage(stages, id, execute) {
  const stage = { id, status: 'running' };
  stages.push(stage);
  try {
    const result = await execute();
    stage.status = 'passed';
    return result;
  } catch (error) {
    stage.status = 'failed';
    stage.reason = message(error);
    if (id === 'host') throw new Error(`host integration: ${stage.reason}`, { cause: error });
    throw error;
  }
}

// A failed worker can retain complete, successful commands (e.g. volume
// cleanup). Neither a changed status nor a new digest clears that failure.
export function hasFailure(record) {
  return ['reason', 'unreadableProgress', 'failureId', 'recordedAt', 'step', 'evidence'].some(
    (key) => record[key] !== undefined && record[key] !== null,
  );
}

export function passed(record) {
  return record?.status === 'passed' && !hasFailure(record);
}

export function passedResult(result, owner) {
  return (
    passed(result) &&
    result.stage === (owner === 'host-checks' ? undefined : 'execution') &&
    Array.isArray(result.observations) &&
    result.observations.every(passed)
  );
}

export function passedCommand(command) {
  return command?.exitCode === 0 && command.signal === null && command.spawnError === null;
}

export function subsequent(primary, secondary) {
  if (primary === undefined) return secondary;
  return new AggregateError([primary, secondary], `${message(primary)}\nSecondary: ${message(secondary)}`, {
    cause: primary,
  });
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
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw errors.reduce(subsequent);
  return value;
}

export function termination(result) {
  if (result.error || result.signal || result.status !== 0) {
    return result.error?.message ?? result.signal ?? `exit ${result.status}`;
  }
}
