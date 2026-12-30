import { describe, expect, it, vi } from 'vitest';

import { DiscordConfigurationError, DiscordTransportError } from './errors.js';
import type { DiscordFetchLike } from './types.js';
import { createDiscordWebhookTransport } from './webhook.js';

describe('Discord webhook retries', () => {
  it.each(['circular', 'BigInt', 'throwing toJSON'] as const)(
    'rejects a %s payload immediately without posting, backing off, or exposing request details',
    async (payloadKind) => {
      vi.useFakeTimers();

      try {
        const webhookUrl = 'https://discord.com/api/webhooks/123/private-token';
        const content = 'private-payload';
        const originalError = new Error(`toJSON failed: ${webhookUrl} ${content}`);
        const circular: Record<string, unknown> = {};
        circular.self = circular;
        const embeds = {
          circular,
          BigInt: { value: 1n },
          'throwing toJSON': {
            toJSON() {
              throw originalError;
            },
          },
        };
        const fetchLike = vi.fn<DiscordFetchLike>();
        const transport = createDiscordWebhookTransport({
          fetch: fetchLike,
          retry: { attempts: 3, baseDelayMs: 250 },
          webhookUrl,
        });

        const outcome = transport
          .send({ attachments: [], components: [], content, embeds: [embeds[payloadKind]] }, {})
          .then(
            () => undefined,
            (error: unknown) => error,
          );
        await vi.advanceTimersByTimeAsync(0);
        const backoffs = vi.getTimerCount();
        await vi.runAllTimersAsync();

        const error = await outcome;
        expect(error).toBeInstanceOf(DiscordTransportError);
        if (error instanceof DiscordTransportError) {
          expect(error.message).toMatch(/serializ\w*.*JSON/i);
          expect(error.message).not.toMatch(/attempt|private-token|private-payload|toJSON failed/i);
          expect(error).not.toHaveProperty('cause');
        }
        expect(backoffs).toBe(0);
        expect(fetchLike).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    { body: '', response: undefined, warnings: [] },
    { body: new Error('body unavailable'), response: undefined, warnings: [] },
    {
      body: 'provider acknowledged',
      response: 'provider acknowledged',
      warnings: ['Discord webhook returned a non-JSON success body.'],
    },
  ])('preserves the successful receipt when the body is $body', async ({ body, response, warnings }) => {
    const transport = createDiscordWebhookTransport({
      fetch: async () => ({
        ok: true,
        status: 200,
        async text() {
          if (body instanceof Error) {
            throw body;
          }

          return body;
        },
      }),
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });

    const receipt = await transport.send({ attachments: [], components: [], content: 'Success', embeds: [] }, {});

    expect(receipt).toMatchObject({ ok: true, response, statusCode: 200, warnings });
    expect(receipt.channelId).toBeUndefined();
    expect(receipt.guildId).toBeUndefined();
    expect(receipt.messageId).toBeUndefined();
    expect(receipt.threadId).toBeUndefined();
  });

  it('retries transient HTTP responses at exact exponential backoff boundaries', async () => {
    vi.useFakeTimers();

    try {
      const rawResponseBody = '{ "channel_id": "chan-1", "guild_id": "guild-1", "id": "msg-retried" }';
      const fetchLike = vi
        .fn<DiscordFetchLike>()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          async text() {
            return 'temporary provider response';
          },
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          async text() {
            return 'temporary provider response';
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          async text() {
            return rawResponseBody;
          },
        });
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        {
          attachments: [],
          components: [],
          content: 'Retry HTTP backoff boundaries',
          embeds: [],
          threadId: 'thread-ops',
        },
        {},
      );

      await vi.advanceTimersByTimeAsync(0);
      expect(fetchLike).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(249);
      expect(fetchLike).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(1);
      expect(fetchLike).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(499);
      expect(fetchLike).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toMatchObject({
        messageId: 'msg-retried',
        ok: true,
        response: rawResponseBody,
        statusCode: 200,
        threadId: 'thread-ops',
      });
      expect(fetchLike).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves the default three-attempt policy with a 250ms initial backoff', async () => {
    vi.useFakeTimers();

    try {
      const fetchLike = vi
        .fn<DiscordFetchLike>()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          async text() {
            return 'rate limited';
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ id: 'msg-default-backoff' });
          },
        });
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        { attachments: [], components: [], content: 'Default retry policy', embeds: [] },
        {},
      );
      await vi.advanceTimersByTimeAsync(249);

      expect(fetchLike).toHaveBeenCalledOnce();

      const expectation = expect(pending).resolves.toMatchObject({
        messageId: 'msg-default-backoff',
        ok: true,
        statusCode: 200,
      });
      await vi.advanceTimersByTimeAsync(1);

      await expectation;
      expect(fetchLike).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the configured attempt budget and initial backoff delay', async () => {
    vi.useFakeTimers();

    try {
      const fetchLike = vi.fn<DiscordFetchLike>().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        async text() {
          return 'temporary provider response';
        },
      });
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        retry: {
          attempts: 2,
          baseDelayMs: 75,
        },
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        { attachments: [], components: [], content: 'Configured retry policy', embeds: [] },
        {},
      );
      const expectation = expect(pending).rejects.toThrowError(
        new DiscordTransportError(
          'Discord webhook delivery failed with status 503 Service Unavailable after 2 attempt(s). Upstream response body was omitted from the caller-visible error.',
        ),
      );
      await vi.advanceTimersByTimeAsync(74);

      expect(fetchLike).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(1);

      await expectation;
      expect(fetchLike).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('accepts the minimum retry attempt and delay boundaries', async () => {
    const fetchLike = vi.fn<DiscordFetchLike>().mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      async text() {
        return 'temporary provider response';
      },
    });
    const transport = createDiscordWebhookTransport({
      fetch: fetchLike,
      retry: {
        attempts: 1,
        baseDelayMs: 0,
      },
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });

    await expect(
      transport.send({ attachments: [], components: [], content: 'Minimum retry boundaries', embeds: [] }, {}),
    ).rejects.toThrowError(
      new DiscordTransportError(
        'Discord webhook delivery failed with status 503 Service Unavailable after 1 attempt(s). Upstream response body was omitted from the caller-visible error.',
      ),
    );
    expect(fetchLike).toHaveBeenCalledOnce();
  });

  it('accepts the maximum retry attempt boundary', async () => {
    let requestCount = 0;
    const fetchLike = vi.fn<DiscordFetchLike>().mockImplementation(async () => {
      requestCount += 1;

      if (requestCount < 10) {
        return {
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          async text() {
            return 'temporary provider response';
          },
        };
      }

      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ id: 'max-attempt-boundary' });
        },
      };
    });
    const transport = createDiscordWebhookTransport({
      fetch: fetchLike,
      retry: {
        attempts: 10,
        baseDelayMs: 0,
      },
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });

    await expect(
      transport.send({ attachments: [], components: [], content: 'Maximum retry attempt boundary', embeds: [] }, {}),
    ).resolves.toMatchObject({
      messageId: 'max-attempt-boundary',
      ok: true,
      statusCode: 200,
    });
    expect(fetchLike).toHaveBeenCalledTimes(10);
  });

  it('accepts the maximum retry delay boundary', async () => {
    vi.useFakeTimers();

    try {
      const fetchLike = vi
        .fn<DiscordFetchLike>()
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          async text() {
            return 'temporary provider response';
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ id: 'max-delay-boundary' });
          },
        });
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        retry: {
          attempts: 2,
          baseDelayMs: 60_000,
        },
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        { attachments: [], components: [], content: 'Maximum retry delay boundary', embeds: [] },
        {},
      );
      await vi.advanceTimersByTimeAsync(59_999);

      expect(fetchLike).toHaveBeenCalledOnce();

      const expectation = expect(pending).resolves.toMatchObject({
        messageId: 'max-delay-boundary',
        ok: true,
        statusCode: 200,
      });
      await vi.advanceTimersByTimeAsync(1);

      await expectation;
      expect(fetchLike).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    {
      retry: { attempts: 0 },
      message: 'Discord webhook transport `retry.attempts` must be an integer between 1 and 10.',
    },
    {
      retry: { attempts: 11 },
      message: 'Discord webhook transport `retry.attempts` must be an integer between 1 and 10.',
    },
    {
      retry: { attempts: 1.5 },
      message: 'Discord webhook transport `retry.attempts` must be an integer between 1 and 10.',
    },
    {
      retry: { baseDelayMs: -1 },
      message: 'Discord webhook transport `retry.baseDelayMs` must be an integer between 0 and 60000.',
    },
    {
      retry: { baseDelayMs: 60_001 },
      message: 'Discord webhook transport `retry.baseDelayMs` must be an integer between 0 and 60000.',
    },
    {
      retry: { baseDelayMs: 0.5 },
      message: 'Discord webhook transport `retry.baseDelayMs` must be an integer between 0 and 60000.',
    },
  ])('rejects an out-of-bounds retry configuration', ({ retry, message }) => {
    expect(() =>
      createDiscordWebhookTransport({
        fetch: vi.fn<DiscordFetchLike>(),
        retry,
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      }),
    ).toThrowError(new DiscordConfigurationError(message));
  });

  it.each([408, 429, 502])('retries transient HTTP %s even when reading the body fails', async (status) => {
    vi.useFakeTimers();

    try {
      const fetchLike = vi
        .fn<DiscordFetchLike>()
        .mockResolvedValueOnce({
          ok: false,
          status,
          async text() {
            throw new Error('transient response body unavailable');
          },
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ id: `msg-${String(status)}`, thread_id: 'thread-ops' });
          },
        });
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        {
          attachments: [],
          components: [],
          content: `Retry HTTP ${String(status)}`,
          embeds: [],
          threadId: 'thread-ops',
        },
        {},
      );
      const expectation = expect(pending).resolves.toMatchObject({
        messageId: `msg-${String(status)}`,
        ok: true,
        statusCode: 200,
        threadId: 'thread-ops',
      });
      await vi.runAllTimersAsync();

      await expectation;
      expect(fetchLike).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([1, 2])('retries %i transport-level exceptions before succeeding', async (failureCount) => {
    vi.useFakeTimers();

    try {
      const fetchLike = vi.fn<DiscordFetchLike>();
      for (let attempt = 0; attempt < failureCount; attempt += 1) {
        fetchLike.mockRejectedValueOnce(new Error('provider response contained a secret'));
      }
      fetchLike.mockResolvedValueOnce({
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ channel_id: 'chan-1', guild_id: 'guild-1', id: 'msg-retried' });
        },
      });
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        { attachments: [], components: [], content: 'Retry transport failure', embeds: [], threadId: 'thread-ops' },
        {},
      );
      const expectation = expect(pending).resolves.toMatchObject({
        messageId: 'msg-retried',
        ok: true,
        statusCode: 200,
        threadId: 'thread-ops',
      });
      await vi.runAllTimersAsync();

      await expectation;
      expect(fetchLike).toHaveBeenCalledTimes(failureCount + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { status: 500, statusText: 'Internal Server Error' },
    { status: 503, statusText: 'Service Unavailable' },
  ])('surfaces a sanitized $status error after transient retries are exhausted', async ({ status, statusText }) => {
    vi.useFakeTimers();

    try {
      const fetchLike = vi.fn<DiscordFetchLike>().mockResolvedValue({
        ok: false,
        status,
        statusText,
        async text() {
          return '{"token":"secret","detail":"provider unavailable"}';
        },
      });
      const transport = createDiscordWebhookTransport({
        fetch: fetchLike,
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      });

      const pending = transport.send(
        { attachments: [], components: [], content: 'Retry exhausted status', embeds: [], threadId: 'thread-ops' },
        {},
      );
      const expectation = expect(pending).rejects.toThrowError(
        new DiscordTransportError(
          `Discord webhook delivery failed with status ${status} ${statusText} after 3 attempt(s). Upstream response body was omitted from the caller-visible error.`,
        ),
      );
      await vi.runAllTimersAsync();

      await expectation;
      expect(fetchLike).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry permanent HTTP failures when reading the body fails', async () => {
    const fetchLike = vi.fn<DiscordFetchLike>().mockResolvedValue({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      async text() {
        throw new Error('permanent response body unavailable');
      },
    });
    const transport = createDiscordWebhookTransport({
      fetch: fetchLike,
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });

    await expect(
      transport.send(
        { attachments: [], components: [], content: 'Permanent failure', embeds: [], threadId: 'thread-ops' },
        {},
      ),
    ).rejects.toThrowError(
      new DiscordTransportError(
        'Discord webhook delivery failed with status 400 Bad Request after 1 attempt(s). Upstream response body was omitted from the caller-visible error.',
      ),
    );
    expect(fetchLike).toHaveBeenCalledOnce();
  });
});
