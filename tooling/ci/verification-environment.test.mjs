import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  imageKeyFor,
  loadEnvironmentLock,
  nodeDownloads,
  validateVerificationEnvironment,
} from './verification-environment.mjs';

const lockPath = fileURLToPath(new URL('./environment.lock.json', import.meta.url));
const dockerfilePath = fileURLToPath(new URL('./Dockerfile', import.meta.url));

test('four verification roles share three Node downloads', () => {
  const { node } = loadEnvironmentLock();
  assert.equal(node.floor.version, '24.11.0');
  assert.deepEqual(node.floor, node.compat24);
  assert.equal(nodeDownloads(node).size, 3);
  assert.equal(nodeDownloads(node).get(node.floor.version), node.compat24.sha256);
});

test('image preparation: manifest drift -> rejected before reusing or building an image', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-verification-prepare-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'tooling/ci');
  mkdirSync(directory, { recursive: true });
  for (const name of ['verification-environment.mjs', 'environment.lock.json', 'Dockerfile']) {
    cpSync(new URL(name, import.meta.url), join(directory, name));
  }
  const lock = loadEnvironmentLock(lockPath);
  const imageKey = imageKeyFor(lock, readFileSync(dockerfilePath));
  const image = [
    {
      Id: 'fixture-image',
      Architecture: 'arm64',
      Os: 'linux',
      Config: { Labels: { 'org.fluo.verification.image-key': imageKey } },
    },
  ];
  const calls = join(root, 'docker-calls');
  writeFileSync(
    join(root, 'docker'),
    `#!/bin/sh
printf '%s %s\\n' "$1" "$2" >> "$DOCKER_CALLS"
case "$1 $2" in
  'image ls') printf 'cached\\n' ;;
  'image inspect') printf '%s\\n' '${JSON.stringify(image)}' ;;
  *) exit 93 ;;
esac
`,
    { mode: 0o755 },
  );
  const prepare = () =>
    spawnSync(process.execPath, [join(directory, 'verification-environment.mjs'), 'prepare'], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${root}:${process.env.PATH}`, DOCKER_CALLS: calls },
    });
  const manifest = join(root, 'package.json');
  writeFileSync(manifest, JSON.stringify({ packageManager: `pnpm@${lock.pnpm.version}` }));
  const reused = prepare();
  assert.equal(reused.status, 0, reused.stderr);
  assert.equal(JSON.parse(reused.stdout).imageId, 'fixture-image');
  assert.equal(readFileSync(calls, 'utf8'), 'image ls\nimage inspect\n');
  rmSync(calls);
  // Even a matching nearer manifest cannot mask drift in the root declaration.
  cpSync(manifest, join(directory, 'package.json'));

  for (const [packageManager, reason] of [
    [undefined, /missing.*packageManager/u],
    ['yarn@10.31.2', /packageManager must be pnpm@/u],
    ['pnpm@12.x', /packageManager.*exact major.minor.patch/u],
    ['pnpm@11.0.0', /packageManager.*major 12/u],
    ['pnpm@12.31.2', /packageManager.*does not match.*environment lock/u],
  ]) {
    writeFileSync(manifest, JSON.stringify({ packageManager }));
    const rejected = prepare();

    assert.equal(rejected.status, 1, rejected.stdout);
    assert.match(rejected.stderr, reason);
    assert.equal(existsSync(calls), false, 'Docker must not be queried even if its image is cached');
  }
});

test('environment lock: another valid primary Node and pnpm patch -> accepted without a workspace manifest', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-verification-lock-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'environment.lock.json');
  const lock = loadEnvironmentLock(lockPath);
  lock.node.primary.version = '24.31.2';
  lock.pnpm.version = '12.31.2';
  lock.pnpm.url = 'https://registry.npmjs.org/@pnpm/exe.linux-arm64/-/exe.linux-arm64-12.31.2.tgz';
  writeFileSync(path, JSON.stringify(lock));

  const loaded = loadEnvironmentLock(path);

  assert.equal(loaded.node.primary.version, '24.31.2');
  assert.equal(loaded.pnpm.version, '12.31.2');
});

test('environment lock: malformed versions, unsupported majors, checksums or URLs -> rejected', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-verification-lock-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'environment.lock.json');
  for (const [change, reason] of [
    [
      (lock) => {
        delete lock.node.primary;
      },
      /missing Node primary version/u,
    ],
    [
      (lock) => {
        lock.node.primary.version = '24.01.2';
      },
      /Node primary.*exact major.minor.patch/u,
    ],
    [
      (lock) => {
        lock.node.primary.version = '26.31.2';
      },
      /Node primary.*major 24/u,
    ],
    [
      (lock) => {
        lock.node.primary.url = 'https://nodejs.org/dist/v24.0.0/node-v24.0.0-linux-arm64.tar.xz';
      },
      /Node primary.*URL/u,
    ],
    [
      (lock) => {
        lock.node.floor.sha256 = 'a'.repeat(64);
      },
      /conflicting Node.*sha256/u,
    ],
    [
      (lock) => {
        lock.node.extra = { version: '24.31.2' };
      },
      /unexpected Node download/u,
    ],
    [
      (lock) => {
        lock.pnpm.version = '12.31.2-beta';
      },
      /lock pnpm.*exact major.minor.patch/u,
    ],
    [
      (lock) => {
        lock.pnpm.version = '11.31.2';
      },
      /lock pnpm.*major 12/u,
    ],
    [
      (lock) => {
        lock.pnpm.url = lock.pnpm.url.replaceAll('linux-arm64', 'linux-x64');
      },
      /pnpm.*URL/u,
    ],
    [
      (lock) => {
        lock.pnpm.url = lock.pnpm.url.replace(lock.pnpm.version, '12.0.0');
      },
      /pnpm.*URL/u,
    ],
    [
      (lock) => {
        lock.pnpm.sha512 = '0'.repeat(64);
      },
      /pnpm sha512/u,
    ],
    [
      (lock) => {
        lock.bun.extra = { version: '2.0.0' };
      },
      /unexpected Bun download/u,
    ],
  ]) {
    const lock = loadEnvironmentLock(lockPath);
    change(lock);
    writeFileSync(path, JSON.stringify(lock));

    assert.throws(() => loadEnvironmentLock(path), reason);
  }
});

test('image probe: a different PATH Node version or a same-version substitute is rejected before service observations', (t) => {
  const bin = mkdtempSync(join(tmpdir(), 'fluo-verification-path-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const lock = loadEnvironmentLock(lockPath);
  const probe = new URL('./probe-verification-environment.mjs', import.meta.url).pathname;
  for (const [version, reason] of [
    ['v26.31.2', /PATH node version mismatch/u],
    [`v${lock.node.primary.version}`, /PATH node executable mismatch/u],
  ]) {
    writeFileSync(join(bin, 'node'), `#!/bin/sh\nprintf '%s\\n' '${version}'\n`, { mode: 0o755 });
    const observed = spawnSync(process.execPath, [probe, '--inside'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });

    assert.equal(observed.status, 1, observed.stdout);
    assert.match(observed.stderr, reason);
  }
});

test('rejects wrong platform and architecture instead of accepting native execution', () => {
  const lock = loadEnvironmentLock(lockPath);
  const imageKey = imageKeyFor(lock, readFileSync(dockerfilePath));
  const actual = {
    os: 'linux',
    arch: 'arm64',
    node: Object.fromEntries(Object.entries(lock.node).map(([key, item]) => [key, item.version])),
    pnpm: lock.pnpm.version,
    bun: Object.fromEntries(Object.entries(lock.bun).map(([key, item]) => [key, item.version])),
    browser: { channel: lock.browser.channel, version: lock.browser.version, launched: true },
    docker: { reachable: true, version: '28.3.3', cliVersion: lock.docker.version },
    redis: { ping: 'PONG', image: lock.redis.image },
    watch: { event: 'change', linuxVolume: true },
  };

  assert.throws(
    () => validateVerificationEnvironment({ lock, actual: { ...actual, os: 'darwin' }, imageKey }),
    /linux/,
  );
  assert.equal(lock.platform.arch, 'arm64');
  assert.throws(() => validateVerificationEnvironment({ lock, actual: { ...actual, arch: 'x64' }, imageKey }), /arm64/);
  assert.deepEqual(validateVerificationEnvironment({ lock, actual, imageKey }).node, actual.node);
});

test('rejects runtime drift, missing browser, fixture and watch signals', () => {
  const lock = loadEnvironmentLock(lockPath);
  const imageKey = imageKeyFor(lock, readFileSync(dockerfilePath));
  const actual = {
    os: 'linux',
    arch: 'arm64',
    node: Object.fromEntries(Object.entries(lock.node).map(([key, item]) => [key, item.version])),
    pnpm: lock.pnpm.version,
    bun: Object.fromEntries(Object.entries(lock.bun).map(([key, item]) => [key, item.version])),
    browser: { channel: lock.browser.channel, version: lock.browser.version, launched: true },
    docker: { reachable: true, version: '28.3.3', cliVersion: lock.docker.version },
    redis: { ping: 'PONG', image: lock.redis.image },
    watch: { event: 'change', linuxVolume: true },
  };

  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, node: { ...actual.node, floor: '24.1.0' } },
        imageKey,
      }),
    /floor/,
  );
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, browser: null },
        imageKey,
      }),
    /browser/,
  );
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, browser: { ...actual.browser, launched: false } },
        imageKey,
      }),
    /browser/,
  );
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, docker: { reachable: false, version: null } },
        imageKey,
      }),
    /Docker/,
  );
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, docker: { ...actual.docker, cliVersion: '28.0.0' } },
        imageKey,
      }),
    /Docker/,
  );
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, redis: { ping: 'PONG', image: 'redis:latest' } },
        imageKey,
      }),
    /Redis/,
  );
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, redis: { ping: 'FAILED' } },
        imageKey,
      }),
    /Redis/,
  );
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock,
        actual: { ...actual, watch: { event: null, linuxVolume: true } },
        imageKey,
      }),
    /watch/,
  );
  assert.throws(() => validateVerificationEnvironment({ lock, actual, imageKey: 'sha256:wrong' }), /image/);
  assert.throws(
    () =>
      validateVerificationEnvironment({
        lock: { ...lock, browser: { ...lock.browser, version: '153.0.0.0' } },
        actual,
        imageKey,
      }),
    /image/,
  );
});

test('rejects a lock with tampered download hashes', () => {
  const lock = loadEnvironmentLock(lockPath);
  const recipe = readFileSync(dockerfilePath);
  assert.throws(
    () =>
      imageKeyFor(
        {
          ...lock,
          node: { ...lock.node, primary: { ...lock.node.primary, sha256: '' } },
        },
        recipe,
      ),
    /sha256/,
  );
  assert.throws(
    () =>
      imageKeyFor(
        {
          ...lock,
          platform: { ...lock.platform, arch: 'amd64' },
        },
        recipe,
      ),
    /arm64/,
  );
  assert.notEqual(
    imageKeyFor(lock, recipe),
    imageKeyFor(
      {
        ...lock,
        bun: { ...lock.bun, '1.4.0': { ...lock.bun['1.4.0'], sha256: '0'.repeat(64) } },
      },
      recipe,
    ),
  );
  assert.match(lock.browser.url, /\/linux-arm64\/chrome-linux-arm64\.zip$/);
  assert.match(lock.docker.url, /\/aarch64\/docker-28\.3\.3\.tgz$/);
});
