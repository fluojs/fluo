export const evidence: { boundary: string; observed: unknown }[] = [];

export function observe(boundary: string, observed: unknown): void {
  evidence.push({ boundary, observed });
}

type RecoverAfterTimeout = () => Promise<void>;
export type Defer = (name: string, close: () => unknown, recoverAfterTimeout?: RecoverAfterTimeout) => void;

export async function within<T>(
  work: PromiseLike<T>,
  label: string,
  timeout = 8_000,
  recoverAfterTimeout?: RecoverAfterTimeout,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timeoutError: Error | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timeoutError = new Error(`Missing native completion: ${label}`);
          reject(timeoutError);
        }, timeout);
      }),
    ]);
  } catch (error) {
    if (timeoutError && error === timeoutError && recoverAfterTimeout) {
      try {
        await recoverAfterTimeout();
      } catch (recoveryError) {
        throw new AggregateError([timeoutError, recoveryError], `Native timeout recovery failed: ${label}`);
      }
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function resources(work: (defer: Defer) => Promise<void>): Promise<void> {
  const acquired: { name: string; close: () => unknown; recoverAfterTimeout?: RecoverAfterTimeout }[] = [];
  const errors: unknown[] = [];
  try {
    await work((name, close, recoverAfterTimeout) => acquired.push({ name, close, recoverAfterTimeout }));
  } catch (error) {
    errors.push(error);
  } finally {
    for (const resource of acquired.reverse()) {
      try {
        await within(Promise.resolve().then(resource.close), `cleanup ${resource.name}`, undefined,
          resource.recoverAfterTimeout);
        observe('owner cleanup', { resource: resource.name, status: 'closed' });
      } catch (error) {
        observe('owner cleanup', { resource: resource.name, status: 'failed', error: String(error) });
        errors.push(error);
      }
    }
  }
  if (errors.length) {
    throw new AggregateError(errors, 'Native scenario or acquired resource cleanup failed');
  }
}
