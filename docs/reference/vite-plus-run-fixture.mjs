export const output = 'out/routes.json';
export const routeEnv = 'FLUO_RUN_PROBE_ROUTE';
export const trackedFiles = [
  'inspect.mjs',
  'app.mjs',
  'route.config.json',
  'vite.config.mjs',
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'packages/routes/package.json',
  'packages/routes/index.mjs',
];
export const baseline = { source: 'source', config: 'config', environment: 'env', dependency: 'dep', fails: false };
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export function writeFixture(put, { cli, pnpm }) {
  put(
    'package.json',
    json({
      name: 'fluo-vp-run-probe',
      private: true,
      type: 'module',
      packageManager: `pnpm@${pnpm}`,
      dependencies: { '@probe/routes': 'workspace:*' },
      devDependencies: { 'vite-plus': '1.12.0' },
    }),
  );
  put('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  put(
    'packages/routes/package.json',
    json({ name: '@probe/routes', version: '1.0.0', type: 'module', exports: './index.mjs' }),
  );
  const cache = { input: trackedFiles, output: [output], remote: false };
  const command = 'node inspect.mjs';
  put(
    'vite.config.mjs',
    `export default ${json({
      run: {
        cache: { tasks: true, scripts: false },
        tasks: {
          'inspect-routes': { command, cache: { ...cache, env: [routeEnv] } },
          'inspect-omitted-env': { command, cache: { ...cache, untrackedEnv: [routeEnv] } },
        },
      },
    })}`,
  );
  put(
    'inspect.mjs',
    `import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const result = spawnSync(process.execPath, [
  ${JSON.stringify(cli)}, '--no-update-check', 'inspect', 'app.mjs', '--json',
], { encoding: 'utf8' });
if (result.error) throw result.error;
process.stderr.write(result.stderr);
if (result.status !== 0) process.exit(result.status ?? 1);
const { routes } = JSON.parse(result.stdout);
mkdirSync('out', { recursive: true });
writeFileSync('${output}', JSON.stringify(routes, null, 2) + '\\n');
`,
  );
}

export function writeInputs(put, lock, inputs) {
  put(
    'app.mjs',
    `import { Controller, Get } from '@fluojs/http';
import { defineModule } from '@fluojs/runtime';
import { readFileSync } from 'node:fs';
import { suffix } from '@probe/routes';

${inputs.fails ? "throw new Error('issue-4801 controlled application import failure');\n" : ''}
const { segment } = JSON.parse(readFileSync(new URL('./route.config.json', import.meta.url)));
class ProbeController {
  get() { return 'ok'; }
}
Get()(ProbeController.prototype, 'get');
Controller('/${inputs.source}/' + segment + '/' + process.env.${routeEnv} + '/' + suffix)(ProbeController);
export class AppModule {}
defineModule(AppModule, { controllers: [ProbeController] });
`,
  );
  put('route.config.json', json({ segment: inputs.config }));
  put('packages/routes/index.mjs', `export const suffix = '${inputs.dependency}';\n`);
  put('pnpm-lock.yaml', inputs.lockChange ? `${lock}\n# issue-4801: lockfile bytes only\n` : lock);
}
