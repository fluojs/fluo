import { Inject, InvariantError, type MetadataPropertyKey, type Token } from '@fluojs/core';
import { cloneWithFallback, FrameworkService, getClassDiMetadata } from '@fluojs/core/internal';
import type { Container, Provider } from '@fluojs/di';
import type { OnApplicationShutdown } from '@fluojs/core';
import type { ApplicationLogger, CompiledModule, MicroserviceRuntime } from '@fluojs/runtime';
import { APPLICATION_LOGGER, COMPILED_MODULES, RUNTIME_CONTAINER } from '@fluojs/runtime/internal';

import { getHandlerMetadataEntries } from './metadata.js';
import { createMicroservicePlatformStatusSnapshot } from './status.js';
import { MICROSERVICE_OPTIONS } from './tokens.js';
import type {
  HandlerDescriptor,
  HandlerKind,
  Microservice,
  MicroserviceModuleOptions,
  Pattern,
  ServerStreamWriter,
  TransportPacket,
} from './types.js';

interface DiscoveryCandidate {
  moduleName: string;
  scope: 'request' | 'singleton' | 'transient';
  targetType: Function;
  token: Token;
}

function methodKeyToName(methodKey: MetadataPropertyKey): string {
  return typeof methodKey === 'symbol' ? methodKey.toString() : methodKey;
}

function scopeFromProvider(provider: Provider): 'request' | 'singleton' | 'transient' {
  if (typeof provider === 'function') {
    return getClassDiMetadata(provider)?.scope ?? 'singleton';
  }

  if ('useClass' in provider) {
    return provider.scope ?? getClassDiMetadata(provider.useClass)?.scope ?? 'singleton';
  }

  return 'scope' in provider ? (provider.scope ?? 'singleton') : 'singleton';
}

function isClassProvider(provider: Provider): provider is Extract<Provider, { provide: Token; useClass: Function }> {
  return typeof provider === 'object' && provider !== null && 'useClass' in provider;
}

/**
 * Lifecycle-managed microservice runtime that discovers pattern handlers and binds them to a transport.
 *
 * The service resolves singleton or request-scoped handlers, exposes programmatic
 * send/emit/stream APIs, and delegates transport-specific I/O to the configured adapter.
 */
@Inject(RUNTIME_CONTAINER, COMPILED_MODULES, APPLICATION_LOGGER, MICROSERVICE_OPTIONS)
@FrameworkService({ id: '@fluojs/microservices/MicroserviceLifecycleService', version: 1 })
export class MicroserviceLifecycleService implements Microservice, MicroserviceRuntime, OnApplicationShutdown {
  private readonly descriptors: HandlerDescriptor[] = [];
  private readonly handlerInstances = new Map<Token, Promise<unknown>>();
  private closeStarted = false;
  private closePromise: Promise<void> | undefined;
  private readonly inboundWork = new Set<Promise<unknown>>();
  private lifecycleState: 'created' | 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed' = 'created';
  private lastListenError: string | undefined;
  private listening = false;
  private listenPromise: Promise<void> | undefined;

  constructor(
    private readonly runtimeContainer: Container,
    private readonly compiledModules: readonly CompiledModule[],
    private readonly logger: ApplicationLogger,
    private readonly moduleOptions: MicroserviceModuleOptions,
  ) {}

  /**
   * Starts transport listeners and discovers decorated handlers.
   *
   * @returns A promise that resolves once the configured transport is ready to accept traffic.
   */
  async listen(): Promise<void> {
    this.assertTransportIngressOpen('listen');

    if (this.listening) {
      return;
    }

    if (this.listenPromise) {
      await this.listenPromise;
      return;
    }

    this.listenPromise = this.startListening();

    try {
      await this.listenPromise;
    } catch (error) {
      this.lifecycleState = 'failed';
      this.lastListenError = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      this.listenPromise = undefined;
    }
  }

  private async startListening(): Promise<void> {
    this.assertTransportIngressOpen('listen');
    this.lifecycleState = 'starting';
    this.lastListenError = undefined;
    this.descriptors.length = 0;
    this.descriptors.push(...this.discoverHandlerDescriptors());

    const transport = this.moduleOptions.transport;
    transport.setLogger?.(this.logger);

    if (transport.listenServerStreaming) {
      transport.listenServerStreaming(async (pattern: string, payload: unknown, writer: ServerStreamWriter) => {
        await this.trackInboundWork(() => this.dispatchServerStream(pattern, cloneWithFallback(payload), writer));
      });
    }

    if (transport.listenClientStreaming) {
      transport.listenClientStreaming(async (pattern: string, reader: AsyncIterable<unknown>) => {
        return await this.trackInboundWork(() => this.dispatchClientStream(pattern, reader));
      });
    }

    if (transport.listenBidiStreaming) {
      transport.listenBidiStreaming(
        async (pattern: string, reader: AsyncIterable<unknown>, writer: ServerStreamWriter) => {
          await this.trackInboundWork(() => this.dispatchBidiStream(pattern, reader, writer));
        },
      );
    }

    await transport.listen(async (packet) => await this.trackInboundWork(() => this.dispatchPacket(packet)));
    this.listening = true;
    this.lifecycleState = 'ready';
  }

  /**
   * Closes the configured transport and stops accepting microservice traffic.
   *
   * @param signal Optional shutdown signal reported by the runtime lifecycle hook.
   * @returns A promise that resolves once shutdown completes.
   */
  close(signal?: string): Promise<void> {
    void signal;
    this.closeStarted = true;

    if (this.closePromise) {
      return this.closePromise;
    }

    let resolveClose!: () => void;
    let rejectClose!: (reason?: unknown) => void;
    this.closePromise = new Promise<void>((resolve, reject) => {
      resolveClose = resolve;
      rejectClose = reject;
    });
    void this.closeTransport().then(resolveClose, rejectClose);

    return this.closePromise;
  }

  private async closeTransport(): Promise<void> {
    let listenError: unknown;

    if (this.listenPromise) {
      try {
        await this.listenPromise;
      } catch (error) {
        listenError = error;
      }
    }

    this.lifecycleState = 'stopping';

    try {
      if (this.inboundWork.size > 0) {
        await this.drainInboundWork();
      }

      await this.moduleOptions.transport.close();
      this.listening = false;

      if (listenError) {
        this.lifecycleState = 'failed';
        this.lastListenError = listenError instanceof Error ? listenError.message : String(listenError);
        throw listenError;
      }

      this.lifecycleState = 'stopped';
    } catch (error) {
      this.lifecycleState = 'failed';
      this.lastListenError = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  private async drainInboundWork(): Promise<void> {
    while (this.inboundWork.size > 0) {
      await Promise.allSettled(this.inboundWork);
    }
  }

  private trackInboundWork<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closeStarted) {
      return Promise.reject(new InvariantError('Microservice cannot accept inbound work after shutdown has started.'));
    }

    const work = Promise.resolve().then(operation);
    this.inboundWork.add(work);
    void work.then(
      () => this.inboundWork.delete(work),
      () => this.inboundWork.delete(work),
    );

    return work;
  }

  markShutdownStarted(): void {
    this.closeStarted = true;
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    await this.close(signal);
  }

  /**
   * Creates a platform status snapshot for health checks and diagnostics.
   *
   * @returns A structured snapshot describing handler counts, transport capabilities, and lifecycle state.
   */
  createPlatformStatusSnapshot() {
    return createMicroservicePlatformStatusSnapshot({
      handlerCounts: {
        'bidi-stream': this.descriptors.filter((descriptor) => descriptor.kind === 'bidi-stream').length,
        'client-stream': this.descriptors.filter((descriptor) => descriptor.kind === 'client-stream').length,
        event: this.descriptors.filter((descriptor) => descriptor.kind === 'event').length,
        message: this.descriptors.filter((descriptor) => descriptor.kind === 'message').length,
        'server-stream': this.descriptors.filter((descriptor) => descriptor.kind === 'server-stream').length,
      },
      lastListenError: this.lastListenError,
      lifecycleState: this.lifecycleState,
      transportCapabilities: {
        bidiStream: typeof this.moduleOptions.transport.bidiStream === 'function',
        clientStream: typeof this.moduleOptions.transport.clientStream === 'function',
        emit: typeof this.moduleOptions.transport.emit === 'function',
        send: typeof this.moduleOptions.transport.send === 'function',
        serverStream: typeof this.moduleOptions.transport.serverStream === 'function',
      },
      transportOwnsResources: this.moduleOptions.transport.ownsResources,
      transportResourceOwnership: this.moduleOptions.transport.resourceOwnership,
    });
  }

  /**
   * Sends one request-response message through the configured transport.
   *
   * @param pattern Pattern identifying the remote handler.
   * @param payload Serializable payload forwarded to the transport.
   * @param signal Optional abort signal passed to the transport.
   * @returns The transport response payload.
   */
  async send(pattern: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
    this.assertTransportIngressOpen('send');

    return this.moduleOptions.transport.send(pattern, cloneWithFallback(payload), signal);
  }

  /**
   * Emits one fire-and-forget event through the configured transport.
   *
   * @param pattern Pattern identifying the remote event channel.
   * @param payload Serializable payload forwarded to the transport.
   * @returns A promise that resolves once the transport accepts the event.
   */
  async emit(pattern: string, payload: unknown): Promise<void> {
    this.assertTransportIngressOpen('emit');
    await this.moduleOptions.transport.emit(pattern, cloneWithFallback(payload));
  }

  private assertTransportIngressOpen(
    operation: 'bidiStream' | 'clientStream' | 'emit' | 'listen' | 'send' | 'serverStream',
  ): void {
    if (this.closeStarted) {
      throw new InvariantError(`Microservice cannot ${operation} after shutdown has started.`);
    }
  }

  /**
   * Opens a server-streaming request through the configured transport.
   *
   * @param pattern Pattern identifying the remote server-stream handler.
   * @param payload Serializable request payload forwarded to the transport.
   * @param signal Optional abort signal passed to the transport.
   * @returns An async iterable of stream messages.
   *
   * @throws {Error} When shutdown has started or the configured transport does not implement `serverStream()`.
   */
  serverStream(pattern: string, payload: unknown, signal?: AbortSignal): AsyncIterable<unknown> {
    this.assertTransportIngressOpen('serverStream');
    const transport = this.moduleOptions.transport;

    if (!transport.serverStream) {
      throw new Error(
        'The configured transport does not support server streaming. Use a transport that implements serverStream().',
      );
    }

    return transport.serverStream(pattern, cloneWithFallback(payload), signal);
  }

  /**
   * Opens a client-streaming request through the configured transport.
   *
   * @param pattern Pattern identifying the remote client-stream handler.
   * @param signal Optional abort signal passed to the transport.
   * @returns A writer for request chunks plus a promise for the final response.
   *
   * @throws {Error} When shutdown has started or the configured transport does not implement `clientStream()`.
   */
  clientStream(pattern: string, signal?: AbortSignal): { writer: ServerStreamWriter; result: Promise<unknown> } {
    this.assertTransportIngressOpen('clientStream');
    const transport = this.moduleOptions.transport;

    if (!transport.clientStream) {
      throw new Error(
        'The configured transport does not support client streaming. Use a transport that implements clientStream().',
      );
    }

    return transport.clientStream(pattern, signal);
  }

  /**
   * Opens a bidirectional stream through the configured transport.
   *
   * @param pattern Pattern identifying the remote bidi-stream handler.
   * @param signal Optional abort signal passed to the transport.
   * @returns A reader for response chunks and a writer for outbound chunks.
   *
   * @throws {Error} When shutdown has started or the configured transport does not implement `bidiStream()`.
   */
  bidiStream(pattern: string, signal?: AbortSignal): { reader: AsyncIterable<unknown>; writer: ServerStreamWriter } {
    this.assertTransportIngressOpen('bidiStream');
    const transport = this.moduleOptions.transport;

    if (!transport.bidiStream) {
      throw new Error(
        'The configured transport does not support bidirectional streaming. Use a transport that implements bidiStream().',
      );
    }

    return transport.bidiStream(pattern, signal);
  }

  private async dispatchPacket(packet: TransportPacket): Promise<unknown> {
    const matches = this.descriptors.filter(
      (descriptor) => descriptor.kind === packet.kind && this.matchesPattern(descriptor.pattern, packet.pattern),
    );

    if (packet.kind === 'message') {
      if (matches.length > 1) {
        throw new Error(
          `Multiple message handlers matched pattern "${packet.pattern}": ${matches
            .map((descriptor) => `${descriptor.targetName}.${descriptor.methodName}`)
            .join(', ')}.`,
        );
      }

      const first = matches[0];

      if (!first) {
        throw new Error(`No message handler registered for pattern "${packet.pattern}".`);
      }

      return await this.invokeHandler(first, cloneWithFallback(packet.payload));
    }

    return await this.dispatchEventHandlers(matches, cloneWithFallback(packet.payload));
  }

  private async dispatchServerStream(pattern: string, payload: unknown, writer: ServerStreamWriter): Promise<void> {
    const matches = this.descriptors.filter(
      (descriptor) => descriptor.kind === 'server-stream' && this.matchesPattern(descriptor.pattern, pattern),
    );

    if (matches.length > 1) {
      const errorMsg = `Multiple server-stream handlers matched pattern "${pattern}": ${matches
        .map((descriptor) => `${descriptor.targetName}.${descriptor.methodName}`)
        .join(', ')}.`;
      writer.error(new Error(errorMsg));
      return;
    }

    const first = matches[0];

    if (!first) {
      writer.error(new Error(`No server-stream handler registered for pattern "${pattern}".`));
      return;
    }

    try {
      await this.invokeServerStreamHandler(first, payload, writer);
    } catch (error) {
      this.logger.error(
        `Server-stream handler ${first.targetName}.${first.methodName} failed.`,
        error,
        'MicroserviceLifecycleService',
      );
      writer.error(error instanceof Error ? error : new Error('Server-stream handler failed.'));
    }
  }

  private async invokeServerStreamHandler(
    descriptor: HandlerDescriptor,
    payload: unknown,
    writer: ServerStreamWriter,
  ): Promise<void> {
    if (descriptor.scope === 'singleton') {
      return await this.invokeResolvedServerStreamHandler(
        await this.resolveSingletonHandlerInstance(descriptor),
        descriptor,
        payload,
        writer,
      );
    }

    const streamScope = this.runtimeContainer.createRequestScope();

    try {
      const instance = await streamScope.resolve(descriptor.token);

      await this.invokeResolvedServerStreamHandler(instance, descriptor, payload, writer);
    } finally {
      try {
        await streamScope.dispose();
      } catch (error) {
        this.logger.error(
          `Failed to dispose microservice server-stream scope for ${descriptor.targetName}.${descriptor.methodName}.`,
          error,
          'MicroserviceLifecycleService',
        );
      }
    }
  }

  private async invokeResolvedServerStreamHandler(
    instance: unknown | undefined,
    descriptor: HandlerDescriptor,
    payload: unknown,
    writer: ServerStreamWriter,
  ): Promise<void> {
    if (!instance) {
      throw new Error(
        `Failed to resolve microservice target ${descriptor.targetName} from module ${descriptor.moduleName}.`,
      );
    }

    const value = (instance as Record<MetadataPropertyKey, unknown>)[descriptor.methodKey];

    if (typeof value !== 'function') {
      throw new Error(
        `Microservice handler ${descriptor.targetName}.${descriptor.methodName} must be a callable function.`,
      );
    }

    await Promise.resolve(
      (value as (input: unknown, w: ServerStreamWriter) => unknown).call(instance, payload, writer),
    );
  }

  private async dispatchClientStream(pattern: string, reader: AsyncIterable<unknown>): Promise<unknown> {
    const matches = this.descriptors.filter(
      (descriptor) => descriptor.kind === 'client-stream' && this.matchesPattern(descriptor.pattern, pattern),
    );

    if (matches.length > 1) {
      throw new Error(
        `Multiple client-stream handlers matched pattern "${pattern}": ${matches
          .map((descriptor) => `${descriptor.targetName}.${descriptor.methodName}`)
          .join(', ')}.`,
      );
    }

    const first = matches[0];

    if (!first) {
      throw new Error(`No client-stream handler registered for pattern "${pattern}".`);
    }

    try {
      return await this.invokeClientStreamHandler(first, reader);
    } catch (error) {
      this.logger.error(
        `Client-stream handler ${first.targetName}.${first.methodName} failed.`,
        error,
        'MicroserviceLifecycleService',
      );
      throw error;
    }
  }

  private async invokeClientStreamHandler(
    descriptor: HandlerDescriptor,
    reader: AsyncIterable<unknown>,
  ): Promise<unknown> {
    if (descriptor.scope === 'singleton') {
      return await this.invokeResolvedClientStreamHandler(
        await this.resolveSingletonHandlerInstance(descriptor),
        descriptor,
        reader,
      );
    }

    const streamScope = this.runtimeContainer.createRequestScope();

    try {
      const instance = await streamScope.resolve(descriptor.token);

      return await this.invokeResolvedClientStreamHandler(instance, descriptor, reader);
    } finally {
      try {
        await streamScope.dispose();
      } catch (error) {
        this.logger.error(
          `Failed to dispose microservice client-stream scope for ${descriptor.targetName}.${descriptor.methodName}.`,
          error,
          'MicroserviceLifecycleService',
        );
      }
    }
  }

  private async invokeResolvedClientStreamHandler(
    instance: unknown | undefined,
    descriptor: HandlerDescriptor,
    reader: AsyncIterable<unknown>,
  ): Promise<unknown> {
    if (!instance) {
      throw new Error(
        `Failed to resolve microservice target ${descriptor.targetName} from module ${descriptor.moduleName}.`,
      );
    }

    const value = (instance as Record<MetadataPropertyKey, unknown>)[descriptor.methodKey];

    if (typeof value !== 'function') {
      throw new Error(
        `Microservice handler ${descriptor.targetName}.${descriptor.methodName} must be a callable function.`,
      );
    }

    return await Promise.resolve((value as (r: AsyncIterable<unknown>) => unknown).call(instance, reader));
  }

  private async dispatchBidiStream(
    pattern: string,
    reader: AsyncIterable<unknown>,
    writer: ServerStreamWriter,
  ): Promise<void> {
    const matches = this.descriptors.filter(
      (descriptor) => descriptor.kind === 'bidi-stream' && this.matchesPattern(descriptor.pattern, pattern),
    );

    if (matches.length > 1) {
      const errorMsg = `Multiple bidi-stream handlers matched pattern "${pattern}": ${matches
        .map((descriptor) => `${descriptor.targetName}.${descriptor.methodName}`)
        .join(', ')}.`;
      writer.error(new Error(errorMsg));
      return;
    }

    const first = matches[0];

    if (!first) {
      writer.error(new Error(`No bidi-stream handler registered for pattern "${pattern}".`));
      return;
    }

    try {
      await this.invokeBidiStreamHandler(first, reader, writer);
    } catch (error) {
      this.logger.error(
        `Bidi-stream handler ${first.targetName}.${first.methodName} failed.`,
        error,
        'MicroserviceLifecycleService',
      );
      writer.error(error instanceof Error ? error : new Error('Bidi-stream handler failed.'));
    }
  }

  private async invokeBidiStreamHandler(
    descriptor: HandlerDescriptor,
    reader: AsyncIterable<unknown>,
    writer: ServerStreamWriter,
  ): Promise<void> {
    if (descriptor.scope === 'singleton') {
      return await this.invokeResolvedBidiStreamHandler(
        await this.resolveSingletonHandlerInstance(descriptor),
        descriptor,
        reader,
        writer,
      );
    }

    const streamScope = this.runtimeContainer.createRequestScope();

    try {
      const instance = await streamScope.resolve(descriptor.token);

      await this.invokeResolvedBidiStreamHandler(instance, descriptor, reader, writer);
    } finally {
      try {
        await streamScope.dispose();
      } catch (error) {
        this.logger.error(
          `Failed to dispose microservice bidi-stream scope for ${descriptor.targetName}.${descriptor.methodName}.`,
          error,
          'MicroserviceLifecycleService',
        );
      }
    }
  }

  private async invokeResolvedBidiStreamHandler(
    instance: unknown | undefined,
    descriptor: HandlerDescriptor,
    reader: AsyncIterable<unknown>,
    writer: ServerStreamWriter,
  ): Promise<void> {
    if (!instance) {
      throw new Error(
        `Failed to resolve microservice target ${descriptor.targetName} from module ${descriptor.moduleName}.`,
      );
    }

    const value = (instance as Record<MetadataPropertyKey, unknown>)[descriptor.methodKey];

    if (typeof value !== 'function') {
      throw new Error(
        `Microservice handler ${descriptor.targetName}.${descriptor.methodName} must be a callable function.`,
      );
    }

    await Promise.resolve(
      (value as (r: AsyncIterable<unknown>, w: ServerStreamWriter) => unknown).call(instance, reader, writer),
    );
  }

  private async dispatchEventHandlers(descriptors: HandlerDescriptor[], payload: unknown): Promise<undefined> {
    const singletonDescriptors = descriptors.filter((descriptor) => descriptor.scope === 'singleton');
    const scopedDescriptors = descriptors.filter((descriptor) => descriptor.scope !== 'singleton');

    const singletonResults = await Promise.allSettled(
      singletonDescriptors.map((descriptor) => this.invokeHandler(descriptor, cloneWithFallback(payload))),
    );

    const failures: unknown[] = [];

    for (const result of singletonResults) {
      if (result.status === 'rejected') {
        failures.push(result.reason);
        this.logger.error(
          'Event handler failed during singleton dispatch.',
          result.reason,
          'MicroserviceLifecycleService',
        );
      }
    }

    if (scopedDescriptors.length > 0) {
      const perEventScope = this.runtimeContainer.createRequestScope();
      const scopeErrors: unknown[] = [];

      try {
        const scopedResults = await Promise.allSettled(
          scopedDescriptors.map((descriptor) =>
            this.invokeResolvedHandlerInScope(perEventScope, descriptor, cloneWithFallback(payload)),
          ),
        );

        for (const result of scopedResults) {
          if (result.status === 'rejected') {
            scopeErrors.push(result.reason);
          }
        }
      } finally {
        try {
          await perEventScope.dispose();
        } catch (disposeError) {
          this.logger.error('Failed to dispose per-event scope.', disposeError, 'MicroserviceLifecycleService');
        }
      }

      if (scopeErrors.length > 0) {
        for (const error of scopeErrors) {
          failures.push(error);
          this.logger.error('Scoped event handler failed.', error, 'MicroserviceLifecycleService');
        }
      }
    }

    if (failures.length === 1) {
      throw failures[0];
    }

    if (failures.length > 1) {
      throw new AggregateError(
        failures,
        `Event dispatch failed with ${failures.length} errors: ${failures
          .map((failure) => (failure instanceof Error ? failure.message : String(failure)))
          .join('; ')}`,
      );
    }

    return undefined;
  }

  private async invokeResolvedHandlerInScope(
    scope: Container,
    descriptor: HandlerDescriptor,
    payload: unknown,
  ): Promise<unknown> {
    const instance = await scope.resolve(descriptor.token);
    return await this.invokeResolvedHandler(instance, descriptor, payload);
  }

  private matchesPattern(pattern: Pattern, input: string): boolean {
    if (pattern instanceof RegExp) {
      pattern.lastIndex = 0;
      return pattern.test(input);
    }

    return pattern === input;
  }

  private discoverHandlerDescriptors(): HandlerDescriptor[] {
    const seen = new WeakMap<Function, Map<Token, Map<MetadataPropertyKey, Set<string>>>>();
    const descriptors: HandlerDescriptor[] = [];

    for (const candidate of this.discoveryCandidates()) {
      const entries = getHandlerMetadataEntries(candidate.targetType.prototype);

      for (const entry of entries) {
        const dedupeKey = this.dedupeKey(entry.metadata.kind, entry.metadata.pattern);

        if (this.isDuplicate(seen, candidate.targetType, candidate.token, entry.propertyKey, dedupeKey)) {
          this.logger.warn(
            `Duplicate microservice handler registration for ${dedupeKey} on ${candidate.targetType.name}.${methodKeyToName(entry.propertyKey)} was ignored.`,
            'MicroserviceLifecycleService',
          );
          continue;
        }

        descriptors.push({
          kind: entry.metadata.kind,
          methodKey: entry.propertyKey,
          methodName: methodKeyToName(entry.propertyKey),
          moduleName: candidate.moduleName,
          pattern: entry.metadata.pattern,
          scope: candidate.scope,
          targetName: candidate.targetType.name,
          token: candidate.token,
        });
      }
    }

    return descriptors;
  }

  private dedupeKey(kind: HandlerKind, pattern: Pattern): string {
    if (pattern instanceof RegExp) {
      return `${kind}:/${pattern.source}/${pattern.flags}`;
    }

    return `${kind}:${pattern}`;
  }

  private isDuplicate(
    seen: WeakMap<Function, Map<Token, Map<MetadataPropertyKey, Set<string>>>>,
    targetType: Function,
    token: Token,
    methodKey: MetadataPropertyKey,
    dedupeKey: string,
  ): boolean {
    let methodsByToken = seen.get(targetType);

    if (!methodsByToken) {
      methodsByToken = new Map<Token, Map<MetadataPropertyKey, Set<string>>>();
      seen.set(targetType, methodsByToken);
    }

    let methodsByKey = methodsByToken.get(token);

    if (!methodsByKey) {
      methodsByKey = new Map<MetadataPropertyKey, Set<string>>();
      methodsByToken.set(token, methodsByKey);
    }

    let seenPatterns = methodsByKey.get(methodKey);

    if (!seenPatterns) {
      seenPatterns = new Set<string>();
      methodsByKey.set(methodKey, seenPatterns);
    }

    if (seenPatterns.has(dedupeKey)) {
      return true;
    }

    seenPatterns.add(dedupeKey);
    return false;
  }

  private discoveryCandidates(): DiscoveryCandidate[] {
    const candidates: DiscoveryCandidate[] = [];

    for (const compiledModule of this.compiledModules) {
      for (const provider of compiledModule.definition.providers ?? []) {
        if (typeof provider === 'function') {
          candidates.push({
            moduleName: compiledModule.type.name,
            scope: scopeFromProvider(provider),
            targetType: provider,
            token: provider,
          });
          continue;
        }

        if (isClassProvider(provider)) {
          candidates.push({
            moduleName: compiledModule.type.name,
            scope: scopeFromProvider(provider),
            targetType: provider.useClass,
            token: provider.provide,
          });
        }
      }

      for (const controller of compiledModule.definition.controllers ?? []) {
        candidates.push({
          moduleName: compiledModule.type.name,
          scope: scopeFromProvider(controller),
          targetType: controller,
          token: controller,
        });
      }
    }

    return candidates;
  }

  private async invokeHandler(descriptor: HandlerDescriptor, payload: unknown): Promise<unknown> {
    if (descriptor.scope === 'singleton') {
      return await this.invokeResolvedHandler(
        await this.resolveSingletonHandlerInstance(descriptor),
        descriptor,
        payload,
      );
    }

    const messageScope = this.runtimeContainer.createRequestScope();

    try {
      const instance = await messageScope.resolve(descriptor.token);
      return await this.invokeResolvedHandler(instance, descriptor, payload);
    } finally {
      try {
        await messageScope.dispose();
      } catch (error) {
        this.logger.error(
          `Failed to dispose microservice request scope for ${descriptor.targetName}.${descriptor.methodName}.`,
          error,
          'MicroserviceLifecycleService',
        );
      }
    }
  }

  private async invokeResolvedHandler(
    instance: unknown | undefined,
    descriptor: HandlerDescriptor,
    payload: unknown,
  ): Promise<unknown> {
    if (!instance) {
      throw new Error(
        `Failed to resolve microservice target ${descriptor.targetName} from module ${descriptor.moduleName}.`,
      );
    }

    const value = (instance as Record<MetadataPropertyKey, unknown>)[descriptor.methodKey];

    if (typeof value !== 'function') {
      throw new Error(
        `Microservice handler ${descriptor.targetName}.${descriptor.methodName} must be a callable function.`,
      );
    }

    try {
      return await Promise.resolve((value as (input: unknown) => unknown).call(instance, payload));
    } catch (error) {
      this.logger.error(
        `Microservice handler ${descriptor.targetName}.${descriptor.methodName} failed.`,
        error,
        'MicroserviceLifecycleService',
      );
      throw error;
    }
  }

  private async resolveSingletonHandlerInstance(descriptor: HandlerDescriptor): Promise<unknown | undefined> {
    const cached = this.handlerInstances.get(descriptor.token);

    if (cached) {
      return await cached;
    }

    const resolving = this.runtimeContainer.resolve(descriptor.token);
    this.handlerInstances.set(descriptor.token, resolving);

    try {
      return await resolving;
    } catch (error) {
      this.handlerInstances.delete(descriptor.token);
      this.logger.error(
        `Failed to resolve microservice target ${descriptor.targetName} from module ${descriptor.moduleName}.`,
        error,
        'MicroserviceLifecycleService',
      );
      throw error;
    }
  }
}
