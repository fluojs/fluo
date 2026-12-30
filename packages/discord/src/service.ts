import { Inject } from '@fluojs/core';
import { FrameworkService } from '@fluojs/core/internal';
import type { OnApplicationShutdown, OnModuleInit } from '@fluojs/core';

import { DiscordMessageValidationError, DiscordTransportError } from './errors.js';
import { createDiscordPlatformStatusSnapshot, type DiscordStatusAdapterInput } from './status.js';
import { DISCORD_OPTIONS } from './tokens.js';
import type {
  DiscordMessage,
  DiscordNotificationDispatchRequest,
  DiscordSendBatchResult,
  DiscordSendFailure,
  DiscordSendManyOptions,
  DiscordSendOptions,
  DiscordSendResult,
  DiscordTemplateRenderResult,
  DiscordTransport,
  NormalizedDiscordMessage,
  NormalizedDiscordModuleOptions,
} from './types.js';

function createAbortError(): Error {
  const error = new Error('Discord delivery was aborted.');
  error.name = 'AbortError';
  return error;
}

function createStoppedTransportError(): DiscordTransportError {
  return new DiscordTransportError('Discord transport is shutting down or already stopped.');
}

type DiscordServiceLifecycleFailurePhase = NonNullable<DiscordStatusAdapterInput['lifecycleFailurePhase']>;

function createLifecycleReadinessError(
  lifecycleState: DiscordServiceLifecycleState,
  lifecycleFailurePhase: DiscordServiceLifecycleFailurePhase | undefined,
): DiscordTransportError {
  if (lifecycleState === 'failed') {
    if (lifecycleFailurePhase === 'shutdown-cleanup') {
      return new DiscordTransportError('Discord transport failed during shutdown cleanup.');
    }

    return new DiscordTransportError('Discord transport failed to initialize.');
  }

  return new DiscordTransportError('Discord transport is not ready for delivery.');
}

function createCleanupFailureCause(originalError: unknown, cleanupError: unknown): AggregateError {
  return new AggregateError(
    [originalError, cleanupError],
    'Discord transport initialization failed and the owned transport failed to close.',
  );
}

function isShutdownLifecycleState(
  state: DiscordServiceLifecycleState,
): state is Extract<DiscordServiceLifecycleState, 'stopping' | 'stopped'> {
  return state === 'stopping' || state === 'stopped';
}

function normalizeOptionalString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function assertMessageContent(message: NormalizedDiscordMessage): void {
  if (
    !message.content &&
    message.embeds.length === 0 &&
    message.components.length === 0 &&
    message.attachments.length === 0 &&
    !message.poll
  ) {
    throw new DiscordMessageValidationError(
      'Discord messages require `content`, `embeds`, `components`, `attachments`, or `poll` content.',
    );
  }
}

type DiscordServiceLifecycleState = 'created' | 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed';

/**
 * Injectable Discord delivery service for standalone and notifications-backed usage.
 *
 * @remarks
 * The service stays transport-agnostic at the shared package boundary, consumes only
 * explicitly injected {@link DiscordTransport} contracts, and translates
 * `@fluojs/notifications` envelopes into concrete Discord messages.
 */
@FrameworkService({ id: '@fluojs/discord/DiscordService', version: 1 })
@Inject(DISCORD_OPTIONS)
export class DiscordService implements OnModuleInit, OnApplicationShutdown {
  private readonly acceptedDeliveryCompletions = new Set<Promise<void>>();
  private lifecycleFailurePhase: DiscordServiceLifecycleFailurePhase | undefined;
  private lifecycleState: DiscordServiceLifecycleState = 'created';
  private ownedTransportCleanupPromise: Promise<void> | undefined;
  private resolvedTransport: DiscordTransport | undefined;
  private shutdownPromise: Promise<void> | undefined;
  private transportPromise: Promise<DiscordTransport> | undefined;
  private transportVerificationPromise: Promise<void> | undefined;

  constructor(private readonly options: NormalizedDiscordModuleOptions) {}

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
      await this.drainAcceptedDeliveries();
      await this.closeOwnedTransportResources();

      this.lifecycleState = 'stopped';
      this.lifecycleFailurePhase = undefined;
    } catch (error) {
      this.lifecycleState = 'failed';
      this.lifecycleFailurePhase ??= 'shutdown-cleanup';
      throw new Error('Discord transport failed to close cleanly.', { cause: error });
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
      const verificationPromise = this.transportVerificationPromise;

      if (verificationPromise) {
        await verificationPromise.then(
          () => undefined,
          () => undefined,
        );
      }

      if (transport && this.options.transport.ownsResources && transport.close) {
        await transport.close();
      }
    } finally {
      this.clearResolvedTransport();
    }
  }

  private async resolveTransportForCleanup(): Promise<DiscordTransport | undefined> {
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

  async onModuleInit(): Promise<void> {
    if (isShutdownLifecycleState(this.lifecycleState)) {
      return;
    }

    this.lifecycleState = 'starting';
    this.lifecycleFailurePhase = undefined;

    try {
      const transport = await this.ensureTransport();

      if (this.lifecycleState !== 'starting') {
        return;
      }

      if (this.options.verifyOnModuleInit && transport.verify) {
        this.transportVerificationPromise = Promise.resolve(transport.verify());
        await this.transportVerificationPromise;
      }

      if (this.lifecycleState !== 'starting') {
        return;
      }

      this.lifecycleState = 'ready';
      this.lifecycleFailurePhase = undefined;
    } catch (error) {
      await this.handleTransportInitializationFailure(error);
    }
  }

  /**
   * Creates a platform status snapshot for the active Discord transport wiring.
   *
   * @returns A structured snapshot describing lifecycle state, resource ownership, and notifications integration details.
   */
  createPlatformStatusSnapshot() {
    return createDiscordPlatformStatusSnapshot({
      channelName: this.options.notifications.channel,
      defaultThreadConfigured: this.options.defaultThreadId !== undefined,
      lifecycleFailurePhase: this.lifecycleFailurePhase,
      lifecycleState: this.lifecycleState,
      ownsTransportResources: this.options.transport.ownsResources,
      transportKind: this.options.transport.kind,
      verifiedOnModuleInit: this.options.verifyOnModuleInit,
    });
  }

  /**
   * Sends one Discord message directly through the configured transport.
   *
   * @param message Caller-supplied Discord message with content, embeds, or component payloads.
   * @param options Optional abort signal propagated to the transport.
   * @returns A normalized delivery receipt describing the transport response.
   * @throws {DiscordMessageValidationError} When the resolved message does not include Discord-visible content.
   *
   * @example
   * ```ts
   * await discord.send({
   *   content: 'Deploy finished successfully.',
   * });
   * ```
   */
  async send(message: DiscordMessage, options: DiscordSendOptions = {}): Promise<DiscordSendResult> {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    this.assertReadyForSend();

    return this.trackAcceptedDelivery(() => this.sendAccepted(message, options, this.ensureTransport()));
  }

  private async sendAccepted(
    message: DiscordMessage,
    options: DiscordSendOptions,
    transportPromise: Promise<DiscordTransport>,
  ): Promise<DiscordSendResult> {
    const transport = await transportPromise;
    const normalized = this.normalizeMessage(message);
    assertMessageContent(normalized);
    const result = await transport.send(normalized, options);

    return {
      channelId: result.channelId,
      guildId: result.guildId,
      messageId: result.messageId,
      metadata: result.metadata,
      ok: result.ok ?? true,
      response: result.response,
      statusCode: result.statusCode,
      threadId: result.threadId ?? normalized.threadId,
      warnings: result.warnings ?? [],
    };
  }

  /**
   * Sends multiple Discord messages in input order with optional tolerant failure handling.
   *
   * @param messages Ordered message list to deliver through the configured transport.
   * @param options Optional tolerant batch controls such as `continueOnError`.
   * @returns A batch summary containing successes and any captured failures.
   * @throws {DiscordTransportError} When a receipt reports `ok: false` and `continueOnError` is not enabled.
   *
   * @remarks
   * Exceptions and unsuccessful receipts stop the batch by default. With `continueOnError: true`,
   * both are recorded as failures while later messages are attempted.
   *
   * @example
   * ```ts
   * const result = await discord.sendMany(messages, { continueOnError: true });
   * console.log(result.succeeded, result.failed);
   * ```
   */
  async sendMany(
    messages: readonly DiscordMessage[],
    options: DiscordSendManyOptions = {},
  ): Promise<DiscordSendBatchResult> {
    const results: DiscordSendResult[] = [];
    const failures: DiscordSendFailure[] = [];

    for (const message of messages) {
      try {
        const result = await this.send(message, options);
        if (result.ok === false) {
          throw new DiscordTransportError('Discord transport reported an unsuccessful delivery.');
        }
        results.push(result);
      } catch (error) {
        const failure = {
          error: error instanceof Error ? error : new Error('Discord delivery failed.'),
          message,
        };

        if (!(options.continueOnError ?? false)) {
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
   * Converts one notifications foundation request into a concrete Discord delivery.
   *
   * @param notification Shared notification envelope interpreted by the Discord package.
   * @param options Optional abort signal propagated to rendering and transport work.
   * @returns A normalized delivery receipt for the resulting Discord message.
   * @throws {DiscordMessageValidationError} When more than one recipient remains after trimming and dropping empty entries, or when the resolved message has no Discord-visible content.
   *
   * @example
   * ```ts
   * await discord.sendNotification({
   *   channel: 'discord',
   *   payload: { content: 'Deploy finished successfully.' },
   *   recipients: ['release-thread-id'],
   * });
   * ```
   */
  async sendNotification(
    notification: DiscordNotificationDispatchRequest,
    options: DiscordSendOptions = {},
  ): Promise<DiscordSendResult> {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    this.assertReadyForSend();

    return this.trackAcceptedDelivery(() =>
      this.sendNotificationAccepted(notification, options, this.ensureTransport()),
    );
  }

  private async sendNotificationAccepted(
    notification: DiscordNotificationDispatchRequest,
    options: DiscordSendOptions,
    transportPromise: Promise<DiscordTransport>,
  ): Promise<DiscordSendResult> {
    const payload = notification.payload;
    const rendered = await this.renderNotification(notification, options.signal);

    if (options.signal?.aborted) {
      throw createAbortError();
    }

    return this.sendAccepted(
      {
        allowedMentions: payload.allowedMentions,
        attachments: payload.attachments ?? [],
        avatarUrl: payload.avatarUrl,
        components: payload.components ?? rendered?.components,
        content: payload.content ?? rendered?.content ?? notification.subject,
        embeds: payload.embeds ?? rendered?.embeds,
        flags: payload.flags,
        metadata: {
          ...(payload.metadata ?? {}),
          ...(notification.metadata ?? {}),
          ...(notification.subject ? { subject: notification.subject } : {}),
          ...(notification.template ? { template: notification.template } : {}),
        },
        poll: payload.poll,
        threadId: this.resolveNotificationThreadId(notification),
        threadName: payload.threadName,
        tts: payload.tts,
        username: payload.username,
      },
      options,
      transportPromise,
    );
  }

  private async ensureTransport(): Promise<DiscordTransport> {
    if (this.lifecycleState === 'stopping' || this.lifecycleState === 'stopped') {
      throw createStoppedTransportError();
    }

    if (this.lifecycleState === 'failed') {
      throw createLifecycleReadinessError(this.lifecycleState, this.lifecycleFailurePhase);
    }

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
    this.transportVerificationPromise = undefined;
  }

  private async drainAcceptedDeliveries(): Promise<void> {
    await Promise.all(this.acceptedDeliveryCompletions);
  }

  private async trackAcceptedDelivery<T>(startDelivery: () => Promise<T>): Promise<T> {
    let completeDelivery = (): void => undefined;
    const completion = new Promise<void>((resolve) => {
      completeDelivery = resolve;
    });

    // Register before invoking a renderer that can synchronously initiate shutdown.
    this.acceptedDeliveryCompletions.add(completion);
    try {
      return await startDelivery();
    } finally {
      this.acceptedDeliveryCompletions.delete(completion);
      completeDelivery();
    }
  }

  private async handleTransportInitializationFailure(error: unknown): Promise<never> {
    const interruptedByShutdown = isShutdownLifecycleState(this.lifecycleState);
    this.lifecycleFailurePhase ??= 'initialization';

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

    throw new Error('Discord transport failed to initialize.', { cause });
  }

  private assertReadyForSend(): void {
    if (this.lifecycleState === 'stopping' || this.lifecycleState === 'stopped') {
      throw createStoppedTransportError();
    }

    if (this.lifecycleState !== 'ready') {
      throw createLifecycleReadinessError(this.lifecycleState, this.lifecycleFailurePhase);
    }
  }

  private normalizeMessage(message: DiscordMessage): NormalizedDiscordMessage {
    return {
      allowedMentions: message.allowedMentions,
      attachments: message.attachments ?? [],
      avatarUrl: normalizeOptionalString(message.avatarUrl),
      components: message.components ?? [],
      content: normalizeOptionalString(message.content),
      embeds: message.embeds ?? [],
      flags: message.flags,
      metadata: message.metadata,
      poll: message.poll,
      threadId: normalizeOptionalString(message.threadId) ?? this.options.defaultThreadId,
      threadName: normalizeOptionalString(message.threadName),
      tts: message.tts,
      username: normalizeOptionalString(message.username),
    };
  }

  private resolveNotificationThreadId(notification: DiscordNotificationDispatchRequest): string | undefined {
    const recipients = notification.recipients?.map((entry) => entry.trim()).filter((entry) => entry.length > 0) ?? [];

    if (recipients.length > 1) {
      throw new DiscordMessageValidationError(
        'Discord notifications accept exactly one target thread per dispatch. Use `sendMany(...)` for fan-out delivery.',
      );
    }

    return recipients[0] ?? this.options.defaultThreadId;
  }

  private async renderNotification(
    notification: DiscordNotificationDispatchRequest,
    signal: AbortSignal | undefined,
  ): Promise<DiscordTemplateRenderResult | undefined> {
    if (!notification.template || !this.options.renderer) {
      return undefined;
    }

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
