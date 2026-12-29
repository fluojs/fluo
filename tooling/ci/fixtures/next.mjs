import { createHash } from 'node:crypto';

// Reduced wire fixture, not a Next installation. The Docker transport test
// executes a real node:test child announcing the same retained file roles.
export function nextFixture(runtime, attempt) {
  const suffix = createHash('sha256').update(attempt).digest('hex').slice(0, 6);
  const evidence = `/workspace/.omo/platform-nextjs-e2e-${suffix}`;
  const node = `/opt/node/${runtime.slice(1)}/bin/node`;
  const next = '/workspace/node_modules/next/dist/bin/next';
  const bind = ['--hostname', '127.0.0.1', '--port', '0'];
  const address = 'http://127.0.0.1:41235';
  const server = [node, next, 'start', ...bind];
  const stopped = { code: 143, signal: null };
  const setup = [
    [node, next, 'dev', '--turbopack', ...bind],
    [node, '--input-type=module', '-e', ''],
    [node, next, 'build', '--turbopack'],
  ].map((command) => ({ command, code: 0, signal: null }));
  const report = {
    evidence,
    node: runtime,
    compiler: 'scoped',
    commands: [...setup, { command: server, address }],
    exits: [...setup, ...Array.from({ length: 3 }, () => ({ command: server, ...stopped }))],
    cleanup: { children: 6, settled: 6, gateClosed: true, appRemoved: true, heldLoads: 0, failures: [] },
    bootstrapFailureCleanup: stopped,
    http: ['app', 'pages'].map((route) => ({
      route: `/api/${route}/health`,
      status: 500,
      expectedBootstrapFailure: true,
    })),
  };
  const contents = {
    'report.json': JSON.stringify(report),
    'dev.log': 'NEXT_DIAGNOSTIC_FIXTURE',
    'exports.log': `file://${evidence}/app/node_modules/@fluojs/core/dist/index.js`,
    'build.log': 'fixture build',
    'server.log': `Local: ${address}`,
    'second-process.log': 'fixture isolated',
    'bootstrap-failure.log': 'FLUO_E2E_EXPECTED_BOOTSTRAP_FAILURE',
  };
  const files = Object.entries(contents).map(([name, bytes]) => ({
    name,
    size: Buffer.byteLength(bytes),
    digest: createHash('sha256').update(bytes).digest('hex'),
  }));
  return { contents, snapshot: { evidence, files } };
}
