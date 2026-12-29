// Run in a fresh process before the real CLI loads any project config. Use
// Vitest's own dynamic collector and sequencer, not source-text test counts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, matchesGlob, relative } from 'node:path';
import { buildOutputs, verifyPreparedBuild } from './prepared-build.mjs';

const { files, scope, shard, output } = JSON.parse(readFileSync(0, 'utf8'));
const root = process.cwd();
const local = createRequire(join(root, 'package.json'));
const { createVitest } = await import(local.resolve('vitest/node'));
const manifest = join(root, 'tooling/ci/local-verification-manifest.json');
const test = { include: files };
// An empty process environment alone does not isolate collection: Vite
// otherwise imports project .env files again for the active mode.
const isolated = { envDir: false };
const overrides = { test, ...isolated };
let config = false;
if (scope === 'workspace' && existsSync(manifest)) {
  const { testProjects } = JSON.parse(readFileSync(manifest));
  test.projects = [];
  for (const [name, project] of Object.entries(testProjects)) {
    const include = files.filter(
      (file) =>
        project.include.some((pattern) => matchesGlob(file, pattern)) &&
        !project.exclude.some((pattern) => matchesGlob(file, pattern)),
    );
    // Each project starts its own Vite server. `extends` only inherits the
    // config file, not the inline settings passed to the root server.
    if (include.length) test.projects.push({ extends: true, ...isolated, test: { name, include } });
  }
  delete test.include;
  if (existsSync('tooling/vitest/src/index.ts')) config = join(root, 'tooling/ci/verification-vitest.config.mjs');
} else if (scope !== 'workspace' && scope !== 'typegen') {
  const { fluoDecoratorsPlugin } = await import(join(root, 'node_modules/@fluojs/vite/dist/index.js'));
  const react = scope === 'packed' || scope.startsWith('starter-react-vite-ssr');
  overrides.plugins = [
    fluoDecoratorsPlugin({
      sourceMaps: true,
      transformBoundary: 'test',
      ...(react ? { babelConfigFile: join(root, 'babel.config.cjs') } : {}),
    }),
  ];
  if (react) overrides.define = { __FLUO_RELIABILITY_TEST__: 'false' };
  test.setupFiles = ['@fluojs/core/metadata-preload'];
}

const ctx = await createVitest('test', { config, shard, watch: false, maxWorkers: 1, cache: false }, overrides);
try {
  // Modules can read emitted declarations at registration time. Use the
  // authenticated Linux mount, or inventory already-built local outputs as
  // packages-global-setup does. Collection must not launch another build.
  if (
    config &&
    test.projects.some((project) => project.test.name === 'packages') &&
    !verifyPreparedBuild(root, process.env.FLUO_VERIFIED_BUILD)
  ) {
    ctx.provide('fluoPackageOutputs', buildOutputs(root));
  }
  const { testModules, unhandledErrors } = await ctx.collect();
  for (const module of testModules) unhandledErrors.push(...module.errors());
  if (unhandledErrors.length) throw new AggregateError(unhandledErrors, 'Vitest selection errors');
  const selection = testModules.flatMap((module) =>
    [...module.children.allTests()].map((item) => [relative(root, module.moduleId), item.id, item.fullName]),
  );
  writeFileSync(output, JSON.stringify(selection), { flag: 'wx' });
} finally {
  await ctx.close();
}
