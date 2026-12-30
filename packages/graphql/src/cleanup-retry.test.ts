import { createNodeTestApplication } from './test-support/application.js';
import { Inject, Scope } from '@fluojs/core';
import { defineModule } from '@fluojs/runtime';

import { describe, expect, it } from 'vitest';

import { Resolver, Subscription } from './decorators.js';
import { GraphqlModule } from './module.js';

import {
  createNetworkResources,
  getBoundPort,
  onceWebSocketClosed,
  readGraphqlWebSocketMessages,
} from './network.test-fixture.js';

const { connect: connectGraphqlWebSocket, defer } = createNetworkResources();

describe('GraphQL cleanup retry ownership', () => {
  it('creates a fresh websocket operation scope when completed cleanup fails for the same operation id', async () => {
    let createdScopes = 0;
    let destroyAttempts = 0;

    @Inject()
    @Scope('request')
    class RetriedOperationScope {
      readonly id = ++createdScopes;

      onDestroy(): void {
        destroyAttempts += 1;

        if (destroyAttempts === 1) {
          throw new Error('first operation cleanup fails');
        }
      }
    }

    @Inject(RetriedOperationScope)
    @Scope('request')
    @Resolver('RetriedOperationResolver')
    class RetriedOperationResolver {
      constructor(private readonly scope: RetriedOperationScope) {}

      @Subscription()
      async *scopeId(): AsyncGenerator<string, void, void> {
        yield String(this.scope.id);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        GraphqlModule.forRoot({
          resolvers: [RetriedOperationResolver],
          subscriptions: {
            websocket: {
              enabled: true,
            },
          },
        }),
      ],
      providers: [RetriedOperationScope, RetriedOperationResolver],
    });

    const app = await createNodeTestApplication(AppModule, { cors: false, port: 0 });

    let disposed = false;
    defer(async () => {
      if (!disposed) await app.close();
    });
    await app.listen();

    const port = await getBoundPort(app);

    const socket = await connectGraphqlWebSocket(port);
    const firstMessages = readGraphqlWebSocketMessages(socket, 2);
    socket.send(
      JSON.stringify({
        id: 'retryable-operation',
        payload: {
          query: 'subscription { scopeId }',
        },
        type: 'subscribe',
      }),
    );
    await expect(firstMessages).resolves.toEqual([
      {
        id: 'retryable-operation',
        payload: {
          data: {
            scopeId: '1',
          },
        },
        type: 'next',
      },
      {
        id: 'retryable-operation',
        type: 'complete',
      },
    ]);

    const secondMessages = readGraphqlWebSocketMessages(socket, 2);
    socket.send(
      JSON.stringify({
        id: 'retryable-operation',
        payload: {
          query: 'subscription { scopeId }',
        },
        type: 'subscribe',
      }),
    );
    await expect(secondMessages).resolves.toEqual([
      {
        id: 'retryable-operation',
        payload: {
          data: {
            scopeId: '2',
          },
        },
        type: 'next',
      },
      {
        id: 'retryable-operation',
        type: 'complete',
      },
    ]);

    const closed = onceWebSocketClosed(socket);
    socket.close();
    await closed;
    await expect(app.close()).resolves.toBeUndefined();
    disposed = true;
    expect(destroyAttempts).toBe(3);
  });
});
