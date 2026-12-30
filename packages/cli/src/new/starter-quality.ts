import type { BootstrapOptions } from './types.js';

const outputPaths = [
  'node_modules',
  'dist',
  'coverage',
  '.fluo',
  '.fluo-ci',
  '.wrangler',
  'playwright-report',
  'test-results',
];
const reactTypegenPath = 'src/generated/react-pages.ts';

/**
 * Select Oxlint and Oxfmt for the starter, enabling each tool unless explicitly disabled.
 *
 * @param options The starter variant and independent lint and format selections.
 * @returns The enabled tools with pinned versions, configuration files, and package scripts.
 */
export function selectStarterQualityTools(options: Pick<BootstrapOptions, 'lint' | 'format' | 'starter'>) {
  const ignorePatterns = options.starter === 'react-vite-ssr' ? [...outputPaths, reactTypegenPath] : outputPaths;
  const tools = [];

  if (options.lint !== false) {
    tools.push({
      name: 'oxlint',
      version: '1.100.0',
      file: {
        path: '.oxlintrc.json',
        content: {
          $schema: './node_modules/oxlint/configuration_schema.json',
          ignorePatterns,
        },
      },
      scripts: { lint: 'oxlint --deny-warnings', 'lint:fix': 'oxlint --deny-warnings --fix' },
    });
  }

  if (options.format !== false) {
    tools.push({
      name: 'oxfmt',
      version: '0.45.0',
      file: {
        path: '.oxfmtrc.json',
        content: {
          $schema: './node_modules/oxfmt/configuration_schema.json',
          printWidth: 120,
          singleQuote: true,
          jsxSingleQuote: true,
          sortImports: false,
          sortPackageJson: false,
          embeddedLanguageFormatting: 'off',
          ignorePatterns: [
            ...ignorePatterns,
            'package-lock.json',
            'pnpm-lock.yaml',
            'yarn.lock',
            'bun.lock',
            '.pnp.*',
            '.yarn',
          ],
        },
      },
      scripts: { format: 'oxfmt --write', 'format:check': 'oxfmt --check' },
    });
  }

  return tools;
}
