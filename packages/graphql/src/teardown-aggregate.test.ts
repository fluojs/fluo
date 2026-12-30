import { createNodeTestApplication } from './test-support/application.js';
import { Inject, Scope } from '@fluojs/core';
import { defineModule } from '@fluojs/runtime';

import { describe, expect, it } from 'vitest';

import { Query, Resolver, Subscription } from './decorators.js';
import { GraphqlModule } from './module.js';

import {
  createNetworkResources,
  getBoundPort,
  onceWebSocketClosed,
  readGraphqlWebSocketMessages,
} from './network.test-fixture.js';

const { connect: connectGraphqlWebSocket, defer } = createNetworkResources();

async function postGraphql(port: number, query: string): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/graphql`, {
    body: JSON.stringify({ query }),
    headers: {
      'content-type': 'application/json',
    },
    method: 'POST',
  });

  return await response.json();
}

describe('GraphQL teardown error aggregation', () => {
  it('reports HTTP and websocket cleanup failures together and retries their owners', async () => {
    let cleanupShouldFail = true;
    const httpFailure = new Error('HTTP operation cleanup failed');
    const websocketFailure = new Error('websocket operation cleanup failed');

    @Inject()
    @Scope('request')
    class HttpCleanupFailure {
      onDestroy(): void {
        if (cleanupShouldFail) {
          throw httpFailure;
        }
      }
    }

    @Inject()
    @Scope('request')
    class WebSocketCleanupFailure {
      onDestroy(): void {
        if (cleanupShouldFail) {
          throw websocketFailure;
        }
      }
    }

    @Inject(HttpCleanupFailure)
    @Scope('request')
    @Resolver('HttpCleanupFailureResolver')
    class HttpCleanupFailureResolver {
      constructor(private readonly cleanupFailure: HttpCleanupFailure) {}

      @Query()
      httpCleanup(): string {
        return this.cleanupFailure.constructor.name;
      }
    }

    @Inject(WebSocketCleanupFailure)
    @Scope('request')
    @Resolver('WebSocketCleanupFailureResolver')
    class WebSocketCleanupFailureResolver {
      constructor(private readonly cleanupFailure: WebSocketCleanupFailure) {}

      @Subscription()
      async *websocketCleanup(): AsyncGenerator<string, void, void> {
        yield this.cleanupFailure.constructor.name;
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        GraphqlModule.forRoot({
          resolvers: [HttpCleanupFailureResolver, WebSocketCleanupFailureResolver],
          subscriptions: {
            websocket: {
              enabled: true,
            },
          },
        }),
      ],
      providers: [
        HttpCleanupFailure,
        WebSocketCleanupFailure,
        HttpCleanupFailureResolver,
        WebSocketCleanupFailureResolver,
      ],
    });

    const app = await createNodeTestApplication(AppModule, { cors: false, port: 0 });

    let disposed = false;
    defer(async () => {
      cleanupShouldFail = false;
      if (!disposed) await app.close();
    });
    await app.listen();

    const port = await getBoundPort(app);
    await expect(postGraphql(port, '{ httpCleanup }')).resolves.toEqual({
      data: {
        httpCleanup: 'HttpCleanupFailure',
      },
    });

    const socket = await connectGraphqlWebSocket(port);
    const subscriptionMessages = readGraphqlWebSocketMessages(socket, 2);
    socket.send(
      JSON.stringify({
        id: 'teardown-errors',
        payload: {
          query: 'subscription { websocketCleanup }',
        },
        type: 'subscribe',
      }),
    );
    await expect(subscriptionMessages).resolves.toEqual([
      {
        id: 'teardown-errors',
        payload: {
          data: {
            websocketCleanup: 'WebSocketCleanupFailure',
          },
        },
        type: 'next',
      },
      {
        id: 'teardown-errors',
        type: 'complete',
      },
    ]);

    const socketClosed = onceWebSocketClosed(socket);
    await Promise.all([
      expect(app.close()).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof AggregateError &&
          error.errors.length === 2 &&
          error.errors.includes(httpFailure) &&
          error.errors.includes(websocketFailure),
      ),
      socketClosed,
    ]);

    cleanupShouldFail = false;
    await expect(app.close()).resolves.toBeUndefined();
    disposed = true;
  });
});
