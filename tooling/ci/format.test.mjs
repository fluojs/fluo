import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = new URL('../../', import.meta.url);
const { packageManager, scripts } = JSON.parse(readFileSync(new URL('package.json', source), 'utf8'));
const formatted = 'export const n = 1;\n';
const drift = 'export const n=1\n';

for (const git of [true, false]) {
  test(`root format commands check without rewriting and format only their scope (${git ? 'Git' : 'archive'})`, (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-format-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const put = (path, bytes) => {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), bytes);
    };
    const pnpm = (script) => spawnSync('pnpm', [script], { cwd, encoding: 'utf8' });
    const snapshot = (files) => files.map((path) => readFileSync(join(cwd, path), 'utf8'));
    const manifest = {
      private: true,
      packageManager,
      scripts: { format: scripts.format, 'format:check': scripts['format:check'], lint: scripts.lint },
    };
    put('package.json', `${JSON.stringify(manifest, null, 2)}\n`);
    put('.gitignore', 'node_modules/\nignored.ts\n');
    copyFileSync(new URL('.oxfmtrc.json', source), join(cwd, '.oxfmtrc.json'));
    mkdirSync(join(cwd, 'tooling/ci'), { recursive: true });
    copyFileSync(new URL('./format.mjs', import.meta.url), join(cwd, 'tooling/ci/format.mjs'));
    mkdirSync(join(cwd, 'node_modules'));
    symlinkSync(fileURLToPath(new URL('node_modules/oxfmt', source)), join(cwd, 'node_modules/oxfmt'), 'junction');

    const tracked = 'packages/demo/tracked.js';
    const deleted = 'packages/demo/deleted [x].ts';
    const replaced = 'packages/demo/replaced';
    if (git) {
      put(tracked, formatted);
      put(deleted, formatted);
      put(`${replaced}/removed.ts`, formatted);
      execFileSync('git', ['init', '-q'], { cwd });
      execFileSync('git', ['add', '--', tracked, deleted, replaced], { cwd });
      rmSync(join(cwd, deleted));
      rmSync(join(cwd, replaced), { recursive: true });
      put(replaced, 'Replaced a directory.');
      put('.git/info/exclude', 'locally-excluded.ts\n');
    }

    const eligible = {
      [tracked]: drift,
      'packages/demo/space [x];$!.d.mts': 'export declare const n:number\n',
      'integration-apps/demo/route.tsx': 'export const element=<main/>\n',
      'tooling/babel/demo.cjs': 'module.exports={ n:1 }\n',
      'tooling/benchmarks/demo/demo.css': 'main{color:red}\n',
      'tooling/docs/demo/package.json': '{"private":true}\n',
      'tooling/scripts/clean-dist.mjs': drift,
    };
    const excluded = {
      'packages/demo/ignored.ts': drift,
      'packages/demo/dist/built.js': drift,
      'packages/demo/generated/types.d.ts': 'export declare const n:number\n',
      'packages/di/src/container.ts': drift,
      'packages/cli/src/new/templates/example.ts': drift,
      'integration-apps/demo/pnpm-lock.yaml': 'lockfileVersion:   9\n',
      'tooling/benchmarks/http-comparison/example.js': drift,
      'tooling/docs/fixtures/example.ts': drift,
      'tooling/scripts/not-a-declared-build-script.mjs': drift,
      ...(git ? { 'packages/demo/locally-excluded.ts': drift } : {}),
    };
    for (const [path, bytes] of Object.entries({ ...eligible, ...excluded })) put(path, bytes);

    const check = pnpm('format:check');
    assert.equal(check.status, 1, `${check.stdout}\n${check.stderr}`);
    for (const path of Object.keys(eligible)) assert.ok(check.stdout.includes(path), check.stdout);
    const all = { ...eligible, ...excluded };
    assert.deepEqual(snapshot(Object.keys(all)), Object.values(all), 'failed check must not write');
    if (git) {
      const lint = pnpm('lint');
      assert.equal(lint.status, 1, `${lint.stdout}\n${lint.stderr}`);
      assert.ok(lint.stdout.includes(tracked), lint.stdout);
      assert.deepEqual(snapshot(Object.keys(all)), Object.values(all), 'lint must not fix formatting drift');
    }

    const write = pnpm('format');
    assert.equal(write.status, 0, `${write.stdout}\n${write.stderr}`);
    assert.equal(readFileSync(join(cwd, tracked), 'utf8'), formatted);
    for (const [path, bytes] of Object.entries(eligible))
      assert.notEqual(readFileSync(join(cwd, path), 'utf8'), bytes, path);
    assert.deepEqual(snapshot(Object.keys(excluded)), Object.values(excluded));
    const after = snapshot(Object.keys(all));
    const second = pnpm('format');
    assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
    assert.deepEqual(snapshot(Object.keys(all)), after);
    const clean = pnpm('format:check');
    assert.equal(clean.status, 0, `${clean.stdout}\n${clean.stderr}`);
  });
}
