import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util';

const files = [
  'report.json',
  'dev.log',
  'exports.log',
  'build.log',
  'server.log',
  'second-process.log',
  'bootstrap-failure.log',
];
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const failure = (detail) => new TypeError(`verification execution mismatch: file ownership diagnostic ${detail}`);

function isRun(root, path) {
  return (
    typeof path === 'string' &&
    /^platform-nextjs-e2e-[\da-zA-Z]{6}$/u.test(basename(path)) &&
    path === join(root, '.omo', basename(path))
  );
}

function read(path) {
  if (realpathSync(path) !== path || !lstatSync(path).isFile()) throw failure(path);
  return readFileSync(path);
}

// Called in the actual Node reporter, before the task walks any directories.
// The cleanup regression also creates a directory, but announces no run.
export function nextSnapshot(root, announcements) {
  const [evidence] = announcements;
  if (announcements.length !== 1 || !isRun(root, evidence)) throw failure('Next announcement');
  return {
    evidence,
    files: files.map((name) => {
      const bytes = read(join(evidence, name));
      return { name, size: bytes.length, digest: digest(bytes) };
    }),
  };
}

function verifyReport(bytes, { evidence, runtime }) {
  const report = JSON.parse(bytes.get('report.json'));
  const { commands, exits, cleanup, bootstrapFailureCleanup } = report;
  if (
    report.evidence !== evidence ||
    report.node !== runtime ||
    report.compiler !== 'scoped' ||
    ['operationFailure', 'attempt', 'taskId', 'planDigest', 'status'].some((field) => Object.hasOwn(report, field)) ||
    !Array.isArray(commands) ||
    commands.length !== 4 ||
    !Array.isArray(exits) ||
    exits.length !== 6 ||
    cleanup?.children !== exits.length ||
    cleanup.settled !== exits.length ||
    cleanup.gateClosed !== true ||
    cleanup.appRemoved !== true ||
    cleanup.heldLoads !== 0 ||
    !isDeepStrictEqual(cleanup.failures, [])
  ) {
    throw failure('Next report or cleanup');
  }
  const node = `/opt/node/${runtime.slice(1)}/bin/node`;
  const next = commands[0].command[1];
  const bind = ['--hostname', '127.0.0.1', '--port', '0'];
  const server = [node, next, 'start', ...bind];
  const expected = [
    [node, next, 'dev', '--turbopack', ...bind],
    commands[1].command,
    [node, next, 'build', '--turbopack'],
    server,
    server,
    server,
  ];
  if (
    !next.endsWith('/next/dist/bin/next') ||
    !isDeepStrictEqual(expected[1].slice(0, 3), [node, '--input-type=module', '-e']) ||
    commands.some(
      (item, index) =>
        !isDeepStrictEqual(item.command, expected[index]) ||
        (index < 3 && (item.code !== 0 || item.signal !== null || item.error)),
    ) ||
    exits.some(
      (item, index) =>
        !isDeepStrictEqual(item.command, expected[index]) ||
        item.error ||
        !(
          (item.code === 0 && item.signal === null) ||
          (index >= 3 &&
            ((item.code === 143 && item.signal === null) || (item.code === null && item.signal === 'SIGTERM')))
        ),
    )
  )
    throw failure('Next child execution');
  // The last server deliberately fails lazy initialization. Its two HTTP
  // errors are passing assertions; an operation/cleanup failure is not.
  const last = exits.at(-1);
  const rejected = report.http.filter((item) => item.expectedBootstrapFailure);
  if (
    !isDeepStrictEqual(bootstrapFailureCleanup, { code: last.code, signal: last.signal }) ||
    !isDeepStrictEqual(
      rejected.map((item) => [item.route, item.status]),
      [
        ['/api/app/health', 500],
        ['/api/pages/health', 500],
      ],
    ) ||
    !bytes.get('exports.log').includes(pathToFileURL(join(evidence, 'app/node_modules/@fluojs')).href) ||
    !/^http:\/\/127\.0\.0\.1:\d+$/u.test(commands[3].address) ||
    !bytes.get('server.log').includes(commands[3].address) ||
    !bytes.get('bootstrap-failure.log').includes('FLUO_E2E_EXPECTED_BOOTSTRAP_FAILURE')
  ) {
    throw failure('Next bootstrap or server source');
  }
}

export function checkDiagnostics(result, root) {
  const diagnostics = result.diagnostics ?? [];
  const owners = result.commands.flatMap(({ command }, index) =>
    command.executable === 'pnpm' && command.argv.at(-1) === 'test:e2e' ? [index] : [],
  );
  const records = result.observations.filter((item) => item.scope === 'next' || item.next !== undefined);
  if (!owners.length && !diagnostics.length && !records.length) return;
  const [record] = records;
  const snapshot = record?.next;
  if (
    !result.taskId ||
    owners.length !== 1 ||
    records.length !== 1 ||
    record.index !== owners[0] ||
    record.runner !== 'node' ||
    record.scope !== 'next' ||
    !isRun(record.root, snapshot?.evidence) ||
    !isDeepStrictEqual(
      snapshot.files.map((file) => file.name),
      files,
    ) ||
    diagnostics.length !== files.length
  ) {
    throw failure('Next inventory');
  }
  const directory = dirname(diagnostics[0].path);
  if (dirname(directory) !== `${result.taskId}-diagnostics` || !/^source-(?:0|[1-9]\d*)$/u.test(basename(directory))) {
    throw failure(directory);
  }
  const captured = new Map();
  for (const { name, digest: hash, size } of snapshot.files) {
    const path = join(directory, name);
    const file = diagnostics.find((item) => item.path === path);
    if (
      !file ||
      file.digest !== hash ||
      file.size !== size ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      !/^[a-f0-9]{64}$/u.test(hash)
    )
      throw failure(path);
    if (!root) continue;
    const bytes = read(join(realpathSync(root), path));
    if (bytes.length !== size || digest(bytes) !== hash) throw failure(path);
    captured.set(name, bytes);
  }
  if (!root) return;
  const text = stripVTControlCharacters(
    read(join(realpathSync(root), `${result.taskId}-${record.index}.log`)).toString(),
  );
  const paths = Array.from(text.matchAll(/^ℹ Evidence: (.+)$/gmu), (match) => match[1]);
  if (!isDeepStrictEqual(paths, [snapshot.evidence])) throw failure('Next command source');
  verifyReport(captured, { evidence: snapshot.evidence, runtime: record.runtime });
}
