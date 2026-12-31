import { type Dispatch, useEffect } from 'react';
import type { StudioConnectionState, StudioLiveEvent } from '../../../contracts.js';
import { validateStudioLiveEvent } from '../../../contracts.js';
import type { StudioAction } from '../../../entities/studio/actions.js';
import { resolveStudioSidecarConfig } from '../../../shared/lib/studio-config.js';

interface StudioStateResponse {
  events?: unknown[];
  sequence?: number;
}

const LIVE_EVENT_TYPES: StudioLiveEvent['type'][] = [
  'snapshot',
  'request',
  'timing',
  'diagnostic',
  'heartbeat',
  'restart',
  'disconnect',
];

function isStudioStateResponse(value: unknown): value is StudioStateResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (!('events' in value) || Array.isArray(value.events)) &&
    (!('sequence' in value) || typeof value.sequence === 'number')
  );
}

function eventPayloadFromMessage(event: MessageEvent): unknown {
  if (typeof event.data !== 'string') {
    return event.data;
  }

  return JSON.parse(event.data) as unknown;
}

function dispatchConnection(dispatch: Dispatch<StudioAction>, connection: StudioConnectionState): void {
  dispatch({ connection, type: 'connection' });
}

function dispatchLiveEvent(dispatch: Dispatch<StudioAction>, value: unknown): void {
  dispatch({ event: validateStudioLiveEvent(value), type: 'live-event' });
}

function withReplayCursor(eventsUrl: string, sequence: number | undefined): string {
  if (sequence === undefined || !Number.isFinite(sequence) || sequence <= 0) {
    return eventsUrl;
  }

  const base = window.location.origin || 'http://localhost';
  const url = new URL(eventsUrl, base);
  url.searchParams.set('after', String(sequence));
  return eventsUrl.startsWith('http://') || eventsUrl.startsWith('https://')
    ? url.toString()
    : `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Provides use Studio Live Connection behavior for the Studio devtool.
 *
 * @param dispatch dispatch value used by use Studio Live Connection.
 */
export function useStudioLiveConnection(dispatch: Dispatch<StudioAction>): void {
  useEffect(() => {
    const config = resolveStudioSidecarConfig();
    if (!config) {
      return;
    }

    if (typeof EventSource === 'undefined') {
      dispatchConnection(dispatch, {
        message: 'This browser does not expose EventSource; static/report mode remains available.',
        status: 'error',
      });
      return;
    }

    let closed = false;
    let lastEventAt = Date.now();
    let staleTimer: number | undefined;

    dispatchConnection(dispatch, {
      message: 'Connecting to the local Studio sidecar…',
      status: 'connecting',
    });

    const handleMessage = (event: MessageEvent) => {
      if (closed) {
        return;
      }

      try {
        lastEventAt = Date.now();
        dispatchLiveEvent(dispatch, eventPayloadFromMessage(event));
      } catch (error) {
        dispatchConnection(dispatch, {
          message: error instanceof Error ? error.message : 'Failed to parse Studio live event.',
          status: 'error',
        });
      }
    };

    let source: EventSource | undefined;
    const openSource = (eventsUrl: string) => {
      if (closed) {
        return;
      }

      try {
        source = new EventSource(eventsUrl);
      } catch (error: unknown) {
        dispatchConnection(dispatch, {
          message: error instanceof Error ? error.message : 'Failed to connect to the Studio event stream.',
          status: 'error',
        });
        return;
      }
      staleTimer = window.setInterval(() => {
        if (closed) {
          return;
        }

        if (Date.now() - lastEventAt > 20_000) {
          dispatchConnection(dispatch, {
            lastEventAt: new Date(lastEventAt).toISOString(),
            message: 'No Studio event has arrived for 20s; showing stale data until the sidecar reconnects.',
            status: 'stale',
          });
        }
      }, 5_000);
      source.onopen = () => {
        if (closed) {
          return;
        }

        lastEventAt = Date.now();
        dispatchConnection(dispatch, {
          lastEventAt: new Date().toISOString(),
          message: 'Connected to the local Studio sidecar.',
          status: 'connected',
        });
      };

      source.onerror = () => {
        if (!closed) {
          dispatchConnection(dispatch, {
            lastEventAt: new Date(lastEventAt).toISOString(),
            message: 'Studio event stream disconnected; waiting for reconnect.',
            status: 'reconnecting',
          });
        }
      };

      source.addEventListener('message', handleMessage);
      for (const eventType of LIVE_EVENT_TYPES) {
        source.addEventListener(eventType, handleMessage);
      }
    };

    const abortController = typeof AbortController === 'undefined' ? undefined : new AbortController();
    if (config.stateUrl && typeof fetch === 'function') {
      void fetch(config.stateUrl, abortController ? { signal: abortController.signal } : undefined)
        .then(async (response) => {
          if (closed) {
            return;
          }

          if (!response.ok) {
            throw new Error(`Studio state request failed with ${String(response.status)}.`);
          }

          const state: unknown = await response.json();
          if (closed) {
            return;
          }
          if (!isStudioStateResponse(state)) {
            throw new Error('Invalid Studio state response.');
          }

          for (const event of state.events ?? []) {
            if (closed) {
              return;
            }
            dispatchLiveEvent(dispatch, event);
          }
          openSource(withReplayCursor(config.eventsUrl, state.sequence));
        })
        .catch((error: unknown) => {
          if (!closed) {
            dispatchConnection(dispatch, {
              message: error instanceof Error ? error.message : String(error),
              status: 'reconnecting',
            });
            openSource(config.eventsUrl);
          }
        });
    } else {
      openSource(config.eventsUrl);
    }

    return () => {
      closed = true;
      if (config.stateUrl && typeof fetch === 'function') {
        abortController?.abort();
      }
      if (staleTimer !== undefined) {
        window.clearInterval(staleTimer);
      }
      if (source) {
        for (const eventType of LIVE_EVENT_TYPES) {
          source.removeEventListener(eventType, handleMessage);
        }
        source.removeEventListener('message', handleMessage);
        source.close();
      }
    };
  }, [dispatch]);
}
