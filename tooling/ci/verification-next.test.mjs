import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { fixtureMarker } from './fixtures/command-capture.mjs';
import { evidence } from './fixtures/evidence.mjs';
import { nextFixture } from './fixtures/next.mjs';
import { digest } from './local-verification.mjs';

for (const defect of ['old only', 'mixed', 'missing', 'missing log', 'extra reference', 'different log']) {
  test(`Next: ${defect} even with current digest references -> refuse`, (t) => {
    const fixture = evidence(t);
    const task = fixture.task('packages-1');
    const report = task.observations.find((item) => item.scope === 'next');
    const earlier = nextFixture(report.runtime, 'previous');
    const replace = (file) => {
      const path = `packages-1-diagnostics/source-0/${file.name}`;
      mkdirSync(join(fixture.output, path, '..'), { recursive: true });
      writeFileSync(join(fixture.output, path), earlier.contents[file.name]);
      return { path, size: file.size, digest: file.digest };
    };
    switch (defect) {
      case 'old only':
        rmSync(join(fixture.output, 'packages-1-diagnostics/source-1'), { recursive: true });
        task.diagnostics = earlier.snapshot.files.map(replace);
        break;
      case 'mixed':
        task.diagnostics.push(...earlier.snapshot.files.map(replace));
        break;
      case 'missing':
        rmSync(join(fixture.output, 'packages-1-diagnostics'), { recursive: true });
        task.diagnostics = [];
        break;
      case 'missing log':
        rmSync(join(fixture.output, task.diagnostics.pop().path));
        break;
      case 'extra reference':
        task.diagnostics.push(task.diagnostics[0]);
        break;
      case 'different log': {
        const log = task.diagnostics.find((item) => item.path.endsWith('/dev.log'));
        const bytes = 'OTHER ATTEMPT';
        writeFileSync(join(fixture.output, log.path), bytes);
        Object.assign(log, { size: bytes.length, digest: digest(bytes) });
        break;
      }
    }

    const checked = fixture.inspect(task);

    assert.equal(checked.matches, false);
    assert.equal(checked.local.valid, false);
    assert.throws(checked.native, /diagnostic/u);
  });
}

for (const [defect, mutate] of [
  [
    'operation failed',
    (report) => {
      report.operationFailure = 'FLUO_E2E_EXPECTED_OPERATION_FAILURE';
    },
  ],
  [
    'app survived',
    (report) => {
      report.cleanup.appRemoved = false;
    },
  ],
  [
    'gate open',
    (report) => {
      report.cleanup.gateClosed = false;
    },
  ],
  [
    'cleanup failed',
    (report) => {
      report.cleanup.failures.push('timeout');
    },
  ],
  [
    'child not settled',
    (report) => {
      report.cleanup.settled--;
    },
  ],
  [
    'wrong source',
    (report) => {
      report.evidence += '-other';
    },
  ],
  [
    'child failed',
    (report) => {
      report.exits[1].code = 1;
    },
  ],
  [
    'missing failure control',
    (report) => {
      delete report.bootstrapFailureCleanup;
    },
  ],
]) {
  test(`Next: ${defect} with regenerated event and marker -> verify the underlying report`, (t) => {
    const fixture = evidence(t);
    const task = fixture.task('packages-1');
    const row = task.observations.find((item) => item.scope === 'next');
    const file = task.diagnostics.find((item) => item.path.endsWith('/report.json'));
    const path = join(fixture.output, file.path);
    const report = JSON.parse(readFileSync(path));
    mutate(report);
    const bytes = JSON.stringify(report);
    writeFileSync(path, bytes);
    const reference = { digest: digest(bytes), size: Buffer.byteLength(bytes) };
    Object.assign(file, reference);
    Object.assign(
      row.next.files.find((item) => item.name === 'report.json'),
      reference,
    );
    fixture.events(task, row);
    fixture.rewrite(task, task.logs[row.index].path, `ℹ Evidence: ${row.next.evidence}\n${fixtureMarker(row)}`);

    const checked = fixture.inspect(task);

    assert.equal(checked.local.valid, false);
    assert.throws(checked.native, /diagnostic Next/u);
  });
}
