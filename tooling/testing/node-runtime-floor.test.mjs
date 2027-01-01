import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RUNTIME_FLOOR_PLAN } from './node-runtime-floor.mjs';

const execFileAsync = promisify(execFile);
const runnerPath = fileURLToPath(new URL('./node-runtime-floor.mjs', import.meta.url));

async function createFixture(t, source) {
  const directory = await mkdtemp(join(tmpdir(), 'fluo-runtime-floor-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'exercise.mjs');
  await writeFile(fixture, source);
  return fixture;
}

async function runFixture(t, source) {
  const fixture = await createFixture(t, source);
  return execFileAsync(process.execPath, [runnerPath, fixture, '--self-test'], { encoding: 'utf8' });
}

test('rejects a runtime exercise that provides no behavioral evidence', async (t) => {
  await assert.rejects(runFixture(t, 'export async function runRuntimeFloorExercises() { return []; }'), (error) => {
    assert.equal(error.code, 1);
    assert.equal(JSON.parse(error.stdout).passed, false);
    return true;
  });
});

test('rejects compiler imports while executing the runtime exercise', async (t) => {
  const babelUrl = pathToFileURL(createRequire(import.meta.url).resolve('@babel/core')).href;
  const results = RUNTIME_FLOOR_PLAN.behaviors.map((name) => ({ name, passed: true }));
  await assert.rejects(
    runFixture(
      t,
      `import ${JSON.stringify(babelUrl)};\nexport async function runRuntimeFloorExercises() { return ${JSON.stringify(results)}; }`,
    ),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /ERR_RUNTIME_FLOOR_COMPILER_IMPORT/u);
      return true;
    },
  );
});

test('declares the exact runtime floor plan for the runtime-only lane', () => {
  assert.equal(RUNTIME_FLOOR_PLAN.runtimeNodeVersion, '24.11.0');
  assert.deepEqual([...RUNTIME_FLOOR_PLAN.publicEntryImports].sort(), [
    '@fluojs/config',
    '@fluojs/core/metadata-preload',
    '@fluojs/http',
    '@fluojs/platform-nodejs',
    '@fluojs/runtime',
  ]);
  assert.deepEqual([...RUNTIME_FLOOR_PLAN.behaviors].sort(), [
    'config-in-memory-load',
    'graceful-application-close',
    'http-listener-greeting-dispatch',
    'http-listener-health-readiness',
  ]);
});

test('rejects unsupported Node releases before loading an exercise', async (t) => {
  const fixture = await createFixture(t, 'throw new Error("unexpected load");');
  for (const version of ['22.18.0', '23.0.0', '24.0.0', '24.10.99', '25.0.0', '25.9.0', '26.1.0-rc.1', '27.0.0']) {
    const setup = `Object.defineProperty(process.versions, 'node', {value: '${version}'})`;
    await assert.rejects(
      execFileAsync(process.execPath, [
        `--import=data:text/javascript,${encodeURIComponent(setup)}`,
        runnerPath,
        fixture,
        '--self-test',
      ]),
      (error) => {
        assert.equal(error.code, 1);
        assert.ok(
          error.stderr.includes(`requires Node ^24.11.0 || ^26.0.0; current Node is ${version}.`),
          error.stderr,
        );
        return true;
      },
    );
  }
});

test('refuses the exact-version gate on a Node version other than 24.11.0', async (t) => {
  const currentVersion = process.versions.node;
  const behaviors = RUNTIME_FLOOR_PLAN.behaviors.map((name) => ({ name, passed: true }));
  const fixture = await createFixture(
    t,
    `export async function runRuntimeFloorExercises() { return ${JSON.stringify(behaviors)}; }`,
  );
  const expectedEvidence = { nodeVersion: currentVersion, passed: true, behaviors };
  const accepted = await execFileAsync(process.execPath, [runnerPath, fixture, '--self-test'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(accepted.stdout), expectedEvidence);
  assert.equal(accepted.stderr, '');

  if (currentVersion === RUNTIME_FLOOR_PLAN.runtimeNodeVersion) {
    t.diagnostic('Host is the exact runtime floor; the non-self-test exercise must succeed.');
    const acceptedAtFloor = await execFileAsync(process.execPath, [runnerPath, fixture], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(acceptedAtFloor.stdout), expectedEvidence);
    assert.equal(acceptedAtFloor.stderr, '');
    return;
  }

  await assert.rejects(execFileAsync(process.execPath, [runnerPath, fixture], { encoding: 'utf8' }), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '');
    assert.equal(
      error.stderr,
      `The runtime-only floor lane requires exactly Node 24.11.0; current Node is ${currentVersion}. Build the exercise under a supported compiler Node, then execute it on 24.11.0.\n`,
    );
    return true;
  });
});
