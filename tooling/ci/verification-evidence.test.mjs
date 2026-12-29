import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureMarker } from './fixtures/command-capture.mjs';
import { evidence } from './fixtures/evidence.mjs';

function rejects({ local, native }, reason) {
  assert.throws(native, reason);
  assert.equal(local.valid, false);
  assert.match(local.reason, reason);
}

for (const [id, defect, mutate] of [
  [
    'static',
    'missing task start',
    (task) => {
      delete task.startedAt;
    },
  ],
  [
    'static',
    'malformed completion',
    (task) => {
      task.completedAt = '2026-09-15';
    },
  ],
  [
    'static',
    'no command end',
    (task) => {
      delete task.commands[0].finishedAt;
    },
  ],
  [
    'static',
    'overlapping commands',
    (task) => {
      task.commands[1].startedAt = task.commands[0].startedAt;
    },
  ],
  [
    'static',
    'reversed interval',
    (task) => {
      task.commands[1].finishedAt = task.startedAt;
    },
  ],
  [
    'compatibility-floor-1',
    'previous report and command',
    (task, fixture) => {
      const report = task.observations[0];
      const file = `${task.taskId}-vitest.json`;
      const prior = JSON.parse(readFileSync(join(fixture.output, file)));
      prior.startTime -= 86_400_000;
      for (const suite of prior.testResults) {
        suite.startTime -= 86_400_000;
        suite.endTime -= 86_400_000;
      }
      report.nativeDigest = fixture.rewrite(task, file, JSON.stringify(prior));
      fixture.events(task, report);
      const command = task.commands[report.index];
      for (const key of ['startedAt', 'finishedAt'])
        command[key] = new Date(Date.parse(command[key]) - 86_400_000).toISOString();
    },
  ],
]) {
  test(`receipt and aggregate: ${defect} -> reject task timeline`, (t) => {
    const fixture = evidence(t);
    const task = fixture.task(id);
    mutate(task, fixture);

    const checked = fixture.inspect(task);

    rejects(checked, /task timeline/u);
    assert.equal(checked.matches, false);
  });
}

test('local receipt: host commands must fit its clock, not the Linux task clock', (t) => {
  const fixture = evidence(t, { changedFiles: ['docs/guide.md'] });
  const { receipt } = fixture;
  const host = receipt.hostChecks;
  const [{ startedAt, finishedAt }] = host.commands;
  const check = (start, end, accepted) => {
    receipt.startedAt = start;
    receipt.completedAt = end;
    const checked = fixture.inspect(host);
    assert.equal(checked.local.valid, accepted, checked.local.reason);
    assert.equal(checked.matches, accepted);
    if (!accepted) assert.match(checked.local.reason, /host timeline/u);
    assert.doesNotThrow(checked.native);
  };

  check(new Date(Date.parse(startedAt) + 1).toISOString(), finishedAt, false);
  check(startedAt, new Date(Date.parse(finishedAt) - 1).toISOString(), false);
  check(startedAt, finishedAt, true);
});

test('receipt and aggregate: complete nested captures -> both accept the same artifacts', (t) => {
  const fixture = evidence(t);

  const { local, native, matches } = fixture.inspect(fixture.task('react-product'));

  assert.deepEqual(local, { valid: true });
  assert.equal(matches, true);
  assert.equal(native().length, 25);
});

test('extended: locked and fresh matrix commands -> both browser inventories remain independently admissible', (t) => {
  const fixture = evidence(t, { profile: 'extended' });

  const checked = fixture.inspect(fixture.task('starters'));

  assert.deepEqual(checked.local, { valid: true });
  assert.equal(checked.matches, true);
  assert.deepEqual(
    checked.native().map((task) => task.taskId),
    fixture.receipt.taskResults.map((task) => task.taskId),
  );
});

for (const [task, scope, defect, reason] of [
  ['react-product', 'workspace', 'foreign ID', /vitest inventory/iu],
  ['react-product', 'workspace', 'filter', /vitest invocation/iu],
  ['compatibility-next-smoke', 'starter-app', 'filter', /vitest invocation/iu],
  ['compatibility-floor-smoke', 'starter-app:generated', 'foreign ID', /vitest inventory/iu],
  ['starters', 'typegen', 'filter', /vitest invocation/iu],
  ['starters', 'packed', 'foreign ID', /vitest inventory/iu],
  ['react-product', 'product', 'foreign ID', /browser execution identity/iu],
  ['starters', 'packed:production', 'foreign ID', /browser execution identity/iu],
]) {
  test(`nested ${task}/${scope}: rehashed ${defect} -> rejected by the owning command`, (t) => {
    const fixture = evidence(t);
    const result = fixture.task(task);
    const report = result.observations.find((item) => item.scope === scope);
    if (defect === 'filter') report.argv.push('-t', 'foreign');
    else {
      const first = report.cases[0];
      first.id = `${first.id}-foreign`;
      report.declared[0] = JSON.stringify([first.file, first.id]);
    }
    fixture.events(result, report);

    rejects(fixture.inspect(result), reason);
  });
}

for (const [child, defect, change] of [
  ['source-http', 'cancelled', (raw) => Object.assign(raw, { exit_code: null, signal: 'SIGTERM', cancelled: true })],
  ['source-http', 'signalled', (raw) => Object.assign(raw, { exit_code: null, signal: 'SIGTERM' })],
  [
    'ordinary-browser',
    'foreign interval',
    (raw) => {
      raw.startedAt = '2026-09-13T00:00:00.000Z';
    },
  ],
  [
    'ordinary-browser',
    'overlapping build',
    (raw) => {
      raw.startedAt = '2026-09-14T00:00:00.050Z';
    },
  ],
  [
    'ordinary-build',
    'unfinished',
    (raw) => {
      raw.closed = false;
    },
  ],
  [
    'deployment-restore',
    'forced',
    (raw) => {
      raw.forced = true;
    },
  ],
  [
    'prepare-react-typegen',
    'different input',
    (raw) => {
      raw.args.push('--check');
    },
  ],
]) {
  test(`child receipt: ${child} ${defect} despite successful parent -> reject consistent rehash`, (t) => {
    const fixture = evidence(t);
    const result = fixture.domain('react-product', ({ product, replace, payload, result }) => {
      const file = `${child}.command-receipt.json`;
      const raw = payload(file);
      change(raw);
      const reference = replace(file, JSON.stringify(raw));
      for (const item of [...product.commands, ...product.checks, product.restoration]) {
        if (item.id === child) Object.assign(item.evidence.receipt, reference);
      }
      const log = result.logs.at(-1).path;
      const lines = readFileSync(join(fixture.output, log), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const notice = lines.find((item) => item.receipt.path.endsWith(`/${file}`));
      Object.assign(notice.receipt, reference);
      Object.assign(notice, {
        exit_code: raw.exit_code,
        signal: raw.signal,
        cancelled: raw.cancelled,
        closed: raw.closed,
      });
      fixture.rewrite(result, log, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
    });

    rejects(fixture.inspect(result), /child execution/iu);
  });
}

for (const defect of ['incomplete', 'duplicate', 'absent list']) {
  test(`Studio: ${defect} selection with a matching stream and events -> reject`, (t) => {
    const fixture = evidence(t);
    const result = fixture.task('studio');
    const report = result.observations[0];
    const run = report.browserRuns[0];
    switch (defect) {
      case 'incomplete':
        run.selection.push([report.cases[0].file, ':other', 'another', '']);
        break;
      case 'duplicate':
        run.selection.push(run.selection[0]);
        break;
      case 'absent list':
        delete run.selection;
        break;
    }
    fixture.events(result, report);
    fixture.rewrite(result, result.logs[report.index].path, fixtureMarker(report));

    const checked = fixture.inspect(result);

    rejects(checked, /Playwright selection/u);
    assert.equal(checked.matches, false);
  });
}

test('child receipt: command and check both omit raw evidence -> no success', (t) => {
  const fixture = evidence(t);
  const result = fixture.domain('react-product', ({ product }) => {
    for (const collection of [product.commands, product.checks])
      delete collection.find((item) => item.id === 'source-http').evidence;
  });

  rejects(fixture.inspect(result), /child execution/iu);
});

test('Playwright: exchanged IDs under a merged spec -> reject even when the first project still matches', (t) => {
  const fixture = evidence(t);
  const result = fixture.task('react-product');
  const report = result.observations.find((item) => item.scope === 'product');
  const [, firefox, webkit] = report.cases.filter((item) => item.surface === 'reliability-browser');
  assert.equal(firefox.name, webkit.name);
  assert.notEqual(firefox.project, webkit.project);
  [firefox.id, webkit.id] = [webkit.id, firefox.id];
  fixture.events(result, report);

  rejects(fixture.inspect(result), /Playwright inventory/u);
});

for (const [defect, mutate, reason] of [
  [
    'unexpected test in statistics',
    (report) => {
      report.stats.expected--;
      report.stats.unexpected++;
    },
    /browser statistics/iu,
  ],
  [
    'unplanned grep',
    (report) => {
      report.config.argv.push('--grep', 'unplanned');
    },
    /Playwright invocation/u,
  ],
  [
    'missing argv',
    (report) => {
      delete report.config.argv;
    },
    /Playwright invocation/u,
  ],
  [
    'foreign config',
    (report) => {
      report.config.configFile = '/other';
    },
    /Playwright invocation/u,
  ],
  [
    'stale stats',
    (report) => {
      report.stats.startTime = '2026-09-13T00:00:00.100Z';
    },
    /Playwright timing/u,
  ],
  [
    'result out of window',
    (report) => {
      report.suites[0].suites[0].specs[0].tests[0].results[0].startTime = '2026-09-13T00:00:00.100Z';
    },
    /Playwright timing/u,
  ],
  [
    'invalid duration',
    (report) => {
      report.stats.duration = -1;
    },
    /Playwright timing/u,
  ],
  [
    'foreign spec ID',
    (report) => {
      report.suites[0].suites[0].specs[0].id = 'foreign';
    },
    /browser execution identity/iu,
  ],
]) {
  test(`browser report: ${defect} despite successful rows -> no success`, (t) => {
    const fixture = evidence(t);
    const result = fixture.domain('react-product', ({ product, replace, payload }) => {
      const file = 'ordinary-browser-report.json';
      const report = payload(file);
      mutate(report);
      const { sha256 } = replace(file, JSON.stringify(report));
      for (const item of [...product.commands, ...product.checks]) {
        if (item.browserReport?.path === file) item.browserReport.sha256 = sha256;
      }
    });

    rejects(fixture.inspect(result), reason);
  });
}

test('receipt: lint log deleted and replaced by install log -> both boundaries reject', (t) => {
  const fixture = evidence(t);
  const result = fixture.task('static');
  const lint = result.commands.findIndex((item) => item.command.argv[0] === 'lint');
  const { path } = result.logs[lint];
  rmSync(join(fixture.output, path));
  fixture.receipt.logs = fixture.receipt.logs.filter((item) => !item.path.endsWith(`/results/${path}`));
  result.logs[lint] = result.logs[0];

  const { local, native, matches } = fixture.inspect(result);

  assert.throws(native, /task command failed static/u);
  assert.equal(local.valid, false);
  assert.equal(matches, false);
});

test('receipt: unchanged log bytes with a different command index -> reject at both boundaries', (t) => {
  const fixture = evidence(t);
  const result = fixture.task('static');
  result.logs.at(-1).commandIndex = 0;

  const { local, native, matches } = fixture.inspect(result);

  assert.throws(native, /task command failed static/u);
  assert.equal(local.valid, false);
  assert.equal(matches, false);
});

test('capture: a missing terminal notice despite complete child files -> no success', (t) => {
  const fixture = evidence(t);
  const result = fixture.task('react-product');
  const log = result.logs.at(-1).path;
  const lines = readFileSync(join(fixture.output, log), 'utf8').split('\n');
  fixture.rewrite(result, log, lines.slice(1).join('\n'));

  rejects(fixture.inspect(result), /child execution mismatch: notice/u);
});

test('matrix: missing reporter marker despite unchanged cases -> no success', (t) => {
  const fixture = evidence(t);
  const result = fixture.task('compatibility-next-smoke');
  const index = result.commands.findIndex((item) => item.command.argv.includes('sandbox:matrix'));
  const path = result.logs[index].path;
  const text = readFileSync(join(fixture.output, path), 'utf8');
  fixture.rewrite(result, path, text.replace(/^# fluo-vitest-inventory .+$/mu, 'success'));

  rejects(fixture.inspect(result), /Vitest inventory/u);
});

for (const [id, scope, filter] of [
  ['studio', 'studio', ['--grep', 'fixture']],
  ['starters', 'matrix:dev', ['--project', 'chrome']],
]) {
  test(`Playwright: ${scope} unplanned selector with consistent events -> reject`, (t) => {
    const fixture = evidence(t);
    const result = fixture.task(id);
    const report = result.observations.find((item) => item.scope === scope);
    report.browserRuns[0].argv.push(...filter);
    fixture.events(result, report);
    if (scope === 'studio') fixture.rewrite(result, result.logs[report.index].path, fixtureMarker(report));

    const checked = fixture.inspect(result);

    rejects(checked, /Playwright invocation/u);
    if (scope === 'studio') assert.equal(checked.matches, false);
  });
}
