import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';

import * as cqrsModuleSource from './module.js';
import * as cqrsPublicApi from './index.js';
import type { CqrsDispatchContext } from './index.js';

type PublicDispatchContextInternalKeys = Extract<keyof CqrsDispatchContext, 'activeRoutes' | 'depth' | 'path'>;

describe('@fluojs/cqrs public API surface', () => {
  it('keeps documented supported root-barrel exports', () => {
    expect(cqrsPublicApi).toHaveProperty('CqrsModule');
    expect(cqrsPublicApi).toHaveProperty('CommandBusLifecycleService');
    expect(cqrsPublicApi).toHaveProperty('QueryBusLifecycleService');
    expect(cqrsPublicApi).toHaveProperty('CqrsEventBusService');
    expect(cqrsPublicApi).toHaveProperty('CommandHandler');
    expect(cqrsPublicApi).toHaveProperty('QueryHandler');
    expect(cqrsPublicApi).toHaveProperty('EventHandler');
    expect(cqrsPublicApi).toHaveProperty('Saga');
    expect(cqrsPublicApi).toHaveProperty('CommandHandlerNotFoundException');
    expect(cqrsPublicApi).toHaveProperty('QueryHandlerNotFoundException');
    expect(cqrsPublicApi).toHaveProperty('SagaTopologyError');
  });

  it('keeps compatibility registration and integration assembly off the root barrel', () => {
    expect(cqrsPublicApi).not.toHaveProperty('createCqrsProviders');
    expect(cqrsPublicApi).not.toHaveProperty('COMMAND_BUS');
    expect(cqrsPublicApi).not.toHaveProperty('QUERY_BUS');
    expect(cqrsPublicApi).not.toHaveProperty('EVENT_BUS');
    expect(cqrsPublicApi).not.toHaveProperty('createCqrsPlatformStatusSnapshot');
    expect(cqrsPublicApi).not.toHaveProperty('DuplicateEventHandlerError');
    expect(cqrsPublicApi).not.toHaveProperty('commandHandlerMetadataSymbol');
    expect(cqrsPublicApi).not.toHaveProperty('queryHandlerMetadataSymbol');
    expect(cqrsPublicApi).not.toHaveProperty('eventHandlerMetadataSymbol');
    expect(cqrsPublicApi).not.toHaveProperty('sagaMetadataSymbol');
    expect(cqrsPublicApi).not.toHaveProperty('defineCommandHandlerMetadata');
    expect(cqrsPublicApi).not.toHaveProperty('defineQueryHandlerMetadata');
    expect(cqrsPublicApi).not.toHaveProperty('defineEventHandlerMetadata');
    expect(cqrsPublicApi).not.toHaveProperty('defineSagaMetadata');
  });

  it('keeps low-level provider assembly private to the module implementation', () => {
    expect(cqrsModuleSource).not.toHaveProperty('createCqrsProviders');
  });

  it('keeps dispatch context topology state out of the public type surface', () => {
    expectTypeOf<PublicDispatchContextInternalKeys>().toEqualTypeOf<never>();
  });

  it('typechecks the opaque dispatch context through the emitted package resolution', () => {
    const packageRoot = resolve(import.meta.dirname, '..');
    const fixture = resolve(packageRoot, 'public-api-consumer.ts');
    const source = `
      import type { CqrsDispatchContext } from '@fluojs/cqrs';
      type Assert<T extends true> = T;
      type Opaque = Assert<Extract<keyof CqrsDispatchContext, 'activeRoutes' | 'depth' | 'path'> extends never ? true : false>;
      export type { Opaque };
    `;
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ESNext,
    };
    const host = ts.createCompilerHost(options);
    const resolved = ts.resolveModuleName(
      '@fluojs/cqrs',
      fixture,
      options,
      host,
      undefined,
      undefined,
      ts.ModuleKind.ESNext,
    );
    expect(resolved.resolvedModule?.resolvedFileName).toBe(resolve(packageRoot, 'dist/index.d.ts'));
    const original = host.getSourceFile;
    host.getSourceFile = (path, languageVersion, onError, shouldCreateNewSourceFile) =>
      path === fixture
        ? ts.createSourceFile(path, source, languageVersion, true)
        : original(path, languageVersion, onError, shouldCreateNewSourceFile);
    const program = ts.createProgram([fixture], options, host);
    expect(ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual(
      [],
    );
  });

  it('does not expose removed legacy error aliases', () => {
    expect(cqrsPublicApi).not.toHaveProperty('CommandHandlerNotFoundError');
    expect(cqrsPublicApi).not.toHaveProperty('QueryHandlerNotFoundError');
  });
});
