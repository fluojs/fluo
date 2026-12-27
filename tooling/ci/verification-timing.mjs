function timestamp(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

// Only sequential children recorded by one worker share this clock. Equality
// is possible at millisecond resolution. The host job is a separate producer.
export function orderedWithin(startedAt, finishedAt, commands) {
  let cursor = timestamp(startedAt);
  const limit = timestamp(finishedAt);
  if (!(cursor <= limit)) return false;
  for (const command of commands) {
    const start = timestamp(command?.startedAt);
    const end = timestamp(command?.finishedAt);
    if (!(cursor <= start && start <= end && end <= limit)) return false;
    cursor = end;
  }
  return true;
}

export function validTaskTimeline({ startedAt, completedAt, commands }) {
  return Array.isArray(commands) && orderedWithin(startedAt, completedAt, commands);
}
