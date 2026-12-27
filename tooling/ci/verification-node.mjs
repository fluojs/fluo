import { existsSync, readFileSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const { testOwners } = JSON.parse(readFileSync(new URL('./local-verification-manifest.json', import.meta.url)));
const owners = {
  'test:node': { key: 'node', cwd: '.', script: 'test:node' },
  'verify:docs': { key: 'docs', cwd: '.', script: 'docs:coverage-check' },
  'test:e2e': { key: 'next', cwd: 'packages/platform-nextjs', script: 'test:e2e' },
  test: { key: 'httpBenchmark', cwd: 'tooling/benchmarks/http-comparison', script: 'test', preload: ['--import', 'tsx'] },
  'test:smoke': { key: 'reactBenchmark', cwd: 'tooling/benchmarks/react-app-comparison', script: 'test', wrapper: 'fixture/run-tests.mjs' },
};
const flags = owner => [...owner.preload ?? [], '--test'];

const scripts = '.agents/skills/execute-lane/scripts/';
const darwinOnly = new Map([
  ['implementation-recovery.test.mjs', /^(?:macOS adoption: |verified adoption: (?:interrupted bind |plain final prose |a replacement cannot |interrupted no-Result ))/u],
  ['verification-concurrency.test.mjs', /^recovery verify: (?:interrupted macOS adoption |paused after a recorded failure )/u],
  ['workflow-preparation.test.mjs', /^checkpoint adoption: settled Node failure -> /u],
]);

export function nodeExclusion({ file, name }) {
  if (file === 'tooling/testing/duplicate-module-safety.test.mjs'
    && name === 'packed runner records distinct artifact paths, topology evidence, and teardown') {
    return 'FLUO_RUN_PACKED_DUPLICATE_MODULE_SAFETY opt-in';
  }
  if (!file.startsWith(scripts)) return;
  const script = file.slice(scripts.length);
  if (script === 'workflow-preparation.test.mjs' && name === 'Linux protected cwd: unrelated service does not block but a protected worktree writer does') {
    return 'FLUO_CWD_CHECK_TEST opt-in';
  }
  if (darwinOnly.get(script)?.test(name)) return 'requires darwin';
}

export function checkExclusions(report) {
  if (report.runner === 'node') {
    const { count, declared, results } = report.groups ?? {};
    const pending = new Set(declared);
    // Exclusions apply to individually identified leaves, never whole
    // groups. A successful summary can still contain todo or skipped suites.
    if (!Array.isArray(declared) || !Array.isArray(results) || pending.size !== count
      || declared.length !== count || results.length !== count || results.some(item =>
        item.status !== 'passed' || !pending.delete(JSON.stringify([item.file, item.id])))) {
      throw new TypeError(`verification execution mismatch: Node suite inventory ${report.taskId}`);
    }
    const { counts, cases } = report;
    const leaves = new Set(report.declared);
    if (!Array.isArray(report.declared) || report.declared.length !== report.count || leaves.size !== report.count
      || cases.length !== report.count || cases.some(item => !leaves.delete(JSON.stringify([item.file, item.id])))) {
      throw new TypeError(`verification execution mismatch: Node case inventory ${report.taskId}`);
    }
    if (counts?.tests !== report.count || counts.suites !== count || counts.failed !== 0 || counts.cancelled !== 0
      || counts.passed !== cases.filter(item => item.status === 'passed').length
      || counts.skipped !== cases.filter(item => item.status === 'skipped').length
      || counts.todo !== cases.filter(item => item.status === 'todo').length
      || counts.tests !== counts.passed + counts.skipped + counts.todo) {
      throw new TypeError(`verification execution mismatch: Node summary ${report.taskId}`);
    }
  }
  for (const item of report.cases) {
    if (item.status === 'todo') throw new TypeError(`verification execution mismatch: todo ${item.file}:${item.name}`);
    if (item.status !== 'skipped') continue;
    const reason = report.runner === 'node' && report.scope === 'root' ? nodeExclusion(item)
      : report.runner === 'vitest' && report.scope === 'workspace'
        && item.file === 'tooling/governance/verify-lane-ledger-identity.test.ts'
        && item.name === 'verify-lane-ledger canonical v1 completion contract > rejects an absolute worktree path rooted under the current linked worktree'
        ? 'requires a linked worktree; running in the primary checkout' : undefined;
    if (!reason || item.reason !== reason) throw new TypeError(`verification execution mismatch: ineligible skip ${item.file}:${item.name}`);
  }
}

// Match the package scripts' ordered pattern groups. Shell expansion sorts
// each glob, not the concatenated command. Never execute this inventory.
export function validateNodeScripts(root, catalog) {
  for (const owner of Object.values(owners)) {
    const manifest = join(root, owner.cwd, 'package.json');
    if (!catalog[owner.key].length || !existsSync(manifest)) continue;
    const { scripts } = JSON.parse(readFileSync(manifest));
    if (!scripts?.[owner.script] && !scripts?.['verify:local']) continue;
    const prefix = owner.wrapper ? [owner.wrapper] : flags(owner);
    const expected = ['node', ...prefix, ...testOwners[owner.key].map(pattern => relative(owner.cwd, pattern))];
    const command = scripts[owner.script]?.split(' && ')[0]?.split(/\s+/u);
    if (!isDeepStrictEqual(command, expected)) throw new TypeError(`${owner.script} file selection differs from ownership`);
  }
}

export function nodeInvocation(command, files, root) {
  if (command.executable === 'node') return { cwd: root, argv: command.argv };
  const name = command.argv.at(-1);
  const owner = owners[name === 'test:verify' ? 'test:node' : name];
  if (!owner) throw new TypeError('unknown Node invocation owner');
  const cwd = join(root, owner.cwd);
  const selected = testOwners[owner.key].flatMap(pattern => files.filter(file => matchesGlob(file, pattern)).sort());
  if (!isDeepStrictEqual(selected.toSorted(), files.toSorted())) throw new TypeError(`Node invocation files: ${name}`);
  return { cwd, argv: [...flags(owner), ...selected.map(file => relative(cwd, join(root, file)))] };
}

export function checkNodeInvocation(record, command, root) {
  const files = [...new Set(record.cases.map(item => item.file))];
  const expected = nodeInvocation(command, files, root);
  if (record.optionsMatch !== true || record.cwd !== expected.cwd || !isDeepStrictEqual(record.argv, expected.argv)
    || !record.argv.includes('--test')
    || record.argv.some(arg => /^--test-(?:only|name-pattern|skip-pattern|shard|rerun-failures)(?:=|$)/u.test(arg))) {
    throw new TypeError(`verification execution mismatch: invocation ${record.taskId}`);
  }
}
