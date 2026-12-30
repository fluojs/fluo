import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { emittedPackage } from '../../../tooling/testing/emitted-package.mjs';

type ExportTarget = {
  import: string;
  types: string;
};

describe('@fluojs/terminus subpath exports', () => {
  const { directory: packageRoot, consume } = emittedPackage(import.meta.url, '@fluojs/terminus');

  it('keeps the node and redis subpaths aligned with emitted dist artifacts', () => {
    const packageJson = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      exports: Record<string, ExportTarget>;
    };

    expect(packageJson.exports).toMatchObject({
      './node': {
        import: './dist/node.js',
        types: './dist/node.d.ts',
      },
      './redis': {
        import: './dist/redis.js',
        types: './dist/redis.d.ts',
      },
    });
  });

  it('imports emitted node and redis subpaths with their declarations', () => {
    const declarationFixture = join(packageRoot, 'test-fixtures/public-subpaths-import.ts');

    expect(() =>
      consume(() => {
        execFileSync(
          process.execPath,
          [
            '--input-type=module',
            '--eval',
            "const [root, node, redis] = await Promise.all([import('@fluojs/terminus'), import('@fluojs/terminus/node'), import('@fluojs/terminus/redis')]); const exports = [node.MemoryHealthIndicator, node.MemoryHealthIndicator.create, redis.RedisHealthIndicator, redis.RedisHealthIndicator.create, redis.createRedisHealthIndicatorProvider]; if (!exports.every((value) => typeof value === 'function') || 'createHttpHealthIndicatorProvider' in root || 'createMemoryHealthIndicator' in node || 'createMemoryHealthIndicatorProvider' in node || 'createRedisHealthIndicator' in redis) process.exitCode = 1;",
          ],
          { cwd: packageRoot, env: { ...process.env, NODE_PATH: '' } },
        );
        execFileSync(
          'pnpm',
          [
            'exec',
            'tsc',
            '--noEmit',
            '--ignoreConfig',
            '--module',
            'NodeNext',
            '--moduleResolution',
            'NodeNext',
            '--skipLibCheck',
            '--strict',
            '--target',
            'ES2022',
            declarationFixture,
          ],
          { cwd: packageRoot, env: { ...process.env, NODE_PATH: '' } },
        );
      }),
    ).not.toThrow();
  });
});
