const MAX_TIMER_DELAY_MS = 2_147_483_647n;

/**
 * Split long adapter delays into segments that fit Node's timer limit.
 *
 * @param callback Function to run once asynchronously after the full delay unless cancelled.
 * @param delayMs Validated non-negative integer delay in milliseconds, including zero.
 * @returns A function that cancels the pending delay by clearing the active segment's timer.
 */
export function scheduleNodeTimeout(callback: () => void, delayMs: number): () => void {
  // Accepted integers can be so large that subtracting a segment as a number makes no progress.
  let remaining = BigInt(delayMs);
  let timer: ReturnType<typeof setTimeout>;

  function schedule(): void {
    if (remaining <= MAX_TIMER_DELAY_MS) {
      timer = setTimeout(callback, Number(remaining));
      return;
    }

    remaining -= MAX_TIMER_DELAY_MS;
    timer = setTimeout(schedule, Number(MAX_TIMER_DELAY_MS));
  }

  schedule();
  return () => clearTimeout(timer);
}
