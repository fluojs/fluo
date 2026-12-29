import { join } from 'node:path';
import { inventoryMarker } from '../verification-origin.mjs';
import { captureClock } from './clock.mjs';

export function fixtureMarker(report, cases = report.cases) {
  return `\n# fluo-${report.runner}-inventory ${inventoryMarker(report, cases)}\n`;
}

export function nestedMarkers(records, id) {
  return records
    .map((record) => {
      if (record.scope === 'product' || record.scope.startsWith('packed:')) {
        const cases = record.cases.filter((item) => item.surface === id);
        return cases.length ? fixtureMarker(record, cases) : '';
      }
      const owner = { workspace: 'source-http', typegen: 'typegen-tests', packed: 'starter-tests' }[record.scope];
      return (owner ?? 'packed-cold-dev') === id ? fixtureMarker(record) : '';
    })
    .join('');
}

export function captureFixture(output, save) {
  const interval = captureClock();
  return (name, command, { stdout, stderr, cwd, exit = 0 }) => {
    const record = (path, text) => {
      const bytes = Buffer.byteLength(text);
      const file = save(path, text);
      if (!bytes) file.bytes = 0;
      return { path: join(output, path), bytes, sha256: file.sha256 };
    };
    const streams = {
      stdout: record(`${name}.stdout.raw.log`, stdout),
      stderr: record(`${name}.stderr.raw.log`, stderr),
      log: record(`${name}.log`, stdout + stderr),
    };
    const time = interval(name);
    const receipt = record(
      `${name}.command-receipt.json`,
      JSON.stringify({
        version: 1,
        complete: true,
        executable: command.executable,
        args: command.args,
        cwd,
        env: command.env,
        exit_code: exit,
        signal: null,
        closed: true,
        cancelled: false,
        forced: false,
        ...time,
        ...streams,
      }),
    );
    return { receipt, ...streams, duration: time.duration_ms };
  };
}

export function notice(evidence, exit = 0) {
  return `${JSON.stringify({
    kind: 'command-evidence',
    receipt: evidence.receipt,
    exit_code: exit,
    signal: null,
    closed: true,
    cancelled: false,
    duration_ms: evidence.duration,
  })}\n`;
}
