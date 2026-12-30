import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const directories = [
  'packages',
  'integration-apps',
  'tooling/babel',
  'tooling/benchmarks',
  'tooling/ci',
  'tooling/docs',
  'tooling/governance',
  'tooling/testing',
];
const extensions = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'jsx', 'tsx', 'css'];
const files = [
  'package.json',
  '.oxfmtrc.json',
  'tooling/scripts/clean-dist.mjs',
  'tooling/scripts/run-workspace-build-closure.mjs',
  'tooling/scripts/run-workspace-script.mjs',
];

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const require = createRequire(import.meta.url);
const oxfmt = resolve(dirname(require.resolve('oxfmt/package.json')), 'bin/oxfmt');
const mode = process.argv[2];
if (!['--write', '--check'].includes(mode) || process.argv.length !== 3) {
  throw new TypeError('Usage: node tooling/ci/format.mjs --write|--check');
}

function run(paths) {
  const result = spawnSync(
    process.execPath,
    [oxfmt, mode, '--config', '.oxfmtrc.json', '--no-error-on-unmatched-pattern', '--', ...paths],
    { cwd: root, stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Oxfmt terminated by ${result.signal}`);
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}

if (existsSync(resolve(root, '.git'))) {
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...directories, ...files],
    { cwd: root, maxBuffer: 16 * 1024 * 1024 },
  );
  const targets = new Set(new TextDecoder('utf-8', { fatal: true }).decode(listed).split('\0'));
  // Bound each invocation independently of workspace size, including Windows' argument limit.
  const limit = process.platform === 'win32' ? 16_000 : 96_000;
  let batch = [];
  let size = 0;
  for (const path of targets) {
    if (
      !files.includes(path) &&
      !(
        directories.some((directory) => path.startsWith(`${directory}/`)) &&
        (path.endsWith('/package.json') || extensions.includes(path.slice(path.lastIndexOf('.') + 1)))
      )
    ) {
      continue;
    }
    const absolute = resolve(root, path);
    try {
      if (!lstatSync(absolute, { throwIfNoEntry: false })?.isFile() || realpathSync(absolute) !== absolute) continue;
    } catch (error) {
      if (error.code === 'ENOTDIR') continue; // A tracked ancestor directory was replaced by a file.
      throw error;
    }
    const length = Math.max(Buffer.byteLength(path), path.length * 2) + 3;
    if (size + length > limit && batch.length > 0) {
      run(batch);
      batch = [];
      size = 0;
    }
    batch.push(path);
    size += length;
  }
  if (batch.length > 0) run(batch);
} else {
  // Source archives have no index. Oxfmt walks only these globs and honors ignore files and the root config.
  run([
    ...files,
    ...directories.flatMap((directory) => [
      `${directory}/**/*.{${extensions.join(',')}}`,
      `${directory}/**/package.json`,
    ]),
  ]);
}
