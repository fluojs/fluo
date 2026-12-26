import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { productDomainPlan } from '../react-product-acceptance.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

import { browserFiles, productionOnlyCases, reportFixture } from './browser-reports.mjs';

export function domainFixture(root, domain, { head, tree, output = root, executable = process.execPath }) {
  mkdirSync(root, { recursive: true });
  const artifacts = [];
  const save = (path, data) => {
    const bytes = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), bytes);
    const reference = { path, sha256: digest(bytes) };
    artifacts.push(reference);
    return reference;
  };
  const inputPaths = ['pnpm-lock.yaml', 'examples/react-vite-ssr/package.json',
    'examples/react-vite-ssr/vite.client.config.ts', 'examples/react-vite-ssr/vite.server.config.ts',
    'examples/react-vite-ssr/playwright.config.ts', 'examples/react-vite-ssr/playwright.reliability.config.ts',
    'tooling/ci/react-product-acceptance.mjs'];
  const repo = fileURLToPath(new URL('../../..', import.meta.url));
  const inputDigests = Object.fromEntries(inputPaths.map((path) => [path, digest(readFileSync(join(repo, path)))]));
  const commands = productDomainPlan(domain, output).map((command) => ({
    id: command.id, head, status: 'passed', exitCode: 0, signal: null, elapsedMs: 1,
    command: [command.executable === process.execPath ? executable : command.executable, ...command.args].join(' '), env: command.env,
    log: save(`${command.id}.log`, `fixture execution ${command.id}\n`),
    ...(command.browserReport ? { browserReport: save(command.browserReport, reportFixture(command.id)) } : {}),
    ...(command.id.endsWith('-build') ? { artifacts: [save(`${command.id}-identity.json`, {
      head, command: [command.executable, ...command.args].join(' '), env: command.env, inputDigests,
      identity: { 'dist/client/.vite/manifest.json': 'a'.repeat(64), 'dist/server/main.js': 'b'.repeat(64) },
    })] } : {}),
  }));
  const checks = structuredClone(commands);
  if (domain === 'starters') {
    const artifactEntry = (key, value) => {
      const reference = save(`packed-product/${value.replaceAll('/', '-')}`, `fixture artifact ${value}\n`);
      return { [key]: value, artifact: join(root, reference.path), sha256: reference.sha256, bytes: statBytes(reference) };
    };
    const statBytes = (reference) => readFileSync(join(root, reference.path)).length;
    const rejectionDiagnostics = {
      'missing-module': '/consumer/src/app.ts:126:5: Browser module ./absent-page.tsx is not in the frozen tsconfig graph; use its build-mapped module literal.',
      'duplicate-route': 'Duplicate route registration detected for GET:/products/third:<none>.',
      'invalid-route': '@GET() path "/third/:" is invalid at segment ":": Parameter names must match /[a-zA-Z_][a-zA-Z0-9_]*/. Only literal segments and full-segment ":param" placeholders are supported.',
      'negative-types': [[3, 1, 2322], [4, 1, 2322], [5, 1, 7053], [6, 1, 2322], [7, 1, 2322],
        [9, 1, 2322], [12, 17, 2345]].map(([line, column, code]) =>
        `src/acceptance-negative.ts(${line},${column}): error TS${code}: Argument is not assignable.`).join('\n'),
    };
    const packed = {
      head, source: { head, tree, clean: true }, status: 'passed', product: true, attempt: 'fixture',
      target: { projectName: 'starter-react-vite-ssr', starter: 'react-vite-ssr' }, directory: '/consumer',
      lockedGraph: { snapshotSha256: 'c'.repeat(64), installedLockfileSha256: 'd'.repeat(64) },
      tarballs: ['core', 'http', 'platform-fastify', 'react', 'runtime', 'validation', 'cli', 'testing', 'vite']
        .map((name) => artifactEntry('name', `@fluojs/${name}`)),
      installedFiles: ['client.js', 'client.d.ts', 'client/form.js', 'client/form.d.ts',
        'client/form-store.js', 'client/form-transport.js', 'client/store.js'].map((file) => artifactEntry('file', file)),
      installedTemplates: ['src/catalog.ts', 'src/page-products.tsx', 'tests/background-interactions.spec.ts',
        'tests/form-control.ts', 'tests/product-acceptance.spec.ts', 'tests/product-faults.spec.ts',
        'tests/product-authoring.spec.ts', 'src/app.ts', 'src/react-app.tsx', 'src/session-controls.tsx',
        'src/page-admin.tsx'].map((file) => artifactEntry('file', file)),
      authoring: {
        authored: ['src/page-acceptance.tsx', 'src/app.ts'], manualWiring: [],
        generated: ['src/generated/react-pages.ts'], validationFiles: ['src/acceptance-negative.ts'],
        files: ['src/page-acceptance.tsx', 'src/app.ts'].map((path) => artifactEntry('path', `authored/${path}`))
          .map((entry) => ({ ...entry, path: entry.path.slice('authored/'.length) })),
        journeys: {
          authenticatedCrud: { authored: ['src/catalog.ts', 'src/page-products.tsx', 'src/app.ts'],
            reused: ['src/react-app.tsx', 'src/session-controls.tsx'], manualWiring: [], generated: ['src/generated/react-pages.ts'] },
          jukebox: { authored: [], reused: ['src/page-admin.tsx', 'src/catalog.ts', 'src/react-app.tsx', 'src/session-controls.tsx'],
            manualWiring: [], generated: ['src/generated/react-pages.ts'] },
        },
      },
      commands: [],
    };
    const projection = save('packed-product/projection.ts', 'fixture generated projection\n');
    packed.authoring.generatedArtifact = join(root, projection.path);
    packed.authoring.generatedSha256 = projection.sha256;
    const labels = ['starter-provision', 'starter-typegen', 'starter-types', 'authoring-missing-module-rejection',
      'authoring-duplicate-route-rejection', 'authoring-invalid-route-rejection', 'authoring-negative-types',
      'authoring-positive-types', 'authoring-positive-compile', 'packed-dev', 'starter-tests', 'starter-build',
      'packed-production', 'packed-deployment'];
    const productionUrl = 'http://127.0.0.1:43127';
    const productionConfig = '/consumer/.fluo-packed-production-fixture.config.mjs';
    const config = save('packed-product/packed-production-config-fixture.mjs',
      `import config from './playwright.config.ts';\n`
      + `export default { ...config, metadata: { ...config.metadata, ownedProductionURL: ${JSON.stringify(productionUrl)} }, webServer: undefined, use: { ...config.use, baseURL: ${JSON.stringify(productionUrl)} } };\n`);
    packed.productionServer = {
      command: [process.execPath, 'dist/server/main.js'], cwd: packed.directory,
      env: { PORT: '0', FLUO_REACT_TEST_READY: '1', FLUO_REACT_FORM_TEST_SERVER: '1' },
      pid: 12345, ready: { pid: 12345, url: productionUrl }, active: false, close: true,
      stopRequested: true, cancelled: false, forced: false, exit: 0, signal: null,
      config: { path: productionConfig, artifact: join(root, config.path), sha256: config.sha256 },
    };
    for (const label of labels) {
      const rejection = Object.keys(rejectionDiagnostics).find((kind) => label === `authoring-${kind}-rejection`
        || kind === 'negative-types' && label === 'authoring-negative-types');
      const log = save(`packed-product/${label}.log`, `${rejection ? rejectionDiagnostics[rejection] : label}\n`);
      const report = browserFiles[label] ? save(`packed-product/${label}-${packed.attempt}.json`, reportFixture(label)) : undefined;
      const args = label === 'starter-provision'
        ? ['packages/cli/scripts/local-test-env.mjs', 'create', 'starter-react-vite-ssr']
        : label === 'authoring-negative-types' ? ['exec', 'tsc', '-p', 'tsconfig.json', '--noEmit']
        : report ? ['exec', 'playwright', 'test', '--config',
          label === 'packed-production' ? productionConfig : 'playwright.config.ts', '--workers=1', '--reporter=json',
          `--output=${join(root, 'packed-product', `${label}-${packed.attempt}`)}`,
          ...(label === 'packed-deployment' ? ['tests/deployment-transition.spec.ts']
            : ['tests/production-hydration.spec.ts', 'tests/background-interactions.spec.ts',
              'tests/session-transition.spec.ts', 'tests/navigation-guard.spec.ts', 'tests/product-acceptance.spec.ts',
              'tests/product-faults.spec.ts', 'tests/product-authoring.spec.ts', '--grep-invert',
              label === 'packed-dev' ? productionOnlyCases[0]
                : 'updates a React component|retains the document and worker|reloads a shared graph|rebuilds the installed dev process'])]
        : [label === 'starter-tests' ? 'test' : label === 'starter-build' ? 'build'
          : ['starter-types', 'authoring-positive-compile'].includes(label) ? 'typecheck' : 'typegen'];
      const env = label === 'starter-provision'
        ? { FLUO_CLI_SANDBOX_ROOT: packed.directory, FLUO_CLI_SANDBOX_STARTER: 'react-vite-ssr',
          FLUO_CLI_SANDBOX_DEPENDENCIES: 'locked', FLUO_CLI_SANDBOX_PROFILE: 'smoke' }
        : report ? { FLUO_PRODUCT_ACCEPTANCE: '1',
          ...(label === 'packed-dev' ? { FLUO_REACT_STARTER_SERVER_COMMAND: 'dev' } : {}),
          FLUO_REACT_STARTER_TEST_PORT: label === 'packed-production' ? new URL(productionUrl).port : '0',
          ...(label === 'packed-production' ? { FLUO_REACT_READY_URL: productionUrl } : {}),
          PLAYWRIGHT_JSON_OUTPUT_NAME: join(root, report.path) } : {};
      if (label === 'packed-production') {
        const data = reportFixture(label);
        data.config = {
          argv: [process.execPath, '/consumer/node_modules/@playwright/test/cli.js', ...args.slice(2)],
          configFile: productionConfig,
          metadata: { actualWorkers: 1, ownedProductionURL: productionUrl },
        };
        const bytes = Buffer.from(JSON.stringify(data));
        writeFileSync(join(root, report.path), bytes);
        report.sha256 = digest(bytes);
      }
      packed.commands.push({ label, command: [label === 'starter-provision' ? process.execPath : 'pnpm', ...args],
        cwd: packed.directory, env,
        exit: rejection ? rejection === 'negative-types' ? 2 : 1 : 0, signal: null,
        expectedRejection: Boolean(rejection), elapsedMs: 1, log: join(root, log.path), logSha256: log.sha256,
        ...(report ? { browserReport: join(root, report.path), browserReportSha256: report.sha256 } : {}) });
    }
    for (const [name, entry] of [
      ['packed-production-server', packed.productionServer],
      ['packed-production', packed.commands.find((entry) => entry.label === 'packed-production')],
    ]) {
      const stdout = save(`packed-product/${name}.stdout.raw.log`,
        name === 'packed-production-server' ? `FLUO_REACT_READY ${productionUrl}\n` : '46 passed\n');
      const stderr = save(`packed-product/${name}.stderr.raw.log`, '');
      stderr.bytes = 0;
      const log = name === 'packed-production-server'
        ? save(`packed-product/${name}.log`, `FLUO_REACT_READY ${productionUrl}\n`)
        : artifacts.find((reference) => reference.path === `packed-product/${name}.log`);
      const streams = Object.fromEntries(Object.entries({ stdout, stderr, log }).map(([key, reference]) =>
        [key, { path: join(root, reference.path), sha256: reference.sha256, bytes: statBytes(reference) }]));
      const execution = save(`packed-product/${name}.command-receipt.json`, {
        version: 1, complete: true, executable: entry.command[0], args: entry.command.slice(1),
        cwd: entry.cwd, env: entry.env, exit_code: entry.exit, signal: entry.signal,
        closed: true, cancelled: false, forced: false, duration_ms: 1, ...streams,
      });
      Object.assign(entry, { close: true, log: streams.log.path, logSha256: streams.log.sha256,
        evidence: { receipt: { path: join(root, execution.path), sha256: execution.sha256,
          bytes: statBytes(execution) }, ...streams } });
    }
    const reference = save('packed-product/pack-release-fixture.json', packed);
    commands.find((command) => command.id === 'packed-product').packagedReceipt = reference;
    checks.find((command) => command.id === 'packed-product').packagedReceipt = reference;
    checks.push({ ...checks.find((command) => command.id === 'packed-product'), id: 'packed-authoring' });
    for (const id of ['packed-dev', 'packed-production', 'packed-deployment']) {
      const entry = packed.commands.find((command) => command.label === id);
      checks.push({ id, head, status: 'passed', exitCode: entry.exit, elapsedMs: entry.elapsedMs,
        command: entry.command.join(' '), env: entry.env,
        log: { path: `packed-product/${id}.log`, sha256: entry.logSha256 },
        browserReport: { path: `packed-product/${id}-${packed.attempt}.json`, sha256: entry.browserReportSha256 },
        packagedReceipt: reference });
    }
  }
  return { version: 1, issue: 3879, head, source: { head, tree, clean: true }, inputDigests,
    runtime: { node: process.version, executable, platform: process.platform, arch: process.arch, pnpm: '10.4.1' },
    restoration: domain === 'starters' ? { status: 'not-needed' } : {
      status: 'passed', head, closed: true, exitCode: 0, signal: null,
      preparation: { suite: 'ordinary' }, log: save('deployment-restore.log', 'fixture normal deployment restore\n'),
    },
    status: 'domain-evidence-complete', domain, commands, checks, artifacts };
}
