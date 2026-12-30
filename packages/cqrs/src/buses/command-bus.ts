import { Inject, InvariantError } from '@fluojs/core';
import { FrameworkService } from '@fluojs/core/internal';
import type { Container } from '@fluojs/di';
import type { OnApplicationBootstrap, OnApplicationShutdown } from '@fluojs/core';
import type { ApplicationLogger, CompiledModule, RuntimeCleanupRegistration } from '@fluojs/runtime';
import {
  APPLICATION_LOGGER,
  COMPILED_MODULES,
  RUNTIME_CLEANUP_REGISTRATION,
  RUNTIME_CONTAINER,
} from '@fluojs/runtime/internal';
import { CqrsBusBase, createDuplicateHandlerMessage, isSameHandlerRegistration } from '../discovery.js';
import { CommandHandlerNotFoundException, DuplicateCommandHandlerError } from '../errors.js';
import { getCommandHandlerMetadata } from '../metadata.js';
import type {
  CommandBus,
  CommandHandlerDescriptor,
  CommandType,
  CqrsDispatchContext,
  ICommand,
  ICommandHandler,
} from '../types.js';

function isCommandHandler(value: unknown): value is ICommandHandler<ICommand, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  return typeof (value as { execute?: unknown }).execute === 'function';
}

/**
 * Discovers and executes command handlers during application bootstrap and runtime dispatch.
 *
 * The command bus resolves singleton handlers only, warns on unsupported scopes,
 * and throws explicit contract errors when no handler or multiple handlers exist.
 */
@FrameworkService({ id: '@fluojs/cqrs/CommandBusLifecycleService', version: 1 })
@Inject(RUNTIME_CONTAINER, COMPILED_MODULES, APPLICATION_LOGGER, RUNTIME_CLEANUP_REGISTRATION)
export class CommandBusLifecycleService
  extends CqrsBusBase
  implements CommandBus, OnApplicationBootstrap, OnApplicationShutdown
{
  private descriptors = new Map<CommandType, CommandHandlerDescriptor>();
  private discoveryPromise: Promise<void> | undefined;
  private discovered = false;
  private lifecycleState: 'created' | 'discovering' | 'ready' | 'stopping' | 'stopped' | 'failed' = 'created';
  private unregisterShutdownStartCleanup: (() => void) | undefined;

  constructor(
    runtimeContainer: Container,
    compiledModules: readonly CompiledModule[],
    logger: ApplicationLogger,
    registerRuntimeCleanup: RuntimeCleanupRegistration = () => () => undefined,
  ) {
    super(runtimeContainer, compiledModules, logger);

    this.unregisterShutdownStartCleanup = registerRuntimeCleanup(() => {
      this.markApplicationShutdownStarted();
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    this.lifecycleState = 'discovering';

    try {
      await this.ensureDiscovered();
      this.lifecycleState = 'ready';
    } catch (error) {
      this.lifecycleState = 'failed';
      throw error;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.markApplicationShutdownStarted();
    this.unregisterShutdownStartCleanup?.();
    this.unregisterShutdownStartCleanup = undefined;
    this.descriptors.clear();
    this.handlerInstances.clear();
    this.discovered = false;
    this.discoveryPromise = undefined;
    this.lifecycleState = 'stopped';
  }

  /**
   * Returns command-handler discovery and lifecycle state for CQRS diagnostics.
   *
   * @returns Current discovery state, lifecycle state, and discovered command-handler count.
   */
  getRuntimeSnapshot(): {
    discovered: boolean;
    commandHandlersDiscovered: number;
    lifecycleState: 'created' | 'discovering' | 'ready' | 'stopping' | 'stopped' | 'failed';
  } {
    const stopped = this.lifecycleState === 'stopped';

    return {
      commandHandlersDiscovered: stopped ? 0 : this.descriptors.size,
      discovered: stopped ? false : this.discovered,
      lifecycleState: this.lifecycleState,
    };
  }

  /**
   * Executes one command by dispatching it to the discovered handler for its constructor.
   *
   * @param command Command instance to execute.
   * @param context Optional saga dispatch context to pass through nested CQRS calls.
   * @returns The resolved handler result.
   *
   * @throws {CommandHandlerNotFoundException} When no handler is registered for the command type.
   * @throws {InvariantError} When the resolved provider does not implement `execute(command)`.
   */
  async execute<TCommand extends ICommand, TResult = void>(
    command: TCommand,
    context?: CqrsDispatchContext,
  ): Promise<TResult> {
    this.assertAcceptingNewWork('execute');
    await this.ensureDiscovered();

    const commandType = command.constructor as CommandType<TCommand>;
    const descriptor = this.descriptors.get(commandType);

    if (!descriptor) {
      throw new CommandHandlerNotFoundException(`No command handler registered for ${commandType.name}.`);
    }

    const instance = await this.resolveHandlerInstance(descriptor.token, descriptor.targetType);

    if (!isCommandHandler(instance)) {
      throw new InvariantError(`Command handler ${descriptor.targetType.name} must implement execute(command).`);
    }

    return (await instance.execute(command, context)) as TResult;
  }

  private assertAcceptingNewWork(operation: 'execute'): void {
    if (this.lifecycleState === 'stopping' || this.lifecycleState === 'stopped') {
      throw new InvariantError(`CQRS command bus cannot ${operation} after shutdown has started.`);
    }
  }

  private markApplicationShutdownStarted(): void {
    if (this.lifecycleState !== 'stopped') {
      this.lifecycleState = 'stopping';
    }
  }

  private async ensureDiscovered(): Promise<void> {
    if (this.discovered) {
      return;
    }

    if (this.discoveryPromise) {
      await this.discoveryPromise;
      return;
    }

    this.discoveryPromise = this.discoverHandlers();
    await this.discoveryPromise;
  }

  private async discoverHandlers(): Promise<void> {
    try {
      this.descriptors = await this.discoverCommandDescriptors();
      this.handlerInstances.clear();

      for (const descriptor of this.descriptors.values()) {
        await this.preloadHandlerInstance(descriptor.token, descriptor.targetType);
      }

      this.discovered = true;
    } finally {
      this.discoveryPromise = undefined;
    }
  }

  private async discoverCommandDescriptors(): Promise<Map<CommandType, CommandHandlerDescriptor>> {
    const descriptors = new Map<CommandType, CommandHandlerDescriptor>();

    for (const candidate of await this.discoveryCandidates()) {
      const metadata = getCommandHandlerMetadata(candidate.targetType);

      if (!metadata) {
        continue;
      }

      if (candidate.scope !== 'singleton') {
        this.logger.warn(
          `${candidate.targetType.name} in module ${candidate.moduleName} declares @CommandHandler() but is registered with ${candidate.scope} scope. Command handlers are registered only for singleton providers.`,
          'CommandBusLifecycleService',
        );
        continue;
      }

      const existing = descriptors.get(metadata.commandType);
      const nextDescriptor = {
        moduleName: candidate.moduleName,
        targetType: candidate.targetType,
        token: candidate.token,
      };

      if (existing) {
        if (isSameHandlerRegistration(existing, nextDescriptor)) {
          continue;
        }

        throw new DuplicateCommandHandlerError(
          createDuplicateHandlerMessage('command', metadata.commandType, existing, nextDescriptor),
        );
      }

      descriptors.set(metadata.commandType, {
        commandType: metadata.commandType,
        ...nextDescriptor,
      });
    }

    return descriptors;
  }
}
