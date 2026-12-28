import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { barrier } from './handoff-barrier.fixture.mjs';
import { publish } from './publish.mjs';

async function publishDuringStatus(lane, gate, effects) {
  const io = lane.lead();
  const { branch, owner, revision } = io.read();
  const { obs } = io.observe();
  return publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ owner, branch, obs, marker: null, tip: null }),
    current() {
      const view = io.current();
      if (io.read().pending) { gate.arm(); }
      view.obs.clean = lane.git('--no-optional-locks', 'status', '--porcelain', '-uall', '-z') === '';
      return view;
    },
    write: pending => io.write({ ...io.read(), pending, revision: revision + 1 }),
    execute: operation => effects.push(operation.effect),
  });
}

function exclusion(t, lane, kind) {
  const { checkout } = lane.lead().owner;
  const file = join(checkout, 'cache/inner/dep');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'keep');
  const info = join(checkout, '.git/info/exclude');
  writeFileSync(info, 'generated/\n');
  const source = join(kind === 'internal' ? checkout : lane.root, 'generated/repo-ignore');
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, 'cache/\n');
  switch (kind) {
    case 'home':
    case 'xdg': {
      const { HOME, XDG_CONFIG_HOME } = process.env;
      t.after(() => {
        if (HOME === undefined) { delete process.env.HOME; } else { process.env.HOME = HOME; }
        if (XDG_CONFIG_HOME === undefined) { delete process.env.XDG_CONFIG_HOME; }
        else { process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME; }
      });
      process.env.HOME = lane.root;
      const dir = join(lane.root, kind === 'home' ? '.config' : 'xdg');
      if (kind === 'home') { delete process.env.XDG_CONFIG_HOME; }
      else { process.env.XDG_CONFIG_HOME = dir; }
      mkdirSync(join(dir, 'git'), { recursive: true });
      const ignore = join(dir, 'git/ignore');
      renameSync(source, ignore);
      return ignore;
    }
    case 'include':
    case 'included target': {
      const config = join(lane.root, 'local config');
      lane.git('config', '--file', config, 'core.excludesFile', source);
      lane.git('config', '--local', 'include.path', config);
      return kind === 'include' ? config : source;
    }
    case 'symlink': {
      const link = join(lane.root, 'ignore link');
      symlinkSync(source, link);
      lane.git('config', '--local', 'core.excludesFile', link);
      return source;
    }
    case 'info':
    case 'absent':
      writeFileSync(info, 'generated/\ncache/\n');
      if (kind === 'info') { return info; }
      lane.git('config', '--local', 'core.excludesFile', `${source}.absent`);
      return `${source}.absent`;
    case 'internal':
    case 'external':
    case 'benign':
      lane.git('config', '--local', 'core.excludesFile', kind === 'internal' ? 'generated/repo-ignore' : source);
      return kind === 'benign' ? join(checkout, 'cache/inner/other') : source;
    default: throw new TypeError('Unexpected exclusion fixture');
  }
}

for (const [phase, kind] of [
  ...['release', 'admission', 'publish'].flatMap(phase =>
    ['internal', 'external', 'benign'].map(kind => [phase, kind])),
  ['release', 'xdg'], ['admission', 'home'], ['release', 'include'], ['publish', 'included target'],
  ['admission', 'symlink'], ['publish', 'absent'], ['admission', 'info'],
]) {
  test(`${phase}: ${kind} exclusion dependency stays bound through the last current view`, async t => {
    const lane = fixture(t);
    if (phase === 'publish') {
      await lane.verified();
      lane.update({ localRequested: false, review: { ...lane.read().facts.verification,
        policyDigest: lane.live.policyDigest, reviewDigest: digest(lane.read().revision) } });
    } else { await lane.candidate(); }
    const id = phase === 'admission' ? await lane.run('verify') : null;
    const io = lane.lead();
    const path = exclusion(t, lane, kind);
    assert.equal(lane.git('status', '--porcelain', '-uall'), '');
    assert.equal(lane.git('check-ignore', '-v', 'cache/inner/dep').endsWith('cache/\tcache/inner/dep'), true);
    const gate = barrier(lane, path, 'status');
    const benign = kind === 'benign';
    const effects = [];
    const lead = { ...io, current() {
      const view = io.current();
      if (io.read().attempt.binding) { gate.arm(); }
      view.obs.clean = lane.git('--no-optional-locks', 'status', '--porcelain', '-uall', '-z') === '';
      return view;
    } };
    try {
      if (phase === 'publish') {
        const result = await publishDuringStatus(lane, gate, effects);
        assert.deepEqual([result.status, effects], benign ? ['pending', ['push']] : ['blocked', []]);
      } else {
        lane.mode('hold');
        const result = id ? reconcileAttempt(id, lead) : dispatchAttempt(lane.request('verify'), lead).then(async start => {
          if (start.status === 'running') { await lane.finish(); }
          return start;
        });
        if (benign) { assert.equal((await result).status, id ? 'passed' : 'running'); }
        else { await assert.rejects(result, /changed during inspection/); }
      }
    } finally { await gate.finish(); }
    assert.equal(lane.git('status', '--porcelain', '-uall'), benign || kind === 'absent' ? '' : '?? cache/inner/dep');
    assert.equal(readFileSync(join(io.owner.checkout, 'cache/inner/dep'), 'utf8'), 'keep');
    if (phase === 'publish' || (benign && id)) { return; }
    const { attempt } = io.read();
    if (!benign) {
      if (id) { assert.equal(attempt.id, id); }
      else { assert.deepEqual(io.host.observe(attempt.id, attempt.input).checks, []); }
      renameSync(`${path}.held`, path);
    }
    assert.equal((await reconcileAttempt(attempt.id, io)).status, id || benign ? 'passed' : 'stopped');
  });
}

for (const phase of ['release', 'admission', 'publish']) {
  for (const [name, dir] of [
    ['colon', ':ignored/a/b'], ['ignored', 'ignored/a/b'], ['ordinary', 'scratch/a/b'],
    ['magic', ':(glob)ignored/a/b'], ['reinclude', 'generated/keep/ \nspace /nested'],
  ]) {
    test(`${phase}: ${name} directory changes after sampling follow Git visibility`, async t => {
      const lane = fixture(t);
      if (phase === 'publish') {
        await lane.verified();
        lane.update({ localRequested: false, review: { ...lane.read().facts.verification,
          policyDigest: lane.live.policyDigest, reviewDigest: digest(lane.read().revision) } });
      } else { await lane.candidate(); }
      const id = phase === 'admission' ? await lane.run('verify') : null;
      const io = lane.lead();
      const relative = `${dir}/new`;
      const path = join(io.owner.checkout, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(join(io.owner.checkout, '.git/info/exclude'), 'ignored/\ngenerated/*\n!generated/keep/\n');
      const gate = barrier(lane, path, 'status');
      const effects = [];
      const ignored = name === 'ignored';
      const lead = { ...io, write(next) {
        io.write(next);
        if (!id && next.attempt?.binding) { gate.arm(); }
      }, withLock(record) {
        if (id && io.read().attempt.close) { gate.arm(); }
        return io.withLock(record);
      } };
      try {
        if (phase === 'publish') {
          const result = await publishDuringStatus(lane, gate, effects);
          assert.deepEqual([result.status, effects], ignored ? ['pending', ['push']] : ['blocked', []]);
        } else {
          lane.mode('hold');
          const result = id ? reconcileAttempt(id, lead) : dispatchAttempt(lane.request('verify'), lead).then(async start => {
            if (start.status === 'running') { await lane.finish(); }
            return start;
          });
          if (ignored) { assert.equal((await result).status, id ? 'passed' : 'running'); }
          else { await assert.rejects(result, /checkout changed during inspection/); }
        }
      } finally { await gate.finish(); }
      assert.equal(readFileSync(path, 'utf8'), 'wrong');
      assert.equal(lane.git('status', '--porcelain', '-uall', '-z'), ignored ? '' : `?? ${relative}\0`);
      if (phase === 'publish' || (ignored && id)) { return; }
      const { attempt } = io.read();
      if (!ignored) {
        if (id) { assert.equal(attempt.id, id); }
        else { assert.deepEqual(io.host.observe(attempt.id, attempt.input).checks, []); }
        unlinkSync(path);
      }
      assert.equal((await reconcileAttempt(attempt.id, io)).status, id || ignored ? 'passed' : 'stopped');
    });
  }
}
