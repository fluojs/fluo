import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const vitestEntrypoint = fileURLToPath(new URL('../../../node_modules/vitest/vitest.mjs', import.meta.url));

describe('Vitest global setup', () => {
  it('builds before the worker reads its package and rejects a later edit without rebuilding', () => {
    // Keep workspace resolution without exposing the synthetic test to concurrent Git inventory.
    mkdirSync(join(repoRoot, '.omo'), { recursive: true });
    const fixtureRoot = mkdtempSync(join(repoRoot, '.omo', 'vitest-global-setup-order-'));
    const tracePath = join(fixtureRoot, 'trace.log');
    const setupPath = join(fixtureRoot, 'tooling/vitest/src/packages-global-setup.ts');
    const workerPath = join(fixtureRoot, 'packages/sample/src/worker.test.ts');
    const configPath = join(fixtureRoot, 'vitest.config.mjs');

    try {
      for (const directory of ['tooling/vitest/src', 'tooling/ci', 'tooling/testing', 'tooling/scripts', 'packages/sample/src']) {
        mkdirSync(join(fixtureRoot, directory), { recursive: true });
      }
      for (const path of [
        'tooling/vitest/src/packages-global-setup.ts', 'tooling/ci/prepared-build.mjs', 'tooling/testing/emitted-package.mjs',
        'tooling/scripts/run-workspace-build-closure.mjs', 'tooling/scripts/clean-dist.mjs',
      ]) {
        copyFileSync(join(repoRoot, path), join(fixtureRoot, path));
      }
      writeFileSync(join(fixtureRoot, 'package.json'), JSON.stringify({
        private: true, workspaces: ['packages/*'], scripts: { build: 'node build.mjs' },
      }));
      writeFileSync(join(fixtureRoot, 'packages/sample/package.json'), JSON.stringify({
        name: '@fluojs/sample', main: './dist/index.js', scripts: { build: 'node ../../build.mjs' },
      }));
      writeFileSync(join(fixtureRoot, 'build.mjs'), `
        import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
        mkdirSync('packages/sample/dist', { recursive: true });
        writeFileSync('packages/sample/dist/index.js', 'export default 1');
        appendFileSync('trace.log', 'setup\\n');
      `);
      writeFileSync(
        workerPath,
        [
          "import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';",
          "import { expect, it } from 'vitest';",
          "import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';",
          `it('observes setup artifacts', () => {
            expect(existsSync(${JSON.stringify(tracePath)})).toBe(true);
            const read = () => builtPackage(import.meta.url, '@fluojs/sample');
            const output = read().directory + '/dist/index.js';
            expect(readFileSync(output, 'utf8')).toBe('export default 1');
            appendFileSync(${JSON.stringify(tracePath)}, 'worker\\n');
            writeFileSync(output, 'export default 2');
            expect(read).toThrow(/output changed/);
          });`,
        ].join('\n'),
      );
      writeFileSync(
        configPath,
        [
          "import { defineConfig } from 'vitest/config';",
          `export default defineConfig({ test: { globalSetup: ${JSON.stringify(setupPath)}, include: [${JSON.stringify(workerPath)}] } });`,
        ].join('\n'),
      );

      const result = spawnSync(process.execPath, [vitestEntrypoint, 'run', '--config', configPath], {
        cwd: fixtureRoot,
        env: { ...process.env, FLUO_VERIFIED_BUILD: '' },
        encoding: 'utf8',
        timeout: 60_000,
      });

      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(tracePath, 'utf8')).toBe('setup\nworker\n');
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });
});
