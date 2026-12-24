import { watch } from 'node:fs';

// Notifications are hints. The persisted state is authoritative even if a
// rename is coalesced, or its notification arrives before the final write.
export async function observeState(directory, { filename, timeoutMs, inspect, onTimeout, onWaiting }) {
  let watcher;
  let deadline;
  let reconcile;
  try {
    return await new Promise((resolve, reject) => {
      function check(expired = false) {
        try {
          const result = inspect();
          if (result !== undefined) {
            resolve(result);
          } else if (expired) {
            resolve(onTimeout());
          } else {
            return false;
          }
        } catch (error) {
          reject(error);
        }
        return true;
      }

      watcher = watch(directory, (_, name) => {
        if (!filename || !name || name === filename) {
          check();
        }
      });
      watcher.once('error', reject);
      deadline = setTimeout(() => check(true), timeoutMs);
      if (!check()) {
        reconcile = setInterval(check, 250);
        onWaiting?.();
      }
    });
  } finally {
    clearInterval(reconcile);
    clearTimeout(deadline);
    watcher?.close();
  }
}
