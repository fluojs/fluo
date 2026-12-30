import { dirname, resolve } from 'node:path';

import { TYPEGEN_EXIT_CODES } from '../typegen-contract.js';
import { typegenUsage } from '../usage.js';
import { assertOutputDoesNotAliasModule } from './output-path-safety.js';
import { checkTypegenArtifact, type TypegenArtifactCheck, writeTypegenArtifact } from './typegen-artifact.js';
import { TypegenCompiler } from './typegen-compiler.js';
import { runTypegenGenerationProcess, startTypegenGenerationProcess } from './typegen-generation-process.js';
import { parseTypegenArgs, TypegenCommandError } from './typegen-options.js';
import {
  createTypegenSource,
  inspectReactTypegenArtifact,
  loadReactTypegenModules,
  type ReactTypegenModules,
} from './typegen-source.js';
import { findTypegenTsconfig } from './typegen-source-loader.js';
import { runTypegenWatch } from './typegen-watch.js';

type CliStream = {
  write(message: string): unknown;
};

/** Runtime options for the React page typegen command. */
export interface TypegenCommandRuntimeOptions {
  /** Current working directory for module and output path resolution. */
  readonly cwd?: string;
  /**
   * Optional build-tooling module loader override for tests and editor integrations.
   * Supplying it keeps application evaluation in the caller process and uses the returned
   * namespaces for TypeScript and native modules; omitting it uses isolated generation children.
   */
  readonly loadReactTypegenModules?: (cwd: string) => Promise<ReactTypegenModules>;
  /** Custom stream for error output. */
  readonly stderr?: CliStream;
  /** Custom stream for standard output. */
  readonly stdout?: CliStream;
}

function reportCheckResult(
  check: TypegenArtifactCheck,
  outputPath: string,
  stdout: CliStream,
  stderr: CliStream,
): number {
  switch (check.status) {
    case 'UNCHANGED':
      stdout.write(`UNCHANGED ${outputPath}\n`);
      return TYPEGEN_EXIT_CODES.SUCCESS;
    case 'MISSING':
      stderr.write(`MISSING ${outputPath}: run fluo typegen without --check to create the artifact.\n`);
      return TYPEGEN_EXIT_CODES.MISSING;
    case 'STALE':
      stderr.write(`STALE ${outputPath}: generated React page types differ from the authoritative compiled catalog.\n`);
      return TYPEGEN_EXIT_CODES.STALE;
    case 'MALFORMED':
      stderr.write(`MALFORMED ${outputPath}: the target is not a complete React page typegen artifact.\n`);
      return TYPEGEN_EXIT_CODES.MALFORMED;
    case 'UNSUPPORTED_VERSION':
      stderr.write(
        `UNSUPPORTED_VERSION ${outputPath}: artifact version ${String(check.version)} is not supported by this CLI.\n`,
      );
      return TYPEGEN_EXIT_CODES.UNSUPPORTED_VERSION;
    default: {
      const unreachable: never = check;
      throw new TypegenCommandError(`Unexpected typegen check result: ${String(unreachable)}`);
    }
  }
}

/**
 * Generates, checks, or watches one application-owned React page type artifact.
 *
 * @param argv Command arguments after `typegen`.
 * @param runtime Runtime overrides for module loading and output streams.
 * @returns Process-style command exit code.
 */
export async function runTypegenCommand(
  argv: readonly string[],
  runtime: TypegenCommandRuntimeOptions = {},
): Promise<number> {
  const cwd = runtime.cwd ?? process.cwd();
  const stdout = runtime.stdout ?? process.stdout;
  const stderr = runtime.stderr ?? process.stderr;

  try {
    if (argv.some((argument) => argument === '--help' || argument === '-h')) {
      stdout.write(`${typegenUsage()}\n`);
      return 0;
    }

    const parsed = parseTypegenArgs(argv);
    const modulePath = resolve(cwd, parsed.modulePath);
    const outputPath = resolve(cwd, parsed.outputPath);
    await assertOutputDoesNotAliasModule(modulePath, outputPath);
    const customModules = runtime.loadReactTypegenModules?.(cwd);
    const generateSource = async () =>
      customModules === undefined
        ? runTypegenGenerationProcess({
            cwd,
            exportName: parsed.exportName,
            modulePath: parsed.modulePath,
            outputPath: parsed.outputPath,
            optionsExport: parsed.optionsExport,
            tsconfigPath: parsed.tsconfigPath,
          })
        : createTypegenSource({ cwd, modules: await customModules, parsed });
    if (parsed.watch) {
      const modulePath = resolve(cwd, parsed.modulePath);
      const projectTypes =
        customModules === undefined ||
        typeof Reflect.get((await customModules).typegen, 'createHttpTypeProjection') === 'function';
      const tsconfigPath =
        !projectTypes || !/\.(?:ts|tsx|mts|cts)$/u.test(modulePath)
          ? undefined
          : parsed.tsconfigPath === undefined
            ? findTypegenTsconfig(modulePath)
            : resolve(cwd, parsed.tsconfigPath);
      return await runTypegenWatch({
        async commit(source, signal) {
          const action = await writeTypegenArtifact(outputPath, source, undefined, signal);
          stdout.write(`${action} ${outputPath}\n`);
        },
        modulePath,
        onError(error) {
          stderr.write(`ERROR ${outputPath}: ${error instanceof Error ? error.message : String(error)}\n`);
        },
        onReady(watchRoot) {
          stdout.write(`WATCHING ${watchRoot}\n`);
        },
        outputPath,
        watchRoot: tsconfigPath === undefined ? undefined : dirname(tsconfigPath),
        refreshWatchInputs:
          tsconfigPath === undefined
            ? undefined
            : () => {
                const snapshot = TypegenCompiler.create({ cwd, modulePath, tsconfigPath, artifactPath: outputPath });
                return [...snapshot.configurationFiles.keys(), ...snapshot.sources.keys()];
              },
        startGeneration:
          customModules === undefined
            ? () =>
                startTypegenGenerationProcess({
                  cwd,
                  exportName: parsed.exportName,
                  modulePath: parsed.modulePath,
                  outputPath: parsed.outputPath,
                  optionsExport: parsed.optionsExport,
                  tsconfigPath: parsed.tsconfigPath,
                })
            : () => {
                let cancelled = false;
                const result = generateSource().then((source) => {
                  if (cancelled) {
                    throw new TypegenCommandError('Typegen generation was cancelled.');
                  }
                  return source;
                });
                return {
                  cancel() {
                    if (cancelled) {
                      return;
                    }
                    cancelled = true;
                  },
                  result,
                };
              },
      });
    }

    const source = await generateSource();
    if (parsed.check) {
      const modules = customModules === undefined ? await loadReactTypegenModules(cwd) : await customModules;
      const check = await checkTypegenArtifact(outputPath, source, (existingSource) =>
        inspectReactTypegenArtifact(modules, existingSource),
      );
      return reportCheckResult(check, outputPath, stdout, stderr);
    }
    const action = await writeTypegenArtifact(outputPath, source);
    stdout.write(`${action} ${outputPath}\n`);
    return TYPEGEN_EXIT_CODES.SUCCESS;
  } catch (error: unknown) {
    stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return TYPEGEN_EXIT_CODES.ERROR;
  }
}
