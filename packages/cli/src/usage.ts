import { renderAliasList, renderHelpTable } from './help.js';

type CommandOptionHelpEntry = {
  aliases: string[];
  description: string;
  option: string;
};

const NEW_OPTION_HELP: CommandOptionHelpEntry[] = [
  {
    aliases: [],
    description: 'Select a named starter (standard backend or the React SSR + Vite application).',
    option: '--starter <standard|react-vite-ssr>',
  },
  {
    aliases: [],
    description: 'Provide the project name without using the positional argument.',
    option: '--name <project-name>',
  },
  {
    aliases: [],
    description:
      'Select the scaffold shape explicitly (application for HTTP, microservice for the transport-driven starter path, mixed for the API + microservice starter).',
    option: '--shape <application|microservice|mixed>',
  },
  {
    aliases: [],
    description:
      'Select the transport path explicitly (http for applications, tcp for the runnable microservice starter, plus shipped microservice starter transports).',
    option: '--transport <http|tcp|redis-streams|nats|kafka|rabbitmq|mqtt|grpc>',
  },
  {
    aliases: [],
    description:
      'Select the runtime explicitly (node, bun, or cloudflare-workers for application starters; node for microservice and mixed starters).',
    option: '--runtime <node|bun|cloudflare-workers>',
  },
  {
    aliases: [],
    description:
      'Select the platform adapter explicitly (fastify, express, or nodejs on node; bun/cloudflare-workers on their native runtimes; none for microservices).',
    option: '--platform <fastify|express|nodejs|bun|cloudflare-workers|none>',
  },
  {
    aliases: [],
    description: 'Select the starter tooling preset explicitly (currently only standard).',
    option: '--tooling <standard>',
  },
  {
    aliases: [],
    description: 'Select the starter topology mode explicitly (currently only single-package).',
    option: '--topology <single-package>',
  },
  {
    aliases: [],
    description: 'Choose which package manager installs the starter dependencies.',
    option: '--package-manager <pnpm|npm|yarn|bun>',
  },
  {
    aliases: [],
    description: 'Write the new app to a custom target directory (always overrides positional name path).',
    option: '--target-directory <path>',
  },
  {
    aliases: [],
    description: 'Overwrite files in a non-empty target directory without prompting.',
    option: '--force',
  },
  {
    aliases: [],
    description: 'Install starter dependencies after writing files.',
    option: '--install',
  },
  {
    aliases: [],
    description: 'Skip starter dependency installation.',
    option: '--no-install',
  },
  {
    aliases: [],
    description: 'Omit Oxlint, its configuration, and its lint scripts from the starter.',
    option: '--no-lint',
  },
  {
    aliases: [],
    description: 'Omit Oxfmt, its configuration, and its format scripts from the starter.',
    option: '--no-format',
  },
  {
    aliases: [],
    description: 'Initialize a git repository in the generated starter.',
    option: '--git',
  },
  {
    aliases: [],
    description: 'Skip git repository initialization in the generated starter.',
    option: '--no-git',
  },
  {
    aliases: [],
    description:
      'Preview the resolved scaffold plan without writing files, installing dependencies, or initializing git.',
    option: '--dry-run',
  },
  {
    aliases: ['-h'],
    description: 'Show help for the new command.',
    option: '--help',
  },
];

const INSPECT_OPTION_HELP: CommandOptionHelpEntry[] = [
  {
    aliases: [],
    description:
      'Emit the runtime platform snapshot/diagnostics payload as JSON (default when no output mode is selected).',
    option: '--json',
  },
  {
    aliases: [],
    description: 'Select JSON output explicitly; equivalent to --json.',
    option: '--format <json>',
  },
  {
    aliases: [],
    description: 'Emit a Mermaid graph through the optional @fluojs/studio rendering contract.',
    option: '--mermaid',
  },
  {
    aliases: [],
    description: 'Include bootstrap timing diagnostics next to JSON inspect output.',
    option: '--timing',
  },
  {
    aliases: [],
    description: 'Emit a CI-friendly JSON report with summary, snapshot, diagnostics, and timing.',
    option: '--report',
  },
  {
    aliases: [],
    description: 'Write the selected inspect payload to a file instead of stdout.',
    option: '--output <path>',
  },
  {
    aliases: [],
    description: 'Select the exported module symbol name (default: AppModule).',
    option: '--export <name>',
  },
  {
    aliases: [],
    description: 'Select the application TypeScript configuration and its source/type-only dependency graph.',
    option: '--tsconfig <path>',
  },
  {
    aliases: [],
    description: 'Select actual application bootstrap options exported from the module namespace.',
    option: '--options <name>',
  },
  {
    aliases: ['-h'],
    description: 'Show help for the inspect command.',
    option: '--help',
  },
];

const TYPEGEN_OPTION_HELP: CommandOptionHelpEntry[] = [
  {
    aliases: [],
    description: 'Check that the target exactly matches the compiled React page catalog without writing it.',
    option: '--check',
  },
  {
    aliases: [],
    description: 'Write the generated React page route types to this file.',
    option: '--output <path>',
  },
  {
    aliases: [],
    description: 'Select the exported module symbol name (default: AppModule).',
    option: '--export <name>',
  },
  {
    aliases: [],
    description: 'Regenerate after coalesced application source, type-only dependency, or configuration changes.',
    option: '--watch',
  },
  {
    aliases: ['-h'],
    description: 'Show help for the typegen command.',
    option: '--help',
  },
];

/**
 * Renders CLI help text for `fluo new` without importing the scaffold implementation.
 *
 * @returns Stable help output for the scaffolding command.
 */
export function newUsage(): string {
  return [
    'Usage: fluo new|create [project-name] [options]',
    'Node.js ^24.11.0 || ^26.0.0 (development: 26.10.0) for the CLI, Node apps and local Workers tools.',
    'Bun and deployed Workers use their native runtimes.',
    '',
    'Options',
    renderHelpTable(NEW_OPTION_HELP, [
      {
        header: 'Option',
        render: (entry) => entry.option,
      },
      {
        header: 'Aliases',
        render: (entry) => renderAliasList(entry.aliases),
      },
      {
        header: 'Description',
        render: (entry) => entry.description,
      },
    ]),
    '',
    'Next steps:',
    '  cd <app-name>',
    '  pnpm dev  # runs fluo dev from the generated package.json script',
    '',
    'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/quick-start.md',
  ].join('\n');
}

/**
 * Returns the usage information string for the inspect command without importing runtime inspection logic.
 *
 * @returns Formatted help text including usage and options.
 */
export function inspectUsage(): string {
  return [
    'Usage: fluo inspect <module-path> [options]',
    '',
    'Options',
    renderHelpTable(INSPECT_OPTION_HELP, [
      { header: 'Option', render: (entry) => entry.option },
      { header: 'Aliases', render: (entry) => renderAliasList(entry.aliases) },
      { header: 'Description', render: (entry) => entry.description },
    ]),
    '',
    'Docs: https://github.com/fluojs/fluo/tree/main/docs/getting-started/quick-start.md',
  ].join('\n');
}

/**
 * Returns the usage information string for React page type generation.
 *
 * @returns Formatted help text including required output and optional export arguments.
 */
export function typegenUsage(): string {
  return [
    'Usage: fluo typegen <module-path> --output <path> [options]',
    '',
    'Options',
    renderHelpTable(TYPEGEN_OPTION_HELP, [
      { header: 'Option', render: (entry) => entry.option },
      { header: 'Aliases', render: (entry) => renderAliasList(entry.aliases) },
      { header: 'Description', render: (entry) => entry.description },
    ]),
    '',
    'Docs: https://github.com/fluojs/fluo/tree/main/packages/react#path-only-page-type-generation',
  ].join('\n');
}

/**
 * Renders help for running tests from the project root.
 *
 * @returns Formatted help for the local Vitest command.
 */
export function testUsage(): string {
  return [
    'Usage: fluo test [Vitest arguments]',
    '',
    'Runs Vitest declared in the nearest package.json once, from that project root.',
    'Install the project dev dependencies first; no global Vitest or download is used.',
    '',
    'Examples:',
    '  fluo test src/greeting',
    '  fluo test -t GreetingService',
    '  fluo test --watch',
    '  fluo test --coverage',
    '',
    'Vitest reads the project configuration and controls test selection and exit status.',
  ].join('\n');
}
