import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { initRepository, readIntake, repository } from './create-ledger-intake.test-support.js';

const root = process.cwd();
const skill = resolve(root, '.agents/skills/create-ledger/scripts');
const { approvalBinding } = await import(resolve(skill, 'approval-contracts.mjs'));
const { assertLaneSourceBinding, searchArtifactDigest } = await import(
  resolve(root, '.agents/workflow-contracts/contracts.mjs')
);
const { validateLedger } = await import(resolve(root, 'tooling/governance/lane-ledger-state.mjs'));
const fixture = () =>
  JSON.parse(
    readFileSync(resolve(root, 'tooling/governance/fixtures/create-lane-native/valid-multi-issue.json'), 'utf8'),
  );
const snapshot = (path: string): unknown =>
  existsSync(path)
    ? lstatSync(path).isSymbolicLink()
      ? { link: readlinkSync(path) }
      : Object.fromEntries(
          readdirSync(path, { withFileTypes: true }).map((entry) => [
            entry.name,
            entry.isSymbolicLink()
              ? { link: readlinkSync(resolve(path, entry.name)) }
              : entry.isDirectory()
                ? snapshot(resolve(path, entry.name))
                : readFileSync(resolve(path, entry.name), 'utf8'),
          ]),
        )
    : null;
const callerCheckout = (temp: string) => resolve(temp, 'caller');
const sandbox = () => {
  const temp = mkdtempSync(resolve(tmpdir(), 'fluo-4096-publish-'));
  initRepository(temp);
  const value = fixture();
  const artifactPath = resolve(temp, value.intake.artifact_path);
  mkdirSync(resolve(artifactPath, '..'), { recursive: true });
  writeFileSync(artifactPath, JSON.stringify(value.artifacts[value.intake.artifact_path]));
  const input = {
    artifact_path: value.intake.artifact_path,
    plan: value.plan,
    approvals: value.approvals,
    recommend_issues: value.recommend_issues,
    recommended_issue_numbers: value.recommended_issue_numbers,
  };
  return { temp, value, input };
};
const run = (temp: string, input: unknown, fixtureOnly = false) => {
  const cwd = callerCheckout(temp);
  if (!existsSync(cwd)) {
    mkdirSync(cwd);
    execFileSync('git', ['init', '--quiet'], { cwd });
  }
  const path = resolve(temp, fixtureOnly ? 'fixture.json' : 'input.json');
  writeFileSync(path, JSON.stringify(input));
  const stdout = execFileSync(
    process.execPath,
    fixtureOnly
      ? [resolve(skill, 'fixtures/run-scenario.mjs'), '--fixture-only', '--scenario', path, '--out', temp]
      : [resolve(skill, 'publish.mjs'), '--input', path, '--root', temp],
    { cwd, encoding: 'utf8' },
  );
  expect(existsSync(resolve(cwd, '.omo'))).toBe(false);
  return JSON.parse(stdout);
};

describe('create-ledger real publication boundary', () => {
  it.each(['number', 'verbal'])(
    'fixture CLI: generated %s intake collides -> keeps generated artifact and original plan, rolls back receipts',
    (mode) => {
      const temp = mkdtempSync(resolve(tmpdir(), 'fluo-4096-generated-'));
      const value = JSON.parse(
        readFileSync(resolve(root, `tooling/governance/fixtures/create-lane-native/valid-${mode}-intake.json`), 'utf8'),
      );
      try {
        initRepository(temp);
        mkdirSync(resolve(temp, '.omo/ledgers'), { recursive: true });
        writeFileSync(resolve(temp, '.omo/ledgers/lane-4101-runtime.json'), 'existing lane');

        expect(run(temp, value, true)).toEqual({ status: 'rejected', reason: 'target_collision' });

        const artifact = JSON.parse(
          readFileSync(resolve(temp, '.omo/search-issue/artifacts/search-native-runtime.json'), 'utf8'),
        );
        expect(artifact.repository).toBe(repository);
        expect(artifact.selected_issues).toEqual([4101]);
        expect(artifact.sha256).toBe(value.plan.source.sha256);
        expect(readFileSync(resolve(temp, '.omo/ledgers/lane-4101-runtime.json'), 'utf8')).toBe('existing lane');
        expect(readdirSync(resolve(temp, '.omo/approvals'))).toEqual([]);
        expect(value.plan.dependency_reasons).toEqual([]);
        expect(value.plan.preflight_overlap).toBe(1);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
  );

  it.each([0, 1, 2])('publish CLI: repository changed but approval %i reused -> rejects replay', (index) => {
    const { temp, input, value } = sandbox();
    try {
      const artifact = value.artifacts[input.artifact_path];
      artifact.repository = 'other/fluo';
      artifact.sha256 = searchArtifactDigest(artifact);
      writeFileSync(resolve(temp, input.artifact_path), JSON.stringify(artifact));
      execFileSync('git', ['remote', 'set-url', 'origin', 'git@github.com:other/fluo.git'], { cwd: temp });
      input.plan.source.sha256 = artifact.sha256;
      for (const [position, approval] of input.approvals.entries()) {
        if (position !== index) approval.binding_sha256 = approvalBinding(approval, artifact, input.plan);
      }

      const result = run(temp, input);

      expect(result).toEqual({ status: 'rejected', reason: 'approval_binding_mismatch' });
      expect(existsSync(resolve(temp, '.omo/approvals'))).toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('publish CLI: aliased parent directory -> verifies the real primary checkout', () => {
    const { temp, input } = sandbox();
    try {
      const alias = resolve(temp, 'parent');
      symlinkSync(resolve(temp, '..'), alias);

      const result = run(resolve(alias, basename(temp)), input);

      expect(result.status).toBe('ready');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('publish CLI: unrelated historical files -> do not reserve a ledger ID or change', () => {
    const { temp, input } = sandbox();
    try {
      const paths = ['lanes', 'archive'].map((directory) => {
        const path = resolve(temp, '.omo', directory);
        mkdirSync(path);
        const file = resolve(path, `${input.plan.lane_id}.json`);
        writeFileSync(file, 'unchanged');
        return file;
      });

      const result = run(temp, input);

      expect(result).toEqual({ status: 'ready', ledger: `.omo/ledgers/${input.plan.lane_id}.json` });
      for (const file of paths) expect(readFileSync(file, 'utf8')).toBe('unchanged');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('publish CLI and fixture CLI: same trusted input -> identical read-only issue intake', () => {
    const production = sandbox();
    const fixtureRun = sandbox();
    try {
      expect(run(production.temp, production.input)).toEqual({
        status: 'ready',
        ledger: '.omo/ledgers/lane-4101-4103-runtime.json',
      });
      expect(run(fixtureRun.temp, fixtureRun.value, true)).toEqual({
        status: 'ready',
        ledger: '.omo/ledgers/lane-4101-4103-runtime.json',
      });
      expect(snapshot(resolve(production.temp, '.omo/ledgers'))).toEqual(
        snapshot(resolve(fixtureRun.temp, '.omo/ledgers')),
      );
      expect(snapshot(resolve(production.temp, '.omo/approvals'))).toEqual(
        snapshot(resolve(fixtureRun.temp, '.omo/approvals')),
      );
      expect(readdirSync(resolve(production.temp, '.omo/approvals'))).toHaveLength(3);
      for (const { approval_id } of production.input.approvals) {
        const receipt = JSON.parse(
          readFileSync(resolve(production.temp, `.omo/approvals/${approval_id}.json`), 'utf8'),
        );
        expect(receipt.version).toBe(1);
        if (receipt.gate === 'lane-plan') {
          expect(receipt.plan).toEqual(production.input.plan);
          expect(receipt.plan).not.toHaveProperty('version');
        }
      }
      const intakes = [production, fixtureRun].map(({ temp, value }) => {
        const path = resolve(temp, '.omo/ledgers/lane-4101-4103-runtime.json');
        const ledger = JSON.parse(readFileSync(path, 'utf8'));
        expect(() => assertLaneSourceBinding(ledger, value.artifacts[value.intake.artifact_path])).not.toThrow();
        expect(() => validateLedger(path, ledger)).not.toThrow();
        const before = snapshot(resolve(temp, '.omo'));

        const intake = readIntake(temp, path, repository, 4103);

        expect(intake).toEqual({
          laneId: value.plan.lane_id,
          baseBranch: 'main',
          authority: value.plan.authority_scope,
          dependencies: [4101],
          retryPolicy: value.plan.retry_policy,
          sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
        });
        expect(snapshot(resolve(temp, '.omo'))).toEqual(before);
        expect(existsSync(resolve(callerCheckout(temp), '.omo'))).toBe(false);
        return intake;
      });
      expect(intakes[0]).toEqual(intakes[1]);
    } finally {
      for (const { temp } of [production, fixtureRun]) rmSync(temp, { recursive: true, force: true });
    }
  });

  it('readIntake: published grants -> reject substitutions and never read an execution ledger', () => {
    const { temp, input } = sandbox();
    try {
      const { ledger } = run(temp, input);
      const path = resolve(temp, ledger);
      const original = readFileSync(path, 'utf8');
      const read = () => readIntake(temp, ledger, repository, 4101);

      expect(read().dependencies).toEqual([]);
      expect(() => readIntake(temp, ledger, 'other/fluo', 4101)).toThrow('origin');
      expect(() => readIntake(temp, ledger, repository, 9999)).toThrow('confirmed');
      expect(() => readIntake(temp, ledger, repository, '4101')).toThrow('confirmed');
      expect(() => readIntake(temp, `./${ledger}`, repository, 4101)).toThrow('canonical');
      mkdirSync(resolve(temp, '.omo/lanes'));
      const historical = ledger.replace('/ledgers/', '/lanes/');
      writeFileSync(resolve(temp, historical), original);
      expect(() => readIntake(temp, historical, repository, 4101)).toThrow('canonical');
      expect(read().authority).toEqual(input.plan.authority_scope);
      for (const patch of [
        { authority_scope: { ...input.plan.authority_scope, root_main_sync_ff_only: false } },
        { authority_scope: { ...input.plan.authority_scope, pr_merge: false } },
        { preflight_overlap: 2 },
        { dependency_graph: {}, dependency_reasons: [] },
        { base_branch: 'other' },
        { pr_merge_method: 'merge' },
      ]) {
        writeFileSync(path, JSON.stringify({ ...JSON.parse(original), ...patch }));
        expect(read).toThrow();
      }
      writeFileSync(path, original);
      for (const target of [
        path,
        resolve(temp, input.artifact_path),
        ...input.approvals.map(({ approval_id }: { approval_id: string }) =>
          resolve(temp, `.omo/approvals/${approval_id}.json`),
        ),
      ]) {
        const saved = `${target}.saved`;
        renameSync(target, saved);
        expect(read).toThrow();
        symlinkSync(saved, target);
        expect(read).toThrow('symlinks');
        rmSync(target);
        writeFileSync(
          target,
          JSON.stringify({ ...JSON.parse(readFileSync(saved, 'utf8')), binding_sha256: '0'.repeat(64) }),
        );
        expect(read).toThrow();
        renameSync(saved, target);
      }
      expect(read().laneId).toBe(input.plan.lane_id);
      execFileSync('git', ['remote', 'set-url', '--push', 'origin', 'git@github.com:other/fluo.git'], { cwd: temp });
      expect(read).toThrow('origin');
      expect(readFileSync(resolve(temp, historical), 'utf8')).toBe(original);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('readIntake: published release handoff -> no normal issue grant', () => {
    const temp = mkdtempSync(resolve(tmpdir(), 'fluo-release-intake-'));
    try {
      initRepository(temp);
      const value = JSON.parse(
        readFileSync(
          resolve(root, 'tooling/governance/fixtures/create-lane-native/valid-release-handoff.json'),
          'utf8',
        ),
      );
      mkdirSync(resolve(temp, '.omo/search-issue/artifacts'), { recursive: true });
      writeFileSync(
        resolve(temp, value.intake.artifact_path),
        JSON.stringify(value.artifacts[value.intake.artifact_path]),
      );
      const published = run(temp, value, true);

      expect(published.status).toBe('ready');
      expect(() => readIntake(temp, published.ledger, repository, 4101)).toThrow('non-release');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  for (const [mode, reason] of [
    ['origin', 'repository_mismatch'],
    ['push-origin', 'repository_mismatch'],
    ['approval', 'approval_not_distinct'],
    ['substitution', 'invalid_artifact'],
    ['replay', 'approval_replayed'],
    ['receipt-replay', 'approval_replayed'],
    ['collision', 'target_collision'],
    ['versioned-plan', 'invalid_artifact'],
    ['nested-artifact', 'invalid_artifact'],
    ['symlink', 'unsafe_output_path'],
    ['artifact-symlink', 'unsafe_output_path'],
    ['missing-reasons', 'invalid_artifact'],
    ['missing-marker', 'invalid_artifact'],
    ['fixture-map', 'invalid_artifact'],
  ]) {
    it(`publish CLI: ${mode} -> rejects and preserves existing files`, () => {
      const { temp, value, input } = sandbox();
      try {
        if (mode === 'origin' || mode === 'push-origin') {
          const options = mode === 'push-origin' ? ['--push'] : [];
          execFileSync('git', ['remote', 'set-url', ...options, 'origin', 'git@github.com:other/fluo.git'], {
            cwd: temp,
          });
        }
        if (mode === 'approval') input.approvals[0].approved = false;
        if (mode === 'substitution') {
          const artifact = value.artifacts[value.intake.artifact_path];
          artifact.selected_issues = [9999];
          writeFileSync(resolve(temp, input.artifact_path), JSON.stringify(artifact));
        }
        if (mode === 'versioned-plan') input.plan.version = 2;
        if (mode === 'nested-artifact') {
          const nested = input.artifact_path.replace('/artifacts/', '/artifacts/legacy/');
          mkdirSync(resolve(temp, '.omo/search-issue/artifacts/legacy'));
          renameSync(resolve(temp, input.artifact_path), resolve(temp, nested));
          input.artifact_path = nested;
        }
        if (mode === 'missing-reasons') delete input.plan.dependency_reasons;
        if (mode === 'missing-marker') delete input.plan.preflight_overlap;
        if (mode === 'replay') run(temp, input);
        if (mode === 'receipt-replay') {
          mkdirSync(resolve(temp, '.omo/approvals'));
          writeFileSync(resolve(temp, '.omo/approvals', `${input.approvals[1].approval_id}.json`), 'existing receipt');
        }
        if (mode === 'collision') {
          const directory = resolve(temp, '.omo/ledgers');
          mkdirSync(directory);
          writeFileSync(resolve(directory, 'lane-4101-4103-runtime.json'), 'existing');
        }
        if (mode === 'symlink') {
          mkdirSync(resolve(temp, 'outside'));
          symlinkSync(resolve(temp, 'outside'), resolve(temp, '.omo/ledgers'));
        }
        if (mode === 'artifact-symlink') {
          const artifactPath = resolve(temp, input.artifact_path);
          const bytes = readFileSync(artifactPath, 'utf8');
          rmSync(artifactPath);
          writeFileSync(resolve(temp, 'artifact.json'), bytes);
          symlinkSync(resolve(temp, 'artifact.json'), artifactPath);
        }
        const before = snapshot(resolve(temp, '.omo'));

        const result = run(temp, mode === 'fixture-map' ? { ...input, artifacts: value.artifacts } : input);

        expect(result).toEqual({ status: 'rejected', reason });
        // Publication may create empty output directories, but must retain every existing byte.
        for (const name of ['ledgers', 'lanes', 'archive', 'approvals', 'search-issue']) {
          const prior =
            existsSync(resolve(temp, '.omo', name)) && before !== null ? Reflect.get(Object(before), name) : undefined;
          if (prior !== undefined) expect(snapshot(resolve(temp, '.omo', name))).toEqual(prior);
        }
        if (reason === 'target_collision') expect(readdirSync(resolve(temp, '.omo/approvals'))).toEqual([]);
        if (mode === 'receipt-replay') {
          expect(readdirSync(resolve(temp, '.omo/approvals'))).toEqual([`${input.approvals[1].approval_id}.json`]);
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    });
  }
});
