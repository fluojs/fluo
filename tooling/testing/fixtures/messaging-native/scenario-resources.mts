export const evidence: { boundary: string; observed: unknown }[] = [];

export function observe(boundary: string, observed: unknown): void {
  evidence.push({ boundary, observed });
}

export async function within<T>(work: PromiseLike<T>, label: string, timeout = 8_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Missing native completion: ${label}`)), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function resources(work: (defer: (name: string, close: () => unknown) => void) => Promise<void>): Promise<void> {
  const acquired: { name: string; close: () => unknown }[] = [];
  const errors: unknown[] = [];
  try {
    await work((name, close) => acquired.push({ name, close }));
  } catch (error) {
    errors.push(error);
  } finally {
    for (const resource of acquired.reverse()) {
      try {
        await within(Promise.resolve().then(resource.close), `cleanup ${resource.name}`);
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
