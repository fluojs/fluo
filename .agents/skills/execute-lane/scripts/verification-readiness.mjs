import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { reactTypegenCommands } from '../../../../tooling/ci/prepare-react-typegen.mjs';

// Re-check in the consumer's checkout, not in the controller process cwd.
// No dependency installation, writes to generated files or release authority.
export function checkInputs(cwd, paths, head, { nodeSuite = false } = {}) {
  cwd = realpathSync(cwd);
  const checks = [];
  const probe = (label, argv, directory = cwd) => {
    const result = spawnSync(argv[0], argv.slice(1), { cwd: directory, encoding: 'utf8', timeout: 60000,
      env: { ...process.env, COREPACK_ENABLE_NETWORK: '0', npm_config_offline: 'true' } });
    const row = { label, argv, cwd: directory, status: result.status, signal: result.signal,
      stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error?.message };
    checks.push(row);
    return row;
  };
  const report = () => ({ head, checks, status: checks.every(row => row.status === 0) ? 'prepared' : 'input-preparation' });
  const revision = probe('checkout', ['git', 'rev-parse', '--show-toplevel', 'HEAD']);
  if (!/^[a-f0-9]{40}$/u.test(head) || revision.stdout.trimEnd() !== [cwd, head].join('\n')) {
    return { ...report(), status: 'input-preparation', reason: 'checkout or HEAD mismatch' };
  }
  const tools = probe('toolchain', [process.execPath, fileURLToPath(new URL('./toolchain-preflight.mjs', import.meta.url)),
    '--node-version', process.versions.node, '--focused']);
  if (tools.status !== 0) return report();
  const packages = new Set();
  for (const path of paths) {
    const owner = /^packages\/([a-z0-9][a-z0-9-]*)\//u.exec(path)?.[1];
    if (owner) packages.add(owner);
  }
  if (paths.some(path => /^packages\/[^/]+\/(?:README(?:\.ko)?\.md|package\.json|src\/)/u.test(path))) {
    probe('pack executable', ['npm', '--version']);
  }
  for (const name of packages) {
    const dir = join(cwd, 'packages', name);
    if (!existsSync(join(dir, 'package.json'))) continue;
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (manifest.private || !manifest.types) continue;
    const types = resolve(dir, manifest.types);
    checks.push({ label: 'declaration', cwd: dir, path: types, status: lstatSync(types, { throwIfNoEntry: false })?.isFile() ? 0 : 1 });
  }
  if (nodeSuite || paths.some(path => /^(?:integration-apps\/react-vite-ssr\/|packages\/(?:cli|react|vite)\/|pnpm-lock\.yaml$)/u.test(path))) {
    const example = join(cwd, 'integration-apps/react-vite-ssr');
    for (const args of reactTypegenCommands(cwd)) {
      probe('generated catalog', [process.execPath, ...args, '--check'], example);
    }
  }
  return report();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkInputs(process.cwd(), readFileSync(0, 'utf8').split('\0').filter(Boolean), process.argv[2],
    { nodeSuite: process.argv.includes('--node-suite') });
  process.stdout.write(JSON.stringify(result) + '\n');
  if (result.status !== 'prepared') process.exitCode = 1;
}
