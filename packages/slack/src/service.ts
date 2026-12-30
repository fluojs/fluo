import { Inject } from '@fluojs/core';
import { FrameworkService } from '@fluojs/core/internal';
import type { OnApplicationShutdown, OnModuleInit } from '@fluojs/core';

import { SlackLifecycleError, SlackMessageValidationError, SlackTransportError } from './errors.js';
import { createSlackPlatformStatusSnapshot } from './status.js';
import { SLACK_OPTIONS } from './tokens.js';
import type {
  NormalizedSlackMessage,
  NormalizedSlackModuleOptions,
  SlackMessage,
  SlackNotificationDispatchRequest,
  SlackSendBatchResult,
  SlackSendFailure,
  SlackSendManyOptions,
  SlackSendOptions,
  SlackSendResult,
  SlackTemplateRenderResult,
  SlackTransport,
} from './types.js';

function createAbortError(): Error {
  const error = new Error('Slack delivery was aborted.');
  error.name = 'AbortError';
  return error;
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function isAbortError(error: Error): boolean {
  return error.name === 'AbortError';
}

type SlackServiceLifecycleState = 'created' | 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed';

function createLifecycleError(message: string, cause: unknown): SlackLifecycleError {
  return new SlackLifecycleError(message, { cause });
}

function createCleanupFailureCause(originalError: unknown, cleanupError: unknown): unknown {
  return new AggregateError(
    [originalError, cleanupError],
    'Slack transport verification failed and the owned transport failed to close.',
  );
}

function createDeliveryLifecycleError(state: SlackServiceLifecycleState): SlackLifecycleError {
  return new SlackLifecycleError(`Slack delivery cannot start while the service lifecycle is ${state}.`);
}

function isShutdownLifecycleState(
  state: SlackServiceLifecycleState,
): state is Extract<SlackServiceLifecycleState, 'stopping' | 'stopped'> {
  return state === 'stopping' || state === 'stopped';
}

function normalizeOptionalString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function assertMessageContent(message: NormalizedSlackMessage): void {
  if (!message.text && message.blocks.length === 0 && message.attachments.length === 0) {
    throw new SlackMessageValidationError('Slack messages require `text`, `blocks`, or `attachments` content.');
  }
}

/**
 * Injectable Slack delivery service for standalone and notifications-backed usage.
 *
 * @remarks
 * The service stays transport-agnostic at the shared package boundary, consumes only
 * explicitly injected {@link SlackTransport} contracts, and translates
 * `@fluojs/notifications` envelopes into concrete Slack messages.
 */
@FrameworkService({ id: '@fluojs/slack/SlackService', version: 1 })
@Inject(SLACK_OPTIONS)
export class SlackService implements OnModuleInit, OnApplicationShutdown {
  private readonly inFlightDeliveries = new Set<Promise<unknown>>();
  private initializationPromise: Promise<void> | undefined;
  private lifecycleState: SlackServiceLifecycleState = 'created';
  private ownedTransportCleanupPromise: Promise<void> | undefined;
  private resolvedTransport: SlackTransport | undefined;
  private shutdownPromise: Promise<void> | undefined;
  private transportPromise: Promise<SlackTransport> | undefined;

  constructor(private readonly options: NormalizedSlackModuleOptions) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.lifecycleState === 'stopped') {
      return;
    }

    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }

    this.lifecycleState = 'stopping';

    this.shutdownPromise = this.closeOwnedTransport();

    return this.shutdownPromise;
  }

  private async closeOwnedTransport(): Promise<void> {
    try {
      const initializationPromise = this.initializationPromise;

      if (initializationPromise) {
        await initializationPromise.then(
          () => undefined,
          () => undefined,
        );
      }

      await this.drainInFlightDeliveries();
      await this.closeOwnedTransportResources();
      this.lifecycleState = 'stopped';
    } catch (error) {
      this.lifecycleState = 'failed';
      throw createLifecycleError('Slack transport failed to close cleanly.', error);
    }
  }

  private closeOwnedTransportResources(): Promise<void> {
    if (!this.ownedTransportCleanupPromise) {
      this.ownedTransportCleanupPromise = this.closeOwnedTransportResourcesOnce();
    }

    return this.ownedTransportCleanupPromise;
  }

  private async closeOwnedTransportResourcesOnce(): Promise<void> {
    try {
      const transport = await this.resolveTransportForCleanup();

      if (transport && this.options.transport.ownsResources && transport.close) {
        await transport.close();
      }
    } finally {
      this.clearResolvedTransport();
    }
  }

  private async resolveTransportForCleanup(): Promise<SlackTransport | undefined> {
    if (this.resolvedTransport) {
      return this.resolvedTransport;
    }

    if (!this.transportPromise) {
      return undefined;
    }

    return this.transportPromise.then(
      (transport) => transport,
      () => undefined,
    );
  }

  onModuleInit(): Promise<void> {
    if (this.lifecycleState === 'stopping' || this.lifecycleState === 'stopped') {
      return Promise.resolve();
    }

    if (!this.initializationPromise) {
      let resolveInitialization = (): void => undefined;
      let rejectInitialization = (_reason: unknown): void => undefined;

      this.lifecycleState = 'starting';
      this.initializationPromise = new Promise<void>((resolve, reject) => {
        resolveInitialization = resolve;
        rejectInitialization = reject;
      });
      void this.initializeTransport().then(resolveInitialization, rejectInitialization);
    }

    return this.initializationPromise;
  }

  private async initializeTransport(): Promise<void> {
    try {
      const transport = await this.ensureTransport();

      if (this.lifecycleState !== 'starting') {
        return;
      }

      if (this.options.verifyOnModuleInit && transport.verify) {
        await transport.verify();
      }

      if (this.lifecycleState !== 'starting') {
        return;
      }

      this.lifecycleState = 'ready';
    } catch (error) {
      await this.handleTransportInitializationFailure(error);
    }
  }

  /**
   * Creates a platform status snapshot for the active Slack transport wiring.
   *
   * @returns A structured snapshot describing lifecycle state, resource ownership, and notifications integration details.
   */
  createPlatformStatusSnapshot() {
    return createSlackPlatformStatusSnapshot({
      channelName: this.options.notifications.channel,
      defaultChannelConfigured: this.options.defaultChannel !== undefined,
      lifecycleState: this.lifecycleState,
      ownsTransportResources: this.options.transport.ownsResources,
      transportKind: this.options.transport.kind,
      verifiedOnModuleInit: this.options.verifyOnModuleInit,
    });
  }

  /**
   * Sends one Slack message directly through the configured transport.
   *
   * @param message Caller-supplied Slack message with text and/or block content.
   * @param options Optional abort signal propagated to the transport.
   * @returns A normalized delivery receipt describing the transport response.
   * @throws {SlackMessageValidationError} When the resolved message has no Slack-visible `text`, `blocks`, or `attachments`.
   * @throws {SlackLifecycleError} When delivery is requested before readiness, after initialization failure, or during shutdown.
   *
   * @example
   * ```ts
   * await slack.send({
   *   channel: '#ops',
   *   text: 'Deploy finished successfully.',
   * });
   * ```
   */
  async send(message: SlackMessage, options: SlackSendOptions = {}): Promise<SlackSendResult> {
    assertNotAborted(options.signal);
    this.assertCanDeliver();

    const transport = await this.ensureTransport();
    const normalized = this.normalizeMessage(message);
    assertMessageContent(normalized);
    assertNotAborted(options.signal);
    this.assertCanDeliver();
    const result = await this.trackInFlightDelivery(() => {
      assertNotAborted(options.signal);
      return transport.send(normalized, options);
    });

    return {
      channel: result.channel ?? normalized.channel,
      messageTs: result.messageTs,
      metadata: result.metadata,
      ok: result.ok ?? true,
      response: result.response,
      statusCode: result.statusCode,
      warnings: result.warnings ?? [],
    };
  }

  /**
   * Sends multiple Slack messages in input order with optional tolerant failure handling.
   *
   * @param messages Ordered message list to deliver through the configured transport.
   * @param options Optional tolerant batch controls such as `continueOnError`.
   * @returns A batch summary containing successes and any captured failures.
   * @throws {SlackTransportError} When a transport returns an unsuccessful receipt and `continueOnError` is disabled.
   * @throws {SlackMessageValidationError} When any message has no Slack-visible content, even with `continueOnError`.
   * @throws {SlackLifecycleError} When delivery is requested before readiness, after initialization failure, or during shutdown.
   *
   * @example
   * ```ts
   * const result = await slack.sendMany(messages, { continueOnError: true });
   * console.log(result.succeeded, result.failed);
   * ```
   */
  async sendMany(messages: readonly SlackMessage[], options: SlackSendManyOptions = {}): Promise<SlackSendBatchResult> {
    assertNotAborted(options.signal);
    this.assertCanDeliver();

    const results: SlackSendResult[] = [];
    const failures: SlackSendFailure[] = [];

    for (const message of messages) {
      try {
        const result = await this.send(message, options);
        assertNotAborted(options.signal);

        if (result.ok === false) {
          throw new SlackTransportError('Slack transport reported an unsuccessful delivery.');
        }

        results.push(result);
      } catch (error) {
        const failure = {
          error: error instanceof Error ? error : new Error('Slack delivery failed.'),
          message,
        };

        if (
          options.signal?.aborted ||
          isAbortError(failure.error) ||
          failure.error instanceof SlackMessageValidationError ||
          failure.error instanceof SlackLifecycleError ||
          !(options.continueOnError ?? false)
        ) {
          throw failure.error;
        }

        failures.push(failure);
      }
    }

    return {
      failed: failures.length,
      failures,
      results,
      succeeded: results.length,
    };
  }

  /**
   * Converts one notifications foundation request into a concrete Slack delivery.
   *
   * @param notification Shared notification envelope interpreted by the Slack package.
   * @param options Optional abort signal propagated to rendering and transport work.
   * @returns A normalized delivery receipt for the resulting Slack message.
   * @throws {SlackMessageValidationError} When the notification resolves multiple Slack recipients or no Slack-visible content.
   * @throws {SlackLifecycleError} When delivery is requested before readiness, after initialization failure, or during shutdown.
   *
   * @example
   * ```ts
   * await slack.sendNotification({
   *   channel: 'slack',
   *   payload: { text: 'Deploy finished successfully.' },
   *   recipients: ['#ops'],
   * });
   * ```
   */
  async sendNotification(
    notification: SlackNotificationDispatchRequest,
    options: SlackSendOptions = {},
  ): Promise<SlackSendResult> {
    assertNotAborted(options.signal);
    this.assertCanDeliver();

    const payload = notification.payload;
    const rendered = await this.renderNotification(notification, options.signal);

    assertNotAborted(options.signal);

    return this.send(
      {
        attachments: payload.attachments ?? rendered?.attachments,
        blocks: payload.blocks ?? rendered?.blocks,
        channel: this.resolveNotificationChannel(notification),
        iconEmoji: payload.iconEmoji,
        iconUrl: payload.iconUrl,
        metadata: {
          ...(payload.metadata ?? {}),
          ...(notification.metadata ?? {}),
          ...(notification.subject ? { subject: notification.subject } : {}),
          ...(notification.template ? { template: notification.template } : {}),
        },
        mrkdwn: payload.mrkdwn,
        replyBroadcast: payload.replyBroadcast,
        text:
          normalizeOptionalString(payload.text) ??
          normalizeOptionalString(rendered?.text) ??
          normalizeOptionalString(notification.subject),
        threadTs: payload.threadTs,
        unfurlLinks: payload.unfurlLinks,
        unfurlMedia: payload.unfurlMedia,
        username: payload.username,
      },
      options,
    );
  }

  private async ensureTransport(): Promise<SlackTransport> {
    this.assertCanCreateOrUseTransport();

    if (this.resolvedTransport) {
      return this.resolvedTransport;
    }

    if (!this.transportPromise) {
      this.transportPromise = this.options.transport.create().then((transport) => {
        this.resolvedTransport = transport;
        return transport;
      });
    }

    return this.transportPromise;
  }

  private clearResolvedTransport(): void {
    this.resolvedTransport = undefined;
    this.transportPromise = undefined;
  }

  private async handleTransportInitializationFailure(error: unknown): Promise<never> {
    const interruptedByShutdown = isShutdownLifecycleState(this.lifecycleState);

    if (!interruptedByShutdown) {
      this.lifecycleState = 'failed';
    }

    let cause: unknown = error;

    try {
      await this.closeOwnedTransportResources();
    } catch (cleanupError) {
      cause = createCleanupFailureCause(error, cleanupError);
    }

    if (!interruptedByShutdown && !isShutdownLifecycleState(this.lifecycleState)) {
      this.lifecycleState = 'failed';
    }

    throw createLifecycleError('Slack transport failed to initialize.', cause);
  }

  private async drainInFlightDeliveries(): Promise<void> {
    while (this.inFlightDeliveries.size > 0) {
      await Promise.allSettled(Array.from(this.inFlightDeliveries));
    }
  }

  private async trackInFlightDelivery<T>(start: () => Promise<T>): Promise<T> {
    const delivery = Promise.resolve().then(start);
    this.inFlightDeliveries.add(delivery);

    try {
      return await delivery;
    } finally {
      this.inFlightDeliveries.delete(delivery);
    }
  }

  private assertCanCreateOrUseTransport(): void {
    if (this.lifecycleState === 'stopping' || this.lifecycleState === 'stopped' || this.lifecycleState === 'failed') {
      throw createDeliveryLifecycleError(this.lifecycleState);
    }
  }

  private assertCanDeliver(): void {
    if (this.lifecycleState !== 'ready') {
      throw createDeliveryLifecycleError(this.lifecycleState);
    }
  }

  private normalizeMessage(message: SlackMessage): NormalizedSlackMessage {
    return {
      attachments: message.attachments ?? [],
      blocks: message.blocks ?? [],
      channel: normalizeOptionalString(message.channel) ?? this.options.defaultChannel,
      iconEmoji: normalizeOptionalString(message.iconEmoji),
      iconUrl: normalizeOptionalString(message.iconUrl),
      metadata: message.metadata,
      mrkdwn: message.mrkdwn,
      replyBroadcast: message.replyBroadcast,
      text: normalizeOptionalString(message.text),
      threadTs: normalizeOptionalString(message.threadTs),
      unfurlLinks: message.unfurlLinks,
      unfurlMedia: message.unfurlMedia,
      username: normalizeOptionalString(message.username),
    };
  }

  private resolveNotificationChannel(notification: SlackNotificationDispatchRequest): string | undefined {
    const recipients = notification.recipients?.map((entry) => entry.trim()).filter((entry) => entry.length > 0) ?? [];

    if (recipients.length > 1) {
      throw new SlackMessageValidationError(
        'Slack notifications accept exactly one target channel per dispatch. Use `sendMany(...)` for fan-out delivery.',
      );
    }

    return recipients[0] ?? this.options.defaultChannel;
  }

  private async renderNotification(
    notification: SlackNotificationDispatchRequest,
    signal: AbortSignal | undefined,
  ): Promise<SlackTemplateRenderResult | undefined> {
    if (!notification.template || !this.options.renderer) {
      return undefined;
    }

    assertNotAborted(signal);

    return this.options.renderer.render({
      locale: notification.locale,
      metadata: notification.metadata,
      payload: notification.payload,
      signal,
      subject: notification.subject,
      template: notification.template,
    });
  }
}
