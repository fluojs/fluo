import { resolve } from 'node:path';

import { denoSupportEndedMessage, RETIRED_DENO_RUNTIME } from '../deno-support.js';
import { installDependencies } from '../new/install.js';
import { type BootstrapPrompter, collectBootstrapAnswers } from '../new/prompt.js';
import { resolveBootstrapPlan } from '../new/resolver.js';
import { scaffoldBootstrapApp } from '../new/scaffold.js';
import {
  SUPPORTED_BOOTSTRAP_PLATFORMS,
  SUPPORTED_BOOTSTRAP_RUNTIMES,
  SUPPORTED_BOOTSTRAP_SHAPES,
  SUPPORTED_BOOTSTRAP_STARTERS,
  SUPPORTED_BOOTSTRAP_TOOLING_PRESETS,
  SUPPORTED_BOOTSTRAP_TOPOLOGY_MODES,
  SUPPORTED_BOOTSTRAP_TRANSPORTS,
} from '../new/starter-profiles.js';
import { selectStarterQualityTools } from '../new/starter-quality.js';
import type { BootstrapAnswers, BootstrapOptions, NewCommandOptions } from '../new/types.js';
import { isCliPromptCancelledError } from '../prompt-cancel.js';
import { newUsage } from '../usage.js';

type CliStream = {
  write(message: string): unknown;
};

type ClackSpinner = ReturnType<typeof import('@clack/prompts').spinner>;

function shouldUseInteractiveShell(runtime: NewCommandRuntimeOptions): boolean {
  return (
    runtime.prompt === undefined &&
    runtime.stdout === undefined &&
    runtime.stderr === undefined &&
    (runtime.interactive ?? true) &&
    Boolean(runtime.stdin?.isTTY ?? process.stdin.isTTY)
  );
}

function extractDependencyInstallationOutput(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('output' in error)) {
    return undefined;
  }

  const output = error.output;
  return typeof output === 'string' && output.trim().length > 0 ? output : undefined;
}

function isHelpFlag(value: string | undefined): boolean {
  return value === '--help' || value === '-h';
}

function invocationVersion(manager: BootstrapAnswers['packageManager'], userAgent?: string): string | undefined {
  if (!userAgent || manager === 'npm' || /[\r\n]/u.test(userAgent)) {
    return undefined;
  }

  const [product] = userAgent.split(' ', 1);
  const prefix = `${manager}/`;
  if (!product?.startsWith(prefix)) {
    return undefined;
  }

  const version = product.slice(prefix.length);
  const parts = version.split('.');
  return parts.length === 3 &&
    parts.every((part) => /^(?:0|[1-9]\d*)$/u.test(part) && Number.isSafeInteger(Number(part)))
    ? version
    : undefined;
}

function readInternalScaffoldOverrides(
  runtime: NewCommandRuntimeOptions,
): Pick<BootstrapOptions, 'dependencySource' | 'repoRoot'> {
  const dependencySource = 'dependencySource' in runtime ? runtime.dependencySource : undefined;
  const repoRoot = 'repoRoot' in runtime ? runtime.repoRoot : undefined;

  return {
    dependencySource: dependencySource === 'local' || dependencySource === 'published' ? dependencySource : undefined,
    repoRoot: typeof repoRoot === 'string' ? repoRoot : undefined,
  };
}

/**
 * Runtime dependency overrides for the programmatic `fluo new` entry point.
 */
export interface NewCommandRuntimeOptions extends NewCommandOptions {
  cwd?: string;
  interactive?: boolean;
  prompt?: BootstrapPrompter;
  stderr?: CliStream;
  stdin?: { isTTY?: boolean };
  stdout?: CliStream;
  userAgent?: string;
}

const SUPPORTED_PACKAGE_MANAGERS = new Set<BootstrapAnswers['packageManager']>(['bun', 'npm', 'pnpm', 'yarn']);
const SUPPORTED_SHAPES = new Set<BootstrapAnswers['shape']>(SUPPORTED_BOOTSTRAP_SHAPES);
const SUPPORTED_STARTERS = new Set<BootstrapAnswers['starter']>(SUPPORTED_BOOTSTRAP_STARTERS);
const SUPPORTED_TRANSPORTS = new Set<BootstrapAnswers['transport']>(SUPPORTED_BOOTSTRAP_TRANSPORTS);
const SUPPORTED_RUNTIMES = new Set<BootstrapAnswers['runtime']>(SUPPORTED_BOOTSTRAP_RUNTIMES);
const SUPPORTED_PLATFORMS = new Set<BootstrapAnswers['platform']>(SUPPORTED_BOOTSTRAP_PLATFORMS);
const SUPPORTED_TOOLING_PRESETS = new Set<BootstrapAnswers['tooling']>(SUPPORTED_BOOTSTRAP_TOOLING_PRESETS);
const SUPPORTED_TOPOLOGY_MODES = new Set<BootstrapAnswers['topology']['mode']>(SUPPORTED_BOOTSTRAP_TOPOLOGY_MODES);

function readOptionValue(
  argv: string[],
  index: number,
  option:
    | '--name'
    | '--package-manager'
    | '--platform'
    | '--runtime'
    | '--shape'
    | '--starter'
    | '--target-directory'
    | '--tooling'
    | '--topology'
    | '--transport',
): string {
  const value = argv[index + 1];

  if (!value || value.startsWith('-')) {
    throw new Error(`Expected ${option} to have a value.`);
  }

  return value;
}

function setBooleanSelection(
  currentValue: boolean | undefined,
  nextValue: boolean,
  positiveFlag: string,
  negativeFlag: string,
): boolean {
  if (currentValue !== undefined) {
    throw new Error(`Duplicate ${nextValue ? positiveFlag : negativeFlag} option.`);
  }

  return nextValue;
}

type ParsedNewArguments = Partial<BootstrapAnswers> &
  Pick<BootstrapOptions, 'force' | 'lint' | 'format'> & {
    dryRun?: boolean;
  };

function parseArgs(argv: string[]): ParsedNewArguments {
  const parsed: ParsedNewArguments = {};
  let hasExplicitTargetDirectory = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    switch (arg) {
      case '--name':
        if (parsed.projectName) {
          throw new Error('Duplicate --name option.');
        }

        parsed.projectName = readOptionValue(argv, index, '--name');
        index += 1;
        break;
      case '--package-manager':
        if (parsed.packageManager) {
          throw new Error('Duplicate --package-manager option.');
        }

        parsed.packageManager = readOptionValue(argv, index, '--package-manager') as BootstrapAnswers['packageManager'];
        if (!SUPPORTED_PACKAGE_MANAGERS.has(parsed.packageManager)) {
          throw new Error(
            `Invalid --package-manager value "${parsed.packageManager}". Use one of: pnpm, npm, yarn, bun.`,
          );
        }
        index += 1;
        break;
      case '--shape':
        if (parsed.shape) {
          throw new Error('Duplicate --shape option.');
        }

        parsed.shape = readOptionValue(argv, index, '--shape') as BootstrapAnswers['shape'];
        if (!SUPPORTED_SHAPES.has(parsed.shape)) {
          throw new Error(`Invalid --shape value "${parsed.shape}". Use one of: application, microservice, mixed.`);
        }
        index += 1;
        break;
      case '--starter':
        if (parsed.starter) {
          throw new Error('Duplicate --starter option.');
        }

        parsed.starter = readOptionValue(argv, index, '--starter') as BootstrapAnswers['starter'];
        if (!SUPPORTED_STARTERS.has(parsed.starter)) {
          throw new Error(`Invalid --starter value "${parsed.starter}". Use one of: standard, react-vite-ssr.`);
        }
        index += 1;
        break;
      case '--transport':
        if (parsed.transport) {
          throw new Error('Duplicate --transport option.');
        }

        parsed.transport = readOptionValue(argv, index, '--transport') as BootstrapAnswers['transport'];
        if (!SUPPORTED_TRANSPORTS.has(parsed.transport)) {
          throw new Error(
            'Invalid --transport value "' +
              parsed.transport +
              '". Use one of: ' +
              'http, tcp, redis-streams, nats, kafka, rabbitmq, mqtt, grpc.',
          );
        }
        index += 1;
        break;
      case '--runtime':
        if (parsed.runtime) {
          throw new Error('Duplicate --runtime option.');
        }

        parsed.runtime = readOptionValue(argv, index, '--runtime') as BootstrapAnswers['runtime'];
        if (parsed.runtime === RETIRED_DENO_RUNTIME) {
          throw new Error(denoSupportEndedMessage('--runtime deno'));
        }

        if (!SUPPORTED_RUNTIMES.has(parsed.runtime)) {
          throw new Error(`Invalid --runtime value "${parsed.runtime}". Use one of: bun, cloudflare-workers, node.`);
        }
        index += 1;
        break;
      case '--platform':
        if (parsed.platform) {
          throw new Error('Duplicate --platform option.');
        }

        parsed.platform = readOptionValue(argv, index, '--platform') as BootstrapAnswers['platform'];
        if (parsed.platform === RETIRED_DENO_RUNTIME) {
          throw new Error(denoSupportEndedMessage('--platform deno'));
        }

        if (!SUPPORTED_PLATFORMS.has(parsed.platform)) {
          throw new Error(
            `Invalid --platform value "${parsed.platform}". Use one of: bun, cloudflare-workers, fastify, express, nodejs, none.`,
          );
        }
        index += 1;
        break;
      case '--tooling':
        if (parsed.tooling) {
          throw new Error('Duplicate --tooling option.');
        }

        parsed.tooling = readOptionValue(argv, index, '--tooling') as BootstrapAnswers['tooling'];
        if (!SUPPORTED_TOOLING_PRESETS.has(parsed.tooling)) {
          throw new Error(`Invalid --tooling value "${parsed.tooling}". Use: standard.`);
        }
        index += 1;
        break;
      case '--topology': {
        const topologyMode = readOptionValue(argv, index, '--topology') as BootstrapAnswers['topology']['mode'];

        if (parsed.topology) {
          throw new Error('Duplicate --topology option.');
        }

        if (!SUPPORTED_TOPOLOGY_MODES.has(topologyMode)) {
          throw new Error(`Invalid --topology value "${topologyMode}". Use: single-package.`);
        }

        parsed.topology = {
          deferred: true,
          mode: topologyMode,
        };
        index += 1;
        break;
      }
      case '--target-directory':
        if (hasExplicitTargetDirectory) {
          throw new Error('Duplicate --target-directory option.');
        }

        parsed.targetDirectory = readOptionValue(argv, index, '--target-directory');
        hasExplicitTargetDirectory = true;
        index += 1;
        break;
      case '--force':
        parsed.force = true;
        break;
      case '--dry-run':
        parsed.dryRun = true;
        break;
      case '--install':
        parsed.installDependencies = setBooleanSelection(parsed.installDependencies, true, '--install', '--no-install');
        break;
      case '--no-install':
        parsed.installDependencies = setBooleanSelection(
          parsed.installDependencies,
          false,
          '--install',
          '--no-install',
        );
        break;
      case '--no-lint':
        parsed.lint = setBooleanSelection(parsed.lint, false, '--lint', '--no-lint');
        break;
      case '--no-format':
        parsed.format = setBooleanSelection(parsed.format, false, '--format', '--no-format');
        break;
      case '--git':
        parsed.initializeGit = setBooleanSelection(parsed.initializeGit, true, '--git', '--no-git');
        break;
      case '--no-git':
        parsed.initializeGit = setBooleanSelection(parsed.initializeGit, false, '--git', '--no-git');
        break;
      default:
        if (arg.startsWith('-')) {
          throw new Error(`Unknown option for new command: ${arg}`);
        }

        if (parsed.projectName) {
          throw new Error(`Unexpected positional argument: ${arg}`);
        }

        parsed.projectName = arg;
        if (!hasExplicitTargetDirectory) {
          parsed.targetDirectory = `./${arg}`;
        }
        break;
    }
  }

  return parsed;
}

function renderDependencyList(dependencies: readonly string[]): string {
  return dependencies.length > 0 ? dependencies.join(', ') : '(none)';
}

function renderScaffoldPlanPreview(
  answers: BootstrapAnswers,
  resolvedTargetDirectory: string,
  selection: Pick<BootstrapOptions, 'lint' | 'format'>,
): string {
  const bootstrapPlan = resolveBootstrapPlan(answers);
  const tools = selectStarterQualityTools({ starter: answers.starter, ...selection });

  return [
    'fluo new scaffold plan',
    '',
    `Project name: ${answers.projectName}`,
    `Target directory: ${answers.targetDirectory}`,
    `Resolved target: ${resolvedTargetDirectory}`,
    `Starter: ${answers.starter}`,
    `Shape: ${answers.shape}`,
    `Runtime: ${answers.runtime}`,
    `Platform: ${answers.platform}`,
    `Transport: ${answers.transport}`,
    `Tooling preset: ${answers.tooling}`,
    `Topology: ${answers.topology.mode}${answers.topology.deferred ? ' (deferred)' : ''}`,
    `Starter recipe: ${bootstrapPlan.profile.id}`,
    `Emitter: ${bootstrapPlan.emitter.type}`,
    `Package manager: ${answers.packageManager}`,
    `Install dependencies: ${answers.installDependencies ? 'yes' : 'no'}`,
    `Initialize git: ${answers.initializeGit ? 'yes' : 'no'}`,
    '',
    'Dependencies:',
    `  runtime: ${renderDependencyList(bootstrapPlan.dependencies.dependencies)}`,
    `  dev: ${renderDependencyList(bootstrapPlan.dependencies.devDependencies)}`,
    '',
    `Quality tools: ${renderDependencyList(tools.map(({ name, version }) => `${name}@${version}`))}`,
    `Quality configs: ${renderDependencyList(tools.map(({ file }) => file.path))}`,
    'Quality scripts:',
    ...(tools.length === 0
      ? ['  (none)']
      : tools.flatMap(({ scripts }) => Object.entries(scripts).map(([name, command]) => `  ${name}: ${command}`))),
    '',
    'Side effects: none. Preview mode does not create files, install dependencies, or initialize git.',
  ].join('\n');
}

/**
 * Executes `fluo new` with parsed arguments and scaffold options.
 *
 * @example
 * ```ts
 * import { runNewCommand } from '@fluojs/cli';
 *
 * const exitCode = await runNewCommand(['starter-app', '--package-manager', 'pnpm'], {
 *   cwd: '/workspace',
 *   skipInstall: true,
 * });
 * ```
 *
 * @param argv Command arguments after the `new` or `create` token.
 * @param runtime Optional runtime overrides for prompt resolution, stream output, and scaffold execution.
 * @returns `0` when scaffolding succeeds, otherwise `1` after reporting the failure to `stderr`.
 */
export async function runNewCommand(
  argv: string[],
  runtime: NewCommandRuntimeOptions & { env?: NodeJS.ProcessEnv } = {},
): Promise<number> {
  const stdout = runtime.stdout ?? process.stdout;
  const stderr = runtime.stderr ?? process.stderr;

  try {
    if (argv.some(isHelpFlag)) {
      stdout.write(`${newUsage()}\n`);
      return 0;
    }

    const parsed = parseArgs(argv);
    if (runtime.skipInstall === true && (parsed.installDependencies === true || runtime.installDependencies === true)) {
      throw new Error('Cannot request dependency installation when skipInstall is true.');
    }

    const partialAnswers = {
      ...parsed,
      initializeGit: parsed.initializeGit ?? runtime.initializeGit,
      installDependencies:
        parsed.installDependencies ?? runtime.installDependencies ?? (runtime.skipInstall === true ? false : undefined),
    };

    if (
      !partialAnswers.projectName &&
      !(runtime.interactive ?? runtime.prompt ?? runtime.stdin?.isTTY ?? process.stdin.isTTY)
    ) {
      throw new Error(newUsage());
    }

    let usedInteractivePrompt = false;
    const answers = await collectBootstrapAnswers(partialAnswers, runtime.cwd ?? process.cwd(), runtime.userAgent, {
      interactive: runtime.interactive,
      completionMessage: parsed.dryRun ? 'Scaffold plan resolved. No files were written.' : undefined,
      onInteractivePrompt: () => {
        usedInteractivePrompt = true;
      },
      prompt: runtime.prompt,
      stdin: runtime.stdin,
      stdout,
    });
    const targetDirectory = resolve(runtime.cwd ?? process.cwd(), answers.targetDirectory);
    const qualitySelection = { lint: parsed.lint, format: parsed.format };

    if (parsed.dryRun) {
      stdout.write(`${renderScaffoldPlanPreview(answers, targetDirectory, qualitySelection)}\n`);
      return 0;
    }

    const internalScaffoldOverrides = readInternalScaffoldOverrides(runtime);
    const options = {
      ...answers,
      ...qualitySelection,
      dependencySource: internalScaffoldOverrides.dependencySource,
      force: parsed.force ?? runtime.force,
      initializeGit: answers.initializeGit,
      installDependencies: false,
      packageManagerVersion: invocationVersion(
        answers.packageManager,
        runtime.userAgent ?? runtime.env?.npm_config_user_agent,
      ),
      repoRoot: internalScaffoldOverrides.repoRoot,
      skipInstall: true,
      targetDirectory,
    };

    const isInteractiveShell = usedInteractivePrompt && shouldUseInteractiveShell(runtime);
    const clack = isInteractiveShell ? await import('@clack/prompts') : undefined;
    let scaffoldSpinner: ClackSpinner | undefined;

    if (!answers.installDependencies && !isInteractiveShell) {
      stdout.write('Skipping dependency installation.\n');
    }

    if (isInteractiveShell) {
      scaffoldSpinner = clack?.spinner();
      scaffoldSpinner?.start('Scaffolding project files');
    }

    await scaffoldBootstrapApp(options);

    if (scaffoldSpinner) {
      scaffoldSpinner.stop('Project files written');
    }

    if (answers.installDependencies) {
      if (!isInteractiveShell) {
        stdout.write(`Installing dependencies with ${answers.packageManager}...\n`);
        await installDependencies(targetDirectory, answers.packageManager, { stderr });
      } else {
        const installSpinner = clack?.spinner();
        if (!installSpinner) {
          throw new Error('Interactive dependency installation requires @clack/prompts.');
        }
        installSpinner.start(`Installing dependencies with ${answers.packageManager}`);

        try {
          await installDependencies(targetDirectory, answers.packageManager, {
            stderr,
            stdio: 'capture',
          });
          installSpinner.stop('Dependencies installed');
        } catch (error: unknown) {
          installSpinner.error('Dependency installation failed');

          const output = extractDependencyInstallationOutput(error);
          if (output) {
            stderr.write(`\n[fluo] Full installation log:\n${output}${output.endsWith('\n') ? '' : '\n'}`);
          }

          throw error;
        }
      }
    } else if (isInteractiveShell) {
      clack?.log.step('Dependency installation skipped');
    }

    const devCommand =
      answers.packageManager === 'npm'
        ? 'npm run dev'
        : answers.packageManager === 'bun'
          ? 'bun run dev'
          : `${answers.packageManager} dev`;
    const devDescription = 'runs fluo dev';
    stdout.write('Done.\n');
    stdout.write(`Next steps:\n  cd ${answers.targetDirectory}\n  ${devCommand}  # ${devDescription}\n`);
    return 0;
  } catch (error: unknown) {
    if (isCliPromptCancelledError(error)) {
      return 0;
    }

    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`${message}\n`);
    return 1;
  }
}
