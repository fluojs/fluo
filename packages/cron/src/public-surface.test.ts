import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { createConsumerCompiler } from '../../../tooling/testing/consumer-compiler.mjs';

import type {
  CronDistributedOptions,
  CronModuleOptions,
  CronScheduler,
  DynamicCronTaskOptions,
  DynamicIntervalTaskOptions,
  DynamicTimeoutTaskOptions,
  SchedulingRegistry,
} from './index.js';
import * as cron from './index.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const sourceRootPath = join(packageRoot, 'src/index.ts');
const declarationRootPath = join(packageRoot, 'dist/index.d.ts');
const fixture = join(packageRoot, 'public-surface-consumer.ts');
const compilers = new Map<string, ReturnType<typeof createConsumerCompiler>>();

function compilePackageConsumer(source: string, useDist = false): readonly ts.Diagnostic[] {
  if (useDist && !existsSync(declarationRootPath)) {
    throw new Error('Build @fluojs/cron declarations before running consumer checks.');
  }
  const targetPath = useDist ? declarationRootPath : sourceRootPath;
  const compiler = compilers.get(targetPath);
  if (compiler) return compiler(source);
  const check = createConsumerCompiler(fixture, {
    baseUrl: packageRoot,
    ignoreDeprecations: '6.0',
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    skipLibCheck: true,
    paths: {
      '@fluojs/cron': [targetPath],
    },
    strict: true,
    target: ts.ScriptTarget.ESNext,
  });
  compilers.set(targetPath, check);
  return check(source);
}

function expectConsumerErrors(
  diagnostics: readonly ts.Diagnostic[],
  expected: readonly { readonly codes: readonly number[]; readonly token: string; readonly anchor?: string }[],
): void {
  const errors = diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error);
  expect(
    errors.map((d) => ({
      file: d.file?.fileName,
      token: d.file?.text.slice(d.start ?? 0, (d.start ?? 0) + (d.length ?? 0)),
    })),
  ).toEqual(expected.map(({ token }) => ({ file: fixture, token })));
  for (const [index, diagnostic] of errors.entries()) {
    const entry = expected[index];
    expect(entry?.codes).toContain(diagnostic.code);
    if (!entry || !diagnostic.file) throw new Error('Missing expected diagnostic location.');
    const anchor = entry.anchor ?? entry.token;
    const position = diagnostic.file.text.indexOf(anchor);
    expect(position).toBeGreaterThanOrEqual(0);
    expect(diagnostic.start).toBe(position + anchor.indexOf(entry.token));
  }
}

describe('@fluojs/cron root barrel public surface', () => {
  it('keeps CronModule.forRoot as the canonical root entrypoint', () => {
    expect(cron).toHaveProperty('Cron');
    expect(cron).toHaveProperty('Interval');
    expect(cron).toHaveProperty('Timeout');
    expect(cron).toHaveProperty('CronExpression');
    expect(cron).toHaveProperty('CronModule');
    expect((cron as { CronModule: { forRoot: unknown } }).CronModule).toHaveProperty('forRoot');
    expect(cron).not.toHaveProperty('createCronModule');
    expect(cron).not.toHaveProperty('createCronProviders');
    expect(cron).toHaveProperty('SCHEDULING_REGISTRY');
    expect(cron).not.toHaveProperty('CRON_OPTIONS');
    expect(cron).toHaveProperty('createCronPlatformStatusSnapshot');
    expect(cron).not.toHaveProperty('normalizeCronModuleOptions');
    expect(cron).not.toHaveProperty('defineSchedulingTaskMetadata');
    expect(cron).not.toHaveProperty('defineCronTaskMetadata');
    expect(cron).not.toHaveProperty('getCronTaskMetadata');
    expect(cron).not.toHaveProperty('getCronTaskMetadataEntries');
    expect(cron).not.toHaveProperty('cronMetadataSymbol');
    expect(Object.keys(cron).sort()).toMatchSnapshot();
  });

  it('provides type assertions for public contracts, object-only distributed, and dynamic options', () => {
    // CronScheduler is exported from root
    expectTypeOf<CronScheduler>().toBeFunction();

    // Dynamic options reject name
    expectTypeOf<DynamicCronTaskOptions>().not.toHaveProperty('name');
    expectTypeOf<DynamicIntervalTaskOptions>().not.toHaveProperty('name');
    expectTypeOf<DynamicTimeoutTaskOptions>().not.toHaveProperty('name');
    expectTypeOf<{ name: string }>().not.toMatchTypeOf<DynamicCronTaskOptions>();
    expectTypeOf<{ name: string }>().not.toMatchTypeOf<DynamicIntervalTaskOptions>();
    expectTypeOf<{ name: string }>().not.toMatchTypeOf<DynamicTimeoutTaskOptions>();

    // SchedulingRegistry add methods use dynamic options
    expectTypeOf<Parameters<SchedulingRegistry['addCron']>[3]>().toEqualTypeOf<DynamicCronTaskOptions | undefined>();
    expectTypeOf<Parameters<SchedulingRegistry['addInterval']>[3]>().toEqualTypeOf<
      DynamicIntervalTaskOptions | undefined
    >();
    expectTypeOf<Parameters<SchedulingRegistry['addTimeout']>[3]>().toEqualTypeOf<
      DynamicTimeoutTaskOptions | undefined
    >();

    // Distributed options are object-only
    expectTypeOf<CronModuleOptions['distributed']>().toEqualTypeOf<CronDistributedOptions | undefined>();
    expectTypeOf<boolean>().not.toMatchTypeOf<NonNullable<CronModuleOptions['distributed']>>();
    expectTypeOf<true>().not.toMatchTypeOf<NonNullable<CronModuleOptions['distributed']>>();
    expectTypeOf<false>().not.toMatchTypeOf<NonNullable<CronModuleOptions['distributed']>>();
    expectTypeOf<CronDistributedOptions>().toBeObject();

    // Removed normalized internals and cron metadata aliases are not exported on the root barrel
    expectTypeOf<typeof cron>().not.toHaveProperty('normalizeCronModuleOptions');
    expectTypeOf<typeof cron>().not.toHaveProperty('defineSchedulingTaskMetadata');
    expectTypeOf<typeof cron>().not.toHaveProperty('defineCronTaskMetadata');
    expectTypeOf<typeof cron>().not.toHaveProperty('getCronTaskMetadata');
    expectTypeOf<typeof cron>().not.toHaveProperty('getCronTaskMetadataEntries');
    expectTypeOf<typeof cron>().not.toHaveProperty('cronMetadataSymbol');
  });

  it("keeps 'import type { CronScheduler } from \\'@fluojs/cron\\'' valid", () => {
    const diagnostics = compilePackageConsumer(
      "import type { CronScheduler } from '@fluojs/cron';\ntype Tested = CronScheduler;\nvoid (0 as unknown as Tested);",
    );
    expect(diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error)).toEqual([]);
  });

  it.each([false, true])('rejects name in dynamic task options at compile-time (built=%s)', (useDist) => {
    const diagnostics = compilePackageConsumer(
      `
      import type { DynamicCronTaskOptions, DynamicIntervalTaskOptions, DynamicTimeoutTaskOptions } from '@fluojs/cron';
      const cronOpt: DynamicCronTaskOptions = { name: 'invalid-name' };
      const intervalOpt: DynamicIntervalTaskOptions = { name: 'invalid-name' };
      const timeoutOpt: DynamicTimeoutTaskOptions = { name: 'invalid-name' };
      void cronOpt;
      void intervalOpt;
      void timeoutOpt;
    `,
      useDist,
    );
    expectConsumerErrors(
      diagnostics,
      [
        "const cronOpt: DynamicCronTaskOptions = { name: 'invalid-name' };",
        "const intervalOpt: DynamicIntervalTaskOptions = { name: 'invalid-name' };",
        "const timeoutOpt: DynamicTimeoutTaskOptions = { name: 'invalid-name' };",
      ].map((anchor) => ({ codes: [2353], token: 'name', anchor })),
    );
    expect(
      compilePackageConsumer(
        `
      import type { DynamicCronTaskOptions, DynamicIntervalTaskOptions, DynamicTimeoutTaskOptions } from '@fluojs/cron';
      const cronOpt: DynamicCronTaskOptions = {};
      const intervalOpt: DynamicIntervalTaskOptions = {};
      const timeoutOpt: DynamicTimeoutTaskOptions = {};
      void [cronOpt, intervalOpt, timeoutOpt];
    `,
        useDist,
      ),
    ).toEqual([]);
  });

  it.each([false, true])(
    'rejects boolean distributed options in CronModuleOptions at compile-time (built=%s)',
    (useDist) => {
      const diagnostics = compilePackageConsumer(
        `
      import type { CronModuleOptions } from '@fluojs/cron';
      const optTrue: CronModuleOptions = { distributed: true };
      const optFalse: CronModuleOptions = { distributed: false };
      void optTrue;
      void optFalse;
    `,
        useDist,
      );
      expectConsumerErrors(diagnostics, [
        { codes: [2322, 2559], token: 'distributed', anchor: 'distributed: true' },
        { codes: [2322, 2559], token: 'distributed', anchor: 'distributed: false' },
      ]);
      expect(
        compilePackageConsumer(
          `
      import type { CronModuleOptions } from '@fluojs/cron';
      const options: CronModuleOptions = {};
      void options;
    `,
          useDist,
        ),
      ).toEqual([]);
    },
  );

  it.each([false, true])(
    'rejects importing removed normalized internals and metadata helpers at compile-time (built=%s)',
    (useDist) => {
      const normalizedTypeDiagnostics = compilePackageConsumer(
        "import type { NormalizedCronModuleOptions } from '@fluojs/cron';\ntype Tested = NormalizedCronModuleOptions;\nvoid (0 as unknown as Tested);",
        useDist,
      );
      const removedExportCodes = [2724, 2614, 2305];
      expectConsumerErrors(normalizedTypeDiagnostics, [
        { codes: removedExportCodes, token: 'NormalizedCronModuleOptions' },
      ]);

      const normalizedFnDiagnostics = compilePackageConsumer(
        "import { normalizeCronModuleOptions } from '@fluojs/cron';\nvoid normalizeCronModuleOptions;",
        useDist,
      );
      expectConsumerErrors(normalizedFnDiagnostics, [
        { codes: removedExportCodes, token: 'normalizeCronModuleOptions' },
      ]);

      const removedMetadataDiagnostics = compilePackageConsumer(
        `
      import {
        defineSchedulingTaskMetadata,
        defineCronTaskMetadata,
        getCronTaskMetadata,
        getCronTaskMetadataEntries,
        cronMetadataSymbol,
      } from '@fluojs/cron';
      void defineSchedulingTaskMetadata;
      void defineCronTaskMetadata;
      void getCronTaskMetadata;
      void getCronTaskMetadataEntries;
      void cronMetadataSymbol;
    `,
        useDist,
      );
      expectConsumerErrors(
        removedMetadataDiagnostics,
        [
          'defineSchedulingTaskMetadata',
          'defineCronTaskMetadata',
          'getCronTaskMetadata',
          'getCronTaskMetadataEntries',
          'cronMetadataSymbol',
        ].map((token) => ({ codes: removedExportCodes, token })),
      );
      expect(
        compilePackageConsumer(
          `
      import { CronModule } from '@fluojs/cron';
      import type { CronModuleOptions } from '@fluojs/cron';
      const options: CronModuleOptions = {};
      void CronModule.forRoot(options);
    `,
          useDist,
        ),
      ).toEqual([]);
    },
  );

  it('preserves each public contract validation against built declarations', () => {
    const validDiagnostics = compilePackageConsumer(
      "import type { CronScheduler } from '@fluojs/cron';\ntype Tested = CronScheduler;\nvoid (0 as unknown as Tested);",
      true,
    );
    expect(validDiagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error)).toEqual([]);

    const nameDiagnostics = compilePackageConsumer(
      `
      import type { DynamicCronTaskOptions } from '@fluojs/cron';
      const c: DynamicCronTaskOptions = { name: 'bad' };
      void c;
    `,
      true,
    );
    expect(nameDiagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error).map((d) => d.code)).toEqual([
      2353,
    ]);

    const distributedDiagnostics = compilePackageConsumer(
      `
      import type { CronModuleOptions } from '@fluojs/cron';
      const m: CronModuleOptions = { distributed: true };
      void m;
    `,
      true,
    );
    expect(distributedDiagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error).map((d) => d.code)).toEqual(
      [2559],
    );
  });

  it.each([false, true])('descriptor consumer: built=%s -> readonly fields and mutable copies/arrays', (useDist) => {
    const writes = [
      'enabled = false',
      'kind = "interval"',
      'name = "renamed"',
      'source = "dynamic"',
      'distributed = false',
      'lockKey = "changed"',
      'lockTtlMs = 1000',
      'expression = "* * * * *"',
      'ms = 2000',
      'timezone = "UTC"',
      'moduleName = "Other"',
      'targetName = "Other"',
      'methodName = "other"',
    ];
    const diagnostics = compilePackageConsumer(
      `
      import type { SchedulingTaskDescriptor } from '@fluojs/cron';
      declare const descriptor: SchedulingTaskDescriptor;
      ${writes.map((write) => `descriptor.${write};`).join('\n')}
    `,
      useDist,
    );
    expectConsumerErrors(
      diagnostics,
      writes.map((write) => ({
        codes: [2540],
        token: write.split(' ')[0] ?? '',
        anchor: `descriptor.${write}`,
      })),
    );

    const mutableDiagnostics = compilePackageConsumer(
      `
      import type { SchedulingRegistry, SchedulingTaskDescriptor } from '@fluojs/cron';
      declare const registry: SchedulingRegistry;
      declare const descriptor: SchedulingTaskDescriptor;
      const copy = { ...descriptor };
      copy.name = "local";
      copy.ms = 1000;
      const tasks: SchedulingTaskDescriptor[] = registry.getAll();
      tasks.push(copy);
      tasks.splice(0, 1);
    `,
      useDist,
    );
    expect(mutableDiagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error)).toEqual([]);
  });
});
