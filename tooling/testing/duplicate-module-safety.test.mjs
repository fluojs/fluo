import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import fs, {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readVerificationManifest } from '../ci/local-verification.mjs';
import { loadEnvironmentLock } from '../ci/verification-environment.mjs';
import { workspacePackageManifests } from '../release/release-intents.mjs';

import {
  commandRecord,
  coverageManifestPath,
  loadCoverageManifest,
  publicPackageNames,
  runDuplicateModuleSafety,
  validateCoverageManifest,
  workspaceDependencyClosure,
} from './duplicate-module-safety.mjs';

const root = new URL('../..', import.meta.url);

test('coverage manifest exactly tracks the current public workspace package surface', () => {
  const coverage = loadCoverageManifest(root);
  const expected = publicPackageNames(root);

  assert.deepEqual(
    coverage.packages.map((entry) => entry.package),
    expected,
  );
  assert.deepEqual(validateCoverageManifest(coverage, { root }), []);
});

test('coverage validation rejects stale, duplicate, unsupported, and invented evidence', () => {
  const coverage = loadCoverageManifest(root);
  const malformed = structuredClone(coverage);
  malformed.packages[0].package = malformed.packages[1].package;
  malformed.packages[1].topologies = ['unknown'];
  malformed.packages[2].evidence = ['does-not-exist.mjs'];

  const failures = validateCoverageManifest(malformed, { root });

  assert.ok(failures.some((failure) => failure.includes('duplicate')));
  assert.ok(failures.some((failure) => failure.includes('topology')));
  assert.ok(failures.some((failure) => failure.includes('evidence path')));

  const missing = structuredClone(coverage);
  missing.packages.pop();
  assert.ok(
    validateCoverageManifest(missing, { root }).some((failure) => failure.includes('derived public package inventory')),
  );

  const overClaim = structuredClone(coverage);
  overClaim.packages.find((entry) => entry.package === '@fluojs/di').topologies.push('incompatible-major-strict-peer');
  assert.ok(
    validateCoverageManifest(overClaim, { root }).some((failure) =>
      failure.includes('only demonstrated for @fluojs/core'),
    ),
  );
});

test('coverage inventory rejects independent membership mutations and tracks workspace growth', (t) => {
  const coverage = loadCoverageManifest(root);
  const fixture = mkdtempSync(join(tmpdir(), 'fluo-coverage-inventory-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const copyFile = (path) => {
    const destination = join(fixture, path);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(fileURLToPath(root), path), destination);
  };
  copyFile('tooling/testing/duplicate-module-safety-coverage.schema.json');
  for (const row of coverage.packages) {
    for (const path of row.evidence) copyFile(path);
  }
  // Copy all actual workspace manifests, including private packages and packages
  // with no coverage row: the expected inventory must not depend on coverage.
  for (const entry of workspacePackageManifests(fileURLToPath(root))) {
    copyFile(relative(fileURLToPath(root), entry.packageJsonPath));
  }
  const validate = (candidate) => validateCoverageManifest(candidate, { root: fixture });
  assert.deepEqual(validate(coverage), []);
  const addRow = (candidate, name) => {
    const row = structuredClone(candidate.packages.find((entry) => entry.status === 'not-applicable'));
    row.package = name;
    candidate.packages.push(row);
    candidate.packages.sort((left, right) => left.package.localeCompare(right.package));
  };

  const missing = structuredClone(coverage);
  missing.packages.pop();
  assert.ok(validate(missing).some((failure) => failure.includes('derived public package inventory')));
  const extra = structuredClone(coverage);
  addRow(extra, '@fluojs/invented-package');
  assert.ok(validate(extra).some((failure) => failure.includes('unknown public package')));
  const external = structuredClone(coverage);
  addRow(external, 'external-package');
  assert.ok(validate(external).some((failure) => failure.includes('unknown public package')));
  const duplicate = structuredClone(coverage);
  duplicate.packages.push(structuredClone(duplicate.packages[0]));
  assert.ok(validate(duplicate).some((failure) => failure.includes('duplicates package')));

  const name = '@fluojs/inventory-growth-fixture';
  const manifestPath = join(fixture, 'packages/inventory-growth-fixture/package.json');
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify({ name, private: false, publishConfig: { access: 'public' } }));
  assert.ok(publicPackageNames(fixture).includes(name));
  assert.ok(validate(coverage).some((failure) => failure.includes('derived public package inventory')));
  const grown = structuredClone(coverage);
  addRow(grown, name);
  assert.deepEqual(validate(grown), []);
  writeFileSync(manifestPath, JSON.stringify({ name, private: true, publishConfig: { access: 'public' } }));
  assert.ok(validate(grown).some((failure) => failure.includes('unknown public package')));
  assert.deepEqual(validate(coverage), []);
});

test('packed closure includes every internal dependency of applied packages', () => {
  const closure = workspaceDependencyClosure(root);

  for (const packageName of [
    '@fluojs/diagnostics',
    '@fluojs/persistence',
    '@fluojs/auth',
    '@fluojs/auth-http',
    '@fluojs/core',
    '@fluojs/di',
    '@fluojs/http',
    '@fluojs/runtime',
    '@fluojs/react',
    '@fluojs/platform-nodejs',
    '@fluojs/platform-fastify',
    '@fluojs/platform-express',
  ]) {
    assert.ok(closure.includes(packageName));
  }
  assert.ok(closure.indexOf('@fluojs/diagnostics') < closure.indexOf('@fluojs/core'));
  assert.ok(closure.indexOf('@fluojs/persistence') < closure.indexOf('@fluojs/core'));
  assert.ok(closure.indexOf('@fluojs/core') < closure.indexOf('@fluojs/di'));
  assert.ok(closure.indexOf('@fluojs/core') < closure.indexOf('@fluojs/auth'));
  assert.ok(closure.indexOf('@fluojs/auth') < closure.indexOf('@fluojs/http'));
  assert.ok(closure.indexOf('@fluojs/http') < closure.indexOf('@fluojs/auth-http'));
  assert.ok(closure.indexOf('@fluojs/auth-http') < closure.indexOf('@fluojs/passport'));
  assert.ok(closure.indexOf('@fluojs/http') < closure.indexOf('@fluojs/platform-fastify'));
});

test('coverage file remains checked JSON rather than generated runtime state', () => {
  const source = readFileSync(coverageManifestPath(root), 'utf8');
  assert.deepEqual(
    JSON.parse(source).packages.map((entry) => entry.package),
    publicPackageNames(root),
  );
  assert.deepEqual(
    loadCoverageManifest(root).packages.map((entry) => entry.package),
    publicPackageNames(root),
  );
});

test('packed runner: ambient build path -> rejects before reading manifests or running installation', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-unauthorized-packed-'));
  const previous = process.env.FLUO_VERIFIED_BUILD;
  t.after(() => {
    if (previous === undefined) delete process.env.FLUO_VERIFIED_BUILD;
    else process.env.FLUO_VERIFIED_BUILD = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  process.env.FLUO_VERIFIED_BUILD = join(directory, 'untrusted.json');

  await assert.rejects(runDuplicateModuleSafety({ root: directory }), /read-only mount/u);
});

test('non-packed hosts cite their own executable checks without claiming Node execution', () => {
  const coverage = loadCoverageManifest(root);
  for (const [packageName, platform, check] of [
    ['@fluojs/platform-bun', 'bun', 'tooling/native-runtime/platform-bun-native-conformance.test.mjs'],
    [
      '@fluojs/platform-cloudflare-workers',
      'workers',
      'tooling/native-runtime/cloudflare-workers-response-cookie-conformance.test.mjs',
    ],
    ['@fluojs/platform-nextjs', 'next', 'packages/platform-nextjs/e2e/next.test.mjs'],
  ]) {
    const entry = coverage.packages.find((row) => row.package === packageName);
    assert.equal(entry.status, 'not-applicable');
    assert.equal(entry.platforms.node, 'not-applicable');
    assert.equal(entry.platforms[platform], 'host-evidence');
    assert.ok(entry.evidence.includes(check));
  }
});

test('full tooling CI prepares native runtimes before host fixtures run', () => {
  // Given
  const manifest = readVerificationManifest();
  const environment = loadEnvironmentLock();
  const workflow = readFileSync(new URL('../../.github/workflows/node-verification.yml', import.meta.url), 'utf8');

  // When
  const toolingTasks = manifest.tasks.filter(({ id }) => id.startsWith('tooling-'));

  // Then
  assert.equal(environment.bun['1.4.0'].version, '1.4.0');
  assert.equal(toolingTasks.length, 2);
  for (const task of toolingTasks) {
    assert.ok(task.dependencies.includes('build'));
    assert.ok(task.commands.some(({ argv }) => argv.includes('tooling') && argv.includes('--maxWorkers=1')));
  }
  assert.ok(workflow.indexOf('Load verification image') < workflow.indexOf('Execute the shared Linux task'));
  assert.match(workflow, /verification-runner\.mjs --plan/u);
});

function assertReadyTimeout(source, ready = { stdout: 'started', stderr: 'diagnostic' }) {
  return assert.rejects(
    commandRecord([process.execPath, '--input-type=module', '--eval', source], root, 100, {}, ready),
    (error) => {
      assert.match(error.message, /timed out/u);
      assert.equal(error.record.exitCode, null);
      assert.equal(error.record.signal, 'SIGTERM');
      assert.equal(error.record.stdout, 'started\n');
      assert.equal(error.record.stderr, 'diagnostic\n');
      return true;
    },
  );
}

const childWatchdog = 'setTimeout(() => process.exit(91), 15_000);';
const childOutput = "console.log('started'); console.error('diagnostic');";

test('command records preserve bounded timeout process output and signal evidence', async () => {
  await assertReadyTimeout(`${childOutput} ${childWatchdog}`);
});

test('timeout oracle rejects a real child that completes without timeout', async () => {
  await assert.rejects(assertReadyTimeout(childOutput), /Missing expected rejection/u);
});

test('timeout oracle rejects a different termination signal from a real child', async () => {
  await assert.rejects(
    assertReadyTimeout(`process.on('SIGTERM', () => {}); ${childOutput} ${childWatchdog}`),
    (error) => {
      assert.equal(error.actual, 'SIGKILL');
      assert.equal(error.expected, 'SIGTERM');
      return true;
    },
  );
});

test('timeout oracle rejects missing stdout and stderr from independent real children', async () => {
  for (const [source, ready, expected] of [
    ["console.error('diagnostic');", { stdout: '', stderr: 'diagnostic' }, 'started\n'],
    ["console.log('started');", { stdout: 'started', stderr: '' }, 'diagnostic\n'],
  ]) {
    await assert.rejects(assertReadyTimeout(`${source} ${childWatchdog}`, ready), (error) => {
      assert.equal(error.actual, '');
      assert.equal(error.expected, expected);
      return true;
    });
  }
});

test('command records retain nonzero exit, signal, stdout, and stderr evidence', async () => {
  await assert.rejects(
    commandRecord(
      [
        process.execPath,
        '--input-type=module',
        '--eval',
        "console.log('stdout evidence'); console.error('stderr evidence'); process.exit(7);",
      ],
      root,
      1_000,
    ),
    (error) => {
      assert.equal(error.record.exitCode, 7);
      assert.equal(error.record.signal, null);
      assert.match(error.record.stdout, /stdout evidence/u);
      assert.match(error.record.stderr, /stderr evidence/u);
      return true;
    },
  );
});

async function createPackedWorkspace(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'packed-pair-')));
  // The runner's prepared build belongs to its checkout, not this temporary workspace.
  const previous = process.env.FLUO_VERIFIED_BUILD;
  t.after(() => {
    if (previous === undefined) delete process.env.FLUO_VERIFIED_BUILD;
    else process.env.FLUO_VERIFIED_BUILD = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  delete process.env.FLUO_VERIFIED_BUILD;
  for (const path of [
    'tooling/scripts/clean-dist.mjs',
    'tooling/scripts/run-workspace-build-closure.mjs',
    'tooling/testing/duplicate-module-safety-coverage.schema.json',
  ]) {
    cpSync(new URL(path, root), join(directory, path));
  }
  writeFileSync(coverageManifestPath(directory), JSON.stringify({ version: 1, packages: [] }));
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ private: true, workspaces: ['packages/*'] }));
  for (const name of ['core', 'react']) {
    const pkg = join(directory, 'packages', name);
    mkdirSync(join(pkg, 'dist'), { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: `@fluojs/${name}`, version: '1.0.0' }));
    writeFileSync(join(pkg, 'dist/index.js'), `export default '${name}';`);
  }
  await commandRecord(['pnpm', 'install', '--offline', '--lockfile-only'], directory, 15_000);
  const fixtures = join(directory, 'tooling/testing/fixtures/duplicate-module-safety');
  mkdirSync(fixtures, { recursive: true });
  writeFileSync(
    join(fixtures, 'consumer-a.mjs'),
    `
    import { readFileSync } from 'node:fs';
    import { once } from 'node:events';
    process.stderr.write('ready');
    const [code] = await once(process.stdin, 'data');
    const installed = readFileSync('node_modules/@fluojs/core/dist/index.js', 'utf8');
    const tarball = JSON.parse(readFileSync('package.json')).dependencies['@fluojs/core'];
    const gzip = readFileSync(tarball).subarray(0, 2).toString('hex');
    console.log(JSON.stringify({ installed, gzip }));
    process.exitCode = Number(code);
  `,
  );
  return directory;
}

for (const [first, sibling, exitCode, failCleanup] of [
  ['a', 'b', 0, false],
  ['b', 'a', 0, false],
  ['b', 'a', 8, false],
  ['a', 'b', 8, true],
]) {
  test(`packed runner: ${first} install fails, ${sibling} exits ${exitCode}, cleanup failure=${failCleanup} -> waits and retains errors in order`, async (t) => {
    const directory = await createPackedWorkspace(t);
    const { spawn } = childProcess;
    const remove = fs.rmSync;
    const cleanupError = new Error('sandbox removal failed');
    const events = [];
    let sandbox;
    let failedInstall;
    let siblingClosed;
    let output = '';
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      if (sandbox) remove(sandbox, { recursive: true, force: true });
    });
    t.mock.method(childProcess, 'spawn', (file, args, options) => {
      if (args[2] === 'install' && args[1].endsWith(`/consumer-${first}`)) {
        sandbox = dirname(args[1]);
        failedInstall = spawn(
          process.execPath,
          [
            '-e',
            `
          process.stdin.once('data', () => {
            console.log('install ${first}');
            console.error('failed');
            process.exitCode = 7;
          });
        `,
          ],
          { ...options, stdio: 'pipe' },
        );
        return failedInstall;
      }
      if (args[0] === 'consumer.mjs' && options.cwd.endsWith(`/consumer-${sibling}`)) {
        const child = spawn(file, args, { ...options, stdio: 'pipe' });
        child.stdout.on('data', (chunk) => {
          output += chunk;
        });
        child.stderr.once('data', () => {
          events.push(`${sibling} ready`);
          failedInstall.stdin.end('fail');
        });
        failedInstall.once('close', () => {
          events.push(`${first} closed`);
          // Let the runner handle the rejection before the sibling reads its files.
          setImmediate(() => child.stdin.end(String(exitCode)));
        });
        siblingClosed = once(child, 'close').then(([code]) => events.push(`${sibling} closed ${code}`));
        return child;
      }
      return spawn(file, args, options);
    });
    t.mock.method(fs, 'rmSync', (path, options) => {
      if (path === sandbox) {
        events.push('cleanup');
        if (failCleanup) throw cleanupError;
      }
      remove(path, options);
    });
    syncBuiltinESMExports();

    const failure = await runDuplicateModuleSafety({
      root: directory,
      packageNames: ['@fluojs/core', '@fluojs/react'],
      timeoutMs: 15_000,
    }).catch((error) => error);

    events.push('returned');
    await siblingClosed;
    t.diagnostic(JSON.stringify({ sandbox, events, output }));
    assert.deepEqual(
      events,
      [`${sibling} ready`, `${first} closed`, `${sibling} closed ${exitCode}`, 'cleanup', 'returned'],
      String(failure),
    );
    assert.deepEqual(JSON.parse(output), { installed: "export default 'core';", gzip: '1f8b' });
    assert.equal(existsSync(sandbox), failCleanup);
    const errors = exitCode === 0 ? [failure] : failure.errors;
    assert.equal(errors.length, 1 + Number(exitCode !== 0) + Number(failCleanup));
    const install = errors[0].record;
    assert.equal(install.argv[2], join(sandbox, `consumer-${first}`));
    assert.equal(install.exitCode, 7);
    assert.equal(install.signal, null);
    assert.equal(install.stdout, `install ${first}\n`);
    assert.equal(install.stderr, 'failed\n');
    if (exitCode !== 0) {
      assert.deepEqual(errors[1].record.argv, ['node', 'consumer.mjs']);
      assert.equal(errors[1].record.exitCode, exitCode);
      assert.equal(errors[1].record.stdout, output);
      assert.equal(errors[1].record.stderr, 'ready');
    }
    if (failCleanup) assert.equal(errors.at(-1), cleanupError);
  });
}

test(
  'packed runner records distinct artifact paths, topology evidence, and teardown',
  { skip: !process.env.FLUO_RUN_PACKED_DUPLICATE_MODULE_SAFETY },
  async () => {
    const result = await runDuplicateModuleSafety({
      root,
      timeoutMs: 120_000,
    });

    assert.equal(result.status, 'passed');
    assert.equal(result.network, 'disabled');
    assert.equal(result.runs.length, 2);
    for (const run of result.runs) {
      assert.notEqual(run.consumers.a.realPath, run.consumers.b.realPath);
      assert.equal(run.consumers.a.artifact, 'A');
      assert.equal(run.consumers.b.artifact, 'B');
      assert.equal(run.consumers.a.integrity, run.consumers.b.integrity);
      assert.notEqual(run.consumers.a.marker, run.consumers.b.marker);
      assert.notEqual(run.rootConsumer.a.realPath, run.rootConsumer.b.realPath);
      for (const packageName of run.closure) {
        const first = run.consumers.a.packages[packageName];
        const second = run.consumers.b.packages[packageName];
        assert.notEqual(first.realPath, second.realPath);
        assert.notEqual(first.marker, second.marker);
        for (const [consumer, side] of [
          [run.consumers.a, 'A'],
          [run.consumers.b, 'B'],
          [run.rootConsumer.a, 'A'],
          [run.rootConsumer.b, 'B'],
        ]) {
          const installed = consumer.packages[packageName];
          assert.equal(installed.package, packageName);
          assert.equal(installed.artifact, side);
          assert.equal(installed.installedSha256, installed.entrySha256);
        }
      }
      assert.notEqual(run.rootConsumer.a.realPath, run.rootConsumer.c.realPath);
      assert.notEqual(run.rootConsumer.a.version, run.rootConsumer.c.version);
      for (const [cross, side] of [
        [run.rootConsumer.cross.aToB, 'A'],
        [run.rootConsumer.cross.bToA, 'B'],
        [run.rootConsumer.cross.aToC, 'A'],
        [run.rootConsumer.cross.cToA, 'B'],
      ]) {
        assert.equal(cross.error, true);
        assert.equal(cross.singleton, 'singleton');
        assert.equal(cross.request, 'request');
        assert.deepEqual(cross.context, { requestId: `fixture-${side}`, principal: `fixture-${side}` });
        assert.equal(cross.metadata, true);
        assert.equal(cross.sse.compatible, true);
        assert.equal(cross.sse.accepted, true);
        assert.match(cross.sse.frame, new RegExp(`event: fixture\\nid: 1\\ndata: \\{"artifact":"${side}"\\}`, 'u'));
        assert.deepEqual(cross.jwt, { status: 200, subject: `fixture-${side}` });
        assert.deepEqual(cross.rollback, {
          cleanupPreserved: true,
          events: ['start', 'abort', 'end'],
          originalPreserved: true,
        });
        assert.equal(cross.react.status, 200);
        assert.match(cross.react.body, new RegExp(`data-artifact="${side}"`, 'u'));
      }
      for (const packageName of [
        '@fluojs/diagnostics',
        '@fluojs/auth',
        '@fluojs/auth-http',
        '@fluojs/core',
        '@fluojs/di',
        '@fluojs/http',
        '@fluojs/jwt',
        '@fluojs/passport',
        '@fluojs/mongoose',
        '@fluojs/react',
        '@fluojs/runtime',
        '@fluojs/platform-nodejs',
        '@fluojs/platform-fastify',
        '@fluojs/platform-express',
      ]) {
        assert.ok(run.closure.includes(packageName));
      }
      for (const consumer of [run.rootConsumer.a, run.rootConsumer.b]) {
        assert.deepEqual(consumer.surfaces.error, {
          code: 'DUPLICATE_MODULE_SAFETY',
          meta: { artifact: consumer.artifact },
          recognized: true,
        });
        assert.equal(consumer.surfaces.metadata, true);
        assert.equal(consumer.surfaces.requestContext.current, `fixture-${consumer.artifact}`);
        assert.equal(consumer.surfaces.requestContext.principal, `fixture-${consumer.artifact}`);
        assert.equal(consumer.surfaces.sse.accepted, true);
        assert.equal(consumer.surfaces.sse.compatible, true);
        assert.equal(consumer.surfaces.sse.closed, true);
        assert.match(consumer.surfaces.sse.frame, /event: fixture/u);
        assert.equal(consumer.surfaces.sse.status, 200);
        assert.ok(consumer.surfaces.jwtPassport.port > 0);
        assert.deepEqual(consumer.surfaces.jwtPassport.missing, { status: 401, wwwAuthenticate: 'Bearer' });
        assert.deepEqual(consumer.surfaces.jwtPassport.invalid, {
          status: 401,
          wwwAuthenticate: 'Bearer error="invalid_token"',
        });
        assert.deepEqual(consumer.surfaces.jwtPassport.valid, {
          body: {
            artifact: consumer.artifact,
            principal: { scopes: ['fixture:read'], subject: `fixture-${consumer.artifact}` },
            protected: true,
          },
          status: 200,
        });
        assert.deepEqual(consumer.surfaces.rollback, {
          cleanupPreserved: true,
          events: ['start', 'abort', 'end'],
          originalPreserved: true,
        });
        assert.equal(consumer.surfaces.react.status, 200);
        assert.equal(consumer.surfaces.react.contentType, 'text/html; charset=utf-8');
        assert.match(consumer.surfaces.react.body, new RegExp(`data-artifact="${consumer.artifact}"`, 'u'));
        assert.deepEqual(consumer.surfaces.transports.map((transport) => transport.kind).sort(), [
          'express',
          'fastify',
          'node',
        ]);
        for (const transport of consumer.surfaces.transports) {
          assert.ok(transport.port > 0);
          assert.equal(transport.status, 200);
          assert.deepEqual(transport.body, {
            artifact: consumer.artifact,
            kind: transport.kind,
            request: 'served-by-packed-adapter',
          });
        }
      }
      assert.ok(run.commands.every((command) => command.argv.length > 0 && command.elapsedMs >= 0));
      const installs = run.commands.filter(
        (command) =>
          command.argv[0] === 'pnpm' &&
          command.argv.includes('install') &&
          command.argv.includes('--offline') &&
          command.argv.includes('--ignore-workspace'),
      );
      assert.equal(installs.length, 4);
      for (const install of installs) {
        assert.equal(dirname(dirname(install.argv[2])), realpathSync(tmpdir()));
        assert.equal(install.cacheHome, join(dirname(install.argv[2]), 'empty-pnpm-cache'));
        assert.ok(install.argv.includes('--ignore-scripts'));
        assert.ok(install.argv.includes('--lockfile=false'));
      }
      assert.ok(
        run.commands.some(
          (command) =>
            command.argv[0] === 'tar' && command.argv[1] === '-czf' && command.argv[2].includes('/artifacts/external/'),
        ),
      );
      assert.ok(run.topologies.some((topology) => topology.kind === 'same-version-different-path'));
      assert.ok(run.topologies.some((topology) => topology.kind === 'compatible-patch-skew'));
      assert.ok(run.topologies.some((topology) => topology.kind === 'incompatible-major-strict-peer'));
      assert.equal(run.sandboxRemoved, true);
    }
  },
);
