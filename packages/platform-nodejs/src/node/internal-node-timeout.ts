const MAX_TIMER_DELAY_MS = 2_147_483_647n;

/** Schedule a validated adapter delay and return a cancellation function for the active segment. */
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
