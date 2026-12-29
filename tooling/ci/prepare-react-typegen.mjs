import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../', import.meta.url));

export function* reactTypegenCommands(root = repository) {
  for (const [module, tsconfig, output, options] of [
    ['src/app.ts', 'tsconfig.json', 'src/generated/react-pages.ts', ['--options', 'applicationOptions']],
    [
      'tests/typegen-fixture/app.module.ts',
      'tests/typegen-fixture/tsconfig.json',
      'tests/typegen-fixture/generated/react-pages.ts',
      [],
    ],
  ]) {
    yield [
      resolve(root, 'packages/cli/bin/fluo.mjs'),
      'typegen',
      module,
      '--export',
      'AppModule',
      ...options,
      '--tsconfig',
      tsconfig,
      '--output',
      output,
    ];
  }
}

/** Generate missing example artifacts; preserve every existing artifact and its check result. */
export function prepareReactTypegen(root = repository) {
  const cwd = resolve(root, 'integration-apps/react-vite-ssr');
  const run = (args) => spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
  const missing = [];
  const created = [];
  const fail = (result) => {
    for (const path of created) {
      rmSync(path, { force: true });
    }
    if (result.error) throw result.error;
    if (result.signal) process.kill(process.pid, result.signal);
    return result.status ?? 1;
  };
  const targets = [...reactTypegenCommands(root)];
  for (const args of targets) {
    const check = run([...args, '--check']);
    if (check.status === 2) missing.push(args);
    else if (check.status !== 0) return fail(check);
  }
  for (const args of missing) {
    const path = resolve(cwd, args.at(-1));
    if (existsSync(path)) return fail({ status: 1 });
    created.push(path);
    const generation = run(args);
    if (generation.status !== 0) return fail(generation);
  }
  if (missing.length) {
    for (const args of targets) {
      const check = run([...args, '--check']);
      if (check.status !== 0) return fail(check);
    }
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = prepareReactTypegen();
}
