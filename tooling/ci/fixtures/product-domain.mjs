import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureFixture, nestedMarkers, notice } from './command-capture.mjs';
import { productDomainPlan } from '../react-product-acceptance.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

import { browserFiles, productionOnlyCases, reportFixture } from './browser-reports.mjs';

export function domainFixture(
  root,
  domain,
  { head, tree, output = root, executable = process.execPath, observations = [] },
) {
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
  const inputPaths = [
    'pnpm-lock.yaml',
    'integration-apps/react-vite-ssr/package.json',
    'integration-apps/react-vite-ssr/vite.client.config.ts',
    'integration-apps/react-vite-ssr/vite.server.config.ts',
    'integration-apps/react-vite-ssr/playwright.config.ts',
    'integration-apps/react-vite-ssr/playwright.reliability.config.ts',
    'tooling/ci/react-product-acceptance.mjs',
  ];
  const repo = fileURLToPath(new URL('../../..', import.meta.url));
  const inputDigests = Object.fromEntries(inputPaths.map((path) => [path, digest(readFileSync(join(repo, path)))]));
  const capture = captureFixture(output, save);
  const planned = productDomainPlan(domain, output);
  const browser = (id, args, cwd) => {
    const data = reportFixture(id);
    const test = args.includes('test:reliability')
      ? ['test', '--config', 'playwright.reliability.config.ts', ...args.slice(3)]
      : args.slice(args.indexOf('playwright') + 1);
    const argv = [executable, `${cwd}/node_modules/@playwright/test/cli.js`, ...test];
    const configFile = resolve(cwd, test[test.lastIndexOf('--config') + 1]);
    const projects = data.suites[0].suites[0].specs[0].tests.map((item) => ({ name: item.projectName }));
    data.config = { argv, configFile, projects, shard: null };
    const observation = observations.find((item) => item.cases.some((test) => test.surface === id));
    observation?.browserRuns.push({
      argv,
      cwd,
      configFile,
      projects: projects.map((item) => item.name),
      shard: null,
      selection: data.suites[0].suites.flatMap((suite) =>
        suite.specs.flatMap((spec) =>
          spec.tests.map(({ projectName }) => [
            `${id.startsWith('packed-') ? '' : 'integration-apps/react-vite-ssr/'}tests/${spec.file}`,
            `${id.startsWith('packed-') ? '' : `${output}/${id}-report.json`}:${JSON.stringify([spec.file, spec.title, projectName])}`,
            spec.title,
            projectName,
          ]),
        ),
      ),
      surface: id,
      startTime: data.stats.startTime,
      duration: data.stats.duration,
    });
    return data;
  };
  const commands = [];
  const checks = [];
  const journeys = [];
  let nested = '';
  let packagedReceipt;
  if (domain === 'starters') {
    const artifactEntry = (key, value, role) => {
      const name = `${role}${value.replaceAll('/', '-')}-fixture${key === 'name' ? '.tgz' : ''}`;
      const reference = save(`packed-product/${name}`, `fixture artifact ${value}\n`);
      return {
        [key]: value,
        artifact: join(output, reference.path),
        sha256: reference.sha256,
        bytes: statBytes(reference),
      };
    };
    const statBytes = (reference) => readFileSync(join(root, reference.path)).length;
    const rejectionDiagnostics = {
      'missing-module':
        '/consumer/src/app.ts:126:5: Browser module ./absent-page.tsx is not in the frozen tsconfig graph; use its build-mapped module literal.',
      'duplicate-route': 'Duplicate route registration detected for GET:/products/third:<none>.',
      'invalid-route':
        '@GET() path "/third/:" is invalid at segment ":": Parameter names must match /[a-zA-Z_][a-zA-Z0-9_]*/. Only literal segments and full-segment ":param" placeholders are supported.',
      'negative-types': [
        [3, 1, 2322],
        [4, 1, 2322],
        [5, 1, 7053],
        [6, 1, 2322],
        [7, 1, 2322],
        [9, 1, 2322],
        [12, 17, 2345],
      ]
        .map(
          ([line, column, code]) =>
            `src/acceptance-negative.ts(${line},${column}): error TS${code}: Argument is not assignable.`,
        )
        .join('\n'),
    };
    const packed = {
      head,
      source: { head, tree, clean: true },
      status: 'passed',
      product: true,
      attempt: 'fixture',
      target: { projectName: 'starter-react-vite-ssr', starter: 'react-vite-ssr' },
      directory: '/consumer',
      lockedGraph: { snapshotSha256: 'c'.repeat(64), installedLockfileSha256: 'd'.repeat(64) },
      tarballs: ['core', 'http', 'platform-fastify', 'react', 'runtime', 'validation', 'cli', 'testing', 'vite'].map(
        (name) => artifactEntry('name', `@fluojs/${name}`, ''),
      ),
      installedFiles: [
        'client.js',
        'client.d.ts',
        'client/form.js',
        'client/form.d.ts',
        'client/form-store.js',
        'client/form-transport.js',
        'client/store.js',
      ].map((file) => artifactEntry('file', file, 'installed-')),
      installedTemplates: [
        'src/catalog.ts',
        'src/page-products.tsx',
        'tests/background-interactions.spec.ts',
        'tests/form-control.ts',
        'tests/product-acceptance.spec.ts',
        'tests/product-faults.spec.ts',
        'tests/product-authoring.spec.ts',
        'src/app.ts',
        'src/react-app.tsx',
        'src/session-controls.tsx',
        'src/page-admin.tsx',
      ].map((file) => artifactEntry('file', file, 'template-')),
      authoring: {
        authored: ['src/page-acceptance.tsx', 'src/app.ts'],
        manualWiring: [],
        generated: ['src/generated/react-pages.ts'],
        validationFiles: ['src/acceptance-negative.ts'],
        files: ['src/page-acceptance.tsx', 'src/app.ts'].map((path) => artifactEntry('path', path, 'authored-')),
        journeys: {
          authenticatedCrud: {
            authored: ['src/catalog.ts', 'src/page-products.tsx', 'src/app.ts'],
            reused: ['src/react-app.tsx', 'src/session-controls.tsx'],
            manualWiring: [],
            generated: ['src/generated/react-pages.ts'],
          },
          jukebox: {
            authored: [],
            reused: ['src/page-admin.tsx', 'src/catalog.ts', 'src/react-app.tsx', 'src/session-controls.tsx'],
            manualWiring: [],
            generated: ['src/generated/react-pages.ts'],
          },
        },
      },
      commands: [],
    };
    const projection = save('packed-product/authored-projection-fixture.ts', 'fixture generated projection\n');
    packed.authoring.generatedArtifact = join(output, projection.path);
    packed.authoring.generatedSha256 = projection.sha256;
    const labels = [
      'starter-provision',
      'starter-typegen',
      'starter-types',
      'authoring-missing-module-rejection',
      'authoring-duplicate-route-rejection',
      'authoring-invalid-route-rejection',
      'authoring-negative-types',
      'authoring-positive-types',
      'authoring-positive-compile',
      'packed-dev',
      'starter-tests',
      'starter-build',
      'packed-production',
      'packed-deployment',
    ];
    const productionUrl = 'http://127.0.0.1:43127';
    const productionConfig = '/consumer/.fluo-packed-production-fixture.config.mjs';
    const config = save(
      'packed-product/packed-production-config-fixture.mjs',
      `import config from './playwright.config.ts';\n` +
        `export default { ...config, metadata: { ...config.metadata, ownedProductionURL: ${JSON.stringify(productionUrl)} }, webServer: undefined, use: { ...config.use, baseURL: ${JSON.stringify(productionUrl)} } };\n`,
    );
    packed.productionServer = {
      command: [executable, 'dist/server/main.js'],
      cwd: packed.directory,
      env: { PORT: '0', FLUO_REACT_TEST_READY: '1', FLUO_REACT_FORM_TEST_SERVER: '1' },
      pid: 12345,
      ready: { pid: 12345, url: productionUrl },
      active: false,
      close: true,
      stopRequested: true,
      cancelled: false,
      forced: false,
      exit: 0,
      signal: null,
      config: { path: productionConfig, artifact: join(output, config.path), sha256: config.sha256 },
    };
    for (const label of labels) {
      const rejection = Object.keys(rejectionDiagnostics).find(
        (kind) =>
          label === `authoring-${kind}-rejection` ||
          (kind === 'negative-types' && label === 'authoring-negative-types'),
      );
      const report = browserFiles[label] ? { path: `packed-product/${label}-${packed.attempt}.json` } : undefined;
      const args =
        label === 'starter-provision'
          ? ['packages/cli/scripts/local-test-env.mjs', 'create', 'starter-react-vite-ssr']
          : label === 'authoring-negative-types'
            ? ['exec', 'tsc', '-p', 'tsconfig.json', '--noEmit']
            : report
              ? [
                  'exec',
                  'playwright',
                  'test',
                  '--config',
                  label === 'packed-production' ? productionConfig : 'playwright.config.ts',
                  '--workers=1',
                  '--reporter=json',
                  `--output=${join(output, 'packed-product', `${label}-${packed.attempt}`)}`,
                  ...(label === 'packed-deployment'
                    ? ['tests/deployment-transition.spec.ts']
                    : [
                        'tests/production-hydration.spec.ts',
                        'tests/background-interactions.spec.ts',
                        'tests/session-transition.spec.ts',
                        'tests/navigation-guard.spec.ts',
                        'tests/product-acceptance.spec.ts',
                        'tests/product-faults.spec.ts',
                        'tests/product-authoring.spec.ts',
                        '--grep-invert',
                        label === 'packed-dev'
                          ? productionOnlyCases[0]
                          : 'updates a React component|retains the document and worker|reloads a shared graph|rebuilds the installed dev process',
                      ]),
                ]
              : [
                  label === 'starter-tests'
                    ? 'test'
                    : label === 'starter-build'
                      ? 'build'
                      : ['starter-types', 'authoring-positive-compile'].includes(label)
                        ? 'typecheck'
                        : 'typegen',
                ];
      const env =
        label === 'starter-provision'
          ? {
              FLUO_CLI_SANDBOX_ROOT: packed.directory,
              FLUO_CLI_SANDBOX_STARTER: 'react-vite-ssr',
              FLUO_CLI_SANDBOX_DEPENDENCIES: 'locked',
              FLUO_CLI_SANDBOX_PROFILE: 'smoke',
            }
          : report
            ? {
                FLUO_PRODUCT_ACCEPTANCE: '1',
                ...(label === 'packed-dev' ? { FLUO_REACT_STARTER_SERVER_COMMAND: 'dev' } : {}),
                FLUO_REACT_STARTER_TEST_PORT: label === 'packed-production' ? new URL(productionUrl).port : '0',
                ...(label === 'packed-production' ? { FLUO_REACT_READY_URL: productionUrl } : {}),
                PLAYWRIGHT_JSON_OUTPUT_NAME: join(output, report.path),
              }
            : {};
      if (report) {
        const data = browser(label, args, packed.directory);
        if (label === 'packed-production')
          data.config.metadata = { actualWorkers: 1, ownedProductionURL: productionUrl };
        report.sha256 = save(report.path, data).sha256;
      }
      const invocation = { executable: label === 'starter-provision' ? executable : 'pnpm', args, env };
      const cwd = label === 'starter-provision' ? '/workspace' : packed.directory;
      const exit = rejection ? (rejection === 'negative-types' ? 2 : 1) : 0;
      const evidence = capture(`packed-product/${label}-${packed.attempt}`, invocation, {
        stdout: `${rejection ? rejectionDiagnostics[rejection] : label}\n`,
        stderr: nestedMarkers(observations, label),
        cwd,
        exit,
      });
      nested += notice(evidence, exit);
      packed.commands.push({
        label,
        command: [invocation.executable, ...args],
        cwd,
        env,
        exit,
        evidence,
        close: true,
        signal: null,
        expectedRejection: Boolean(rejection),
        elapsedMs: 1,
        log: evidence.log.path,
        logSha256: evidence.log.sha256,
        ...(report ? { browserReport: join(output, report.path), browserReportSha256: report.sha256 } : {}),
      });
    }
    const server = packed.productionServer;
    server.evidence = capture(
      `packed-product/packed-production-server-${packed.attempt}`,
      { executable, args: server.command.slice(1), env: server.env },
      { cwd: server.cwd, stdout: `FLUO_REACT_READY ${productionUrl}\n`, stderr: '' },
    );
    server.log = server.evidence.log.path;
    server.logSha256 = server.evidence.log.sha256;
    nested += notice(server.evidence);
    packagedReceipt = save(`packed-product/pack-release-${packed.attempt}.json`, packed);
    for (const id of ['packed-dev', 'packed-production', 'packed-deployment']) {
      const entry = packed.commands.find((command) => command.label === id);
      journeys.push({
        id,
        head,
        status: 'passed',
        exitCode: entry.exit,
        elapsedMs: entry.elapsedMs,
        command: entry.command.join(' '),
        env: entry.env,
        log: { path: `packed-product/${id}-${packed.attempt}.log`, sha256: entry.logSha256 },
        browserReport: { path: `packed-product/${id}-${packed.attempt}.json`, sha256: entry.browserReportSha256 },
        packagedReceipt,
      });
    }
  }
  const record = (id, command) => {
    const invocation = {
      ...command,
      executable: command.executable === process.execPath ? executable : command.executable,
    };
    const evidence = capture(id, invocation, {
      cwd: '/workspace',
      stdout: id === 'packed-product' ? nested : `fixture execution ${id}\n`,
      stderr: nestedMarkers(observations, id),
    });
    return {
      id,
      head,
      status: 'passed',
      exitCode: 0,
      signal: null,
      elapsedMs: 1,
      evidence,
      command: [invocation.executable, ...command.args].join(' '),
      env: command.env,
      log: { path: `${id}.log`, sha256: evidence.log.sha256 },
    };
  };
  for (const command of planned) {
    const data =
      command.browserReport && browser(command.id, command.args, '/workspace/integration-apps/react-vite-ssr');
    const observed = record(command.id, command);
    if (data) observed.browserReport = save(command.browserReport, data);
    if (command.id.endsWith('-build'))
      observed.artifacts = [
        save(`${command.id}-identity.json`, {
          head,
          command: observed.command,
          env: command.env,
          inputDigests,
          identity: { 'dist/client/.vite/manifest.json': 'a'.repeat(64), 'dist/server/main.js': 'b'.repeat(64) },
        }),
      ];
    if (command.id === 'packed-product') {
      observed.packagedReceipt = packagedReceipt;
      checks.push({ ...structuredClone(observed), id: 'packed-authoring' });
    }
    commands.push(observed);
    checks.push(structuredClone(observed));
  }
  checks.push(...journeys);
  return {
    version: 1,
    issue: 3879,
    head,
    source: { head, tree, clean: true },
    inputDigests,
    runtime: { node: process.version, executable, platform: process.platform, arch: process.arch, pnpm: '12.31.0' },
    restoration:
      domain === 'starters'
        ? { status: 'not-needed' }
        : {
            ...record(
              'deployment-restore',
              planned.find((command) => command.id === 'ordinary-build'),
            ),
            closed: true,
            cancelled: false,
            forced: false,
            preparation: { suite: 'ordinary' },
          },
    status: 'domain-evidence-complete',
    domain,
    commands,
    checks,
    artifacts,
  };
}
