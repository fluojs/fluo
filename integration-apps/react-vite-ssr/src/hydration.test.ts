// @vitest-environment happy-dom

import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HydratedCounter } from './page';

describe('react-vite-ssr hydration', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    'makes server HTML interactive without hydration errors (controlled failure: %s)',
    async (fail) => {
      // Given: HTML produced by the same component used by the client entry.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const container = document.createElement('div');
      container.innerHTML = renderToString(createElement(HydratedCounter));
      document.body.append(container);

      // When: the client hydrates and the user activates the counter.
      const failure = new Error('controlled counter assertion failure');
      let unmountCalls = () => 0;
      const exercise = async () => {
        const root = hydrateRoot(container, createElement(HydratedCounter));
        try {
          const unmount = vi.spyOn(root, 'unmount');
          unmountCalls = () => unmount.mock.calls.length;
          await new Promise<void>((resolve) => queueMicrotask(resolve));
          const button = document.querySelector('button');
          button?.click();
          await new Promise<void>((resolve) => queueMicrotask(resolve));

          // Then: React preserves the server HTML and attaches the interaction.
          expect(button?.textContent).toBe('Count: 1');
          expect(consoleError).not.toHaveBeenCalled();
          if (fail) throw failure;
        } finally {
          root.unmount();
        }
      };
      if (fail) {
        await expect(exercise()).rejects.toBe(failure);
      } else {
        await exercise();
      }
      expect(unmountCalls()).toBe(1);
      expect(container.isConnected).toBe(true);
      expect(container.childNodes).toHaveLength(0);
    },
  );

  it.each([false, true])(
    'reports a server and client render mismatch through React hydration diagnostics (controlled failure: %s)',
    async (fail) => {
      // Given: the client tree does not reproduce the server-rendered text.
      const recoverableErrors: unknown[] = [];
      const container = document.createElement('div');
      container.innerHTML = renderToString(createElement('p', null, 'Server catalog'));
      document.body.append(container);

      // When: React hydrates the mismatched client tree.
      const failure = new Error('controlled mismatch assertion failure');
      let unmountCalls = () => 0;
      const exercise = async () => {
        const root = hydrateRoot(container, createElement('p', null, 'Client catalog'), {
          onRecoverableError(error) {
            recoverableErrors.push(error);
          },
        });
        try {
          const unmount = vi.spyOn(root, 'unmount');
          unmountCalls = () => unmount.mock.calls.length;
          // Then: the application-owned hydration boundary receives the mismatch report.
          await vi.waitFor(() => expect(recoverableErrors.length).toBeGreaterThan(0));
          if (fail) throw failure;
        } finally {
          root.unmount();
        }
      };
      if (fail) {
        await expect(exercise()).rejects.toBe(failure);
      } else {
        await exercise();
      }
      expect(unmountCalls()).toBe(1);
      expect(container.isConnected).toBe(true);
      expect(container.childNodes).toHaveLength(0);
    },
  );
});
