const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * Split long adapter delays into segments that fit Node's timer limit.
 *
 * @param callback Function to run once asynchronously after the full delay unless cancelled.
 * @param delayMs Validated non-negative integer delay in milliseconds, including zero.
 * @returns A function that cancels the pending delay by clearing the active segment's timer.
 */
export function scheduleNodeTimeout(callback: () => void, delayMs: number): () => void {
  if (delayMs <= MAX_TIMER_DELAY_MS) {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  }

  const startedNs = process.hrtime.bigint();
  const durationMs = BigInt(delayMs);
  let timer = setTimeout(checkDeadline, MAX_TIMER_DELAY_MS);

  function checkDeadline(): void {
    // Count only whole elapsed milliseconds so a late segment never rounds the remaining wait down.
    const elapsedMs = (process.hrtime.bigint() - startedNs) / 1_000_000n;
    const remainingMs = durationMs - elapsedMs;
    if (remainingMs <= 0n) {
      callback();
      return;
    }

    timer = setTimeout(checkDeadline, Math.min(Number(remainingMs), MAX_TIMER_DELAY_MS));
  }

  return () => clearTimeout(timer);
}
