import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { initRepository } from './create-ledger-intake.test-support.js';

const root = process.cwd();
const scripts = resolve(root, '.agents/skills/search-issue/scripts');
const { buildLedger } = await import(resolve(scripts, 'ledger.mjs'));
const { domain } = await import(resolve(scripts, 'ledger-contract.mjs'));
const { previewIssue } = await import(resolve(scripts, 'issue-text.mjs'));
const fixture = JSON.parse(
  readFileSync(resolve(root, 'tooling/governance/fixtures/search-issue-native/full-registration.json'), 'utf8'),
);
const directories: string[] = [];
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const put = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value));
const envelope = (result: Record<string, unknown>): Record<string, unknown> => ({
  ...result,
  contract_version: 1,
  stop_reason: 'done',
  verification: { checked_paths: ['packages/runtime'], evidence_complete: true },
});

const setup = () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'fluo-search-runtime-'));
  directories.push(directory);
  initRepository(directory);
  const bin = resolve(directory, 'bin');
  mkdirSync(bin);
  const stub = resolve(bin, 'gh');
  writeFileSync(stub, `#!${process.execPath}\n${readFileSync(resolve(scripts, 'fixtures/runtime-gh.cjs'), 'utf8')}`);
  chmodSync(stub, 0o755);
  put(resolve(directory, 'gh.json'), { labels: domain.labels });
  const out = resolve(directory, '.omo/search-issue/registrations/runtime-regression');
  const input = resolve(directory, 'input.json');
  put(input, {
    run_id: 'runtime-regression',
    repository: 'fluojs/fluo',
    intake: fixture.intake,
    authority: fixture.authority,
  });
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [resolve(scripts, 'run.mjs'), ...args, '--root', directory, '--out', out], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, SEARCH_STUB_ROOT: directory },
    });
  const ok = (...args: string[]) => {
    const result = cli(...args);
    expect(result.status, result.stderr).toBe(0);
    return result;
  };
  const ledger = () => json(resolve(out, 'ledger.json'));
  const save = (value: unknown) => put(resolve(out, 'ledger.json'), value);
  const calls = () =>
    existsSync(resolve(directory, 'calls.jsonl'))
      ? readFileSync(resolve(directory, 'calls.jsonl'), 'utf8')
          .trim()
          .split('\n')
          .map((line) => {
            const args: unknown = JSON.parse(line);
            if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) {
              throw new TypeError('Invalid stub call record.');
            }
            return args;
          })
      : [];
  const drafts = (scenario = fixture) => {
    ok('init', '--input', input);
    for (const [index, result] of scenario.reviewer_results.entries()) {
      ok('start', '--invocation', result.invocation_id, '--task-id', `native-${index}`);
      put(resolve(directory, 'result.json'), envelope(result));
      ok('collect', '--input', resolve(directory, 'result.json'));
    }
    ok('drafts');
  };
  const ready = (scenario = fixture) => {
    drafts(scenario);
    const reviewed = buildLedger({ scenario: { ...scenario, run_id: ledger().run_id }, domain });
    put(resolve(directory, 'triage.json'), reviewed.registration_triage);
    ok('triage', '--input', resolve(directory, 'triage.json'));
  };
  return { directory, input, out, cli, ok, ledger, save, calls, drafts, ready };
};

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const headings = ['Problem', 'Expected change', 'Preserve', 'Verification'];
const checkBody = (body: string) => {
  expect(body.match(/^## .*$/gmu)).toEqual(headings.map((heading) => `## ${heading}`));
  expect(body).not.toMatch(/invocation_id|issue_eligibility|Registration rationale|Audit findings|R&D briefs/u);
  expect(body).toMatch(/\n<!-- fluo-search:[0-9a-f]{64} -->$/u);
};

describe('#4786 issue as preflight', () => {
  it.each(['missing', 'another run', 'another draft'])('triage: %s digest cannot authorize registration', (source) => {
    const run = setup();
    const scenario = structuredClone(fixture);
    if (source === 'another draft') {
      scenario.run_id = 'runtime-regression';
      scenario.reviewer_results[0].records[0].preserve = 'Keep a different contract.';
    }
    const decisions = buildLedger({ scenario, domain }).registration_triage;
    if (source === 'missing') delete decisions[0].issue_digest;
    run.drafts();
    put(run.input, decisions);

    const result = run.cli('triage', '--input', run.input);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('issue_digest');
    expect(run.ledger().registration_triage).toEqual([]);
    expect(run.calls()).toEqual([]);
  });

  it.each(['bug_report', 'docs_issue', 'dx_maintainability', 'feature_request'])(
    '%s: human intake asks for the same four required fields as registration',
    (name) => {
      const form = readFileSync(resolve(root, `.github/ISSUE_TEMPLATE/${name}.yml`), 'utf8');

      const fields = form.split('  - type: textarea').slice(1);

      expect(fields.map((field) => field.match(/label: (.+)/u)?.[1])).toEqual(headings);
      for (const field of fields) expect(field).toContain('required: true');
    },
  );

  it('register: unrelated finding and feature in one package get separate public bodies', async () => {
    const run = setup();
    const scenario = structuredClone(fixture);
    const finding = scenario.reviewer_results[0].records[0];
    const brief = scenario.reviewer_results[1].records[0];
    Object.assign(brief, {
      issue_eligibility: 'register',
      recommended_option: 'Expose an opt-in cleanup hook.',
      preserve: 'Telemetry stays off by default.',
      acceptance_criteria: ['Enable the hook and see one event per cleanup.'],
      tests_docs_release_plan: 'Document the opt-in setting.',
    });
    const [decision, deferred] = scenario.registration_triage;
    scenario.registration_triage = [
      decision,
      {
        ...decision,
        draft_id: 'D2',
        labels: ['source:package-audit', 'priority:p2', 'area:foundation', 'pkg:runtime', 'enhancement'],
      },
      { ...deferred, draft_id: 'D3' },
    ];
    run.ready(scenario);
    const { renderIssue } = await import(resolve(scripts, 'registration.mjs'));
    const ledger = run.ledger();
    const previews = [renderIssue(ledger, ledger.drafts[0]), renderIssue(ledger, ledger.drafts[1])];
    const swapped = structuredClone(ledger);
    swapped.registration_triage[1].issue_digest = swapped.registration_triage[0].issue_digest;
    run.save(swapped);
    expect(run.cli('register').stderr).toContain('issue_digest');
    expect(run.calls()).toEqual([]);
    run.save(ledger);

    run.ok('register');

    const bodies = run
      .calls()
      .filter((args) => args[1] === 'create')
      .map((args) => args[args.indexOf('--body') + 1]);
    expect(bodies).toHaveLength(2);
    expect(bodies).toEqual(previews);
    bodies.forEach(checkBody);
    for (const detail of [
      finding.problem,
      finding.evidence[0],
      finding.preserve_contract_fix,
      finding.preserve,
      ...finding.acceptance_criteria,
    ]) {
      expect(bodies[0]).toContain(detail);
      expect(bodies[1]).not.toContain(detail);
    }
    for (const detail of [
      brief.user_problem,
      brief.current_surface,
      brief.evidence_basis[0],
      brief.recommended_option,
      brief.preserve,
      ...brief.acceptance_criteria,
    ]) {
      expect(bodies[1]).toContain(detail);
      expect(bodies[0]).not.toContain(detail);
    }
    expect(bodies[1]).not.toContain(brief.anti_speculation_reason);

    run.ok('publish');
    const artifact = json(resolve(run.directory, run.ledger().handoff.artifact_path));
    const { issueDigest } = await import(resolve(scripts, '../../issue-preflight/scripts/contracts.mjs'));
    const { assertContract, searchArtifactDigest } = await import(
      resolve(root, '.agents/workflow-contracts/contracts.mjs')
    );
    const expected = previews.map((body, index) => issueDigest({ title: ledger.drafts[index].title, body }));
    expect(
      ledger.registration_triage.slice(0, 2).map((decision: { issue_digest: string }) => decision.issue_digest),
    ).toEqual(expected);
    expect(artifact.selected_issues).toEqual([8001, 8002]);
    expect(artifact.issue_digests).toEqual(expected);
    expect(() => assertContract('search-artifact', artifact)).not.toThrow();
    expect(() => assertContract('search-artifact', { ...artifact, issue_digests: [...expected].reverse() })).toThrow(
      'sha256',
    );
    const short = { ...artifact, issue_digests: expected.slice(1) };
    expect(() => assertContract('search-artifact', { ...short, sha256: searchArtifactDigest(short) })).toThrow(
      'one-to-one',
    );
  });

  it('register: an old incomplete draft with only a marker is not re-filed or trusted', async () => {
    const run = setup();
    const scenario = structuredClone(fixture);
    delete scenario.reviewer_results[0].records[0].preserve;
    delete scenario.reviewer_results[0].records[0].acceptance_criteria;
    run.drafts(scenario);
    const { registrationMarker } = await import(resolve(scripts, 'ledger-contract.mjs'));
    const ledger = run.ledger();
    run.save({ ...ledger, status: 'registering', registration_triage: scenario.registration_triage });
    const marker = registrationMarker(ledger, ledger.drafts[0]);
    put(resolve(run.directory, 'remote.json'), [
      { number: 7012, url: 'https://github.com/fluojs/fluo/issues/7012', body: `Audit findings:\n${marker}` },
    ]);

    const result = run.cli('register');

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Incomplete issue');
    expect(run.ledger().registration_results).toEqual([]);
    expect(run.ledger().handoff).toBeNull();
    expect(run.calls().filter((args) => args[1] === 'create')).toEqual([]);
  });

  it.each(['missing', 'changed'])('publish: %s original digest cannot produce a new handoff', (mode) => {
    const run = setup();
    run.ready();
    run.ok('register');
    const ledger = run.ledger();
    if (mode === 'missing') {
      delete ledger.registration_results[0].issue_digest;
    } else {
      ledger.registration_results[0].issue_digest = 'f'.repeat(64);
    }
    run.save(ledger);

    const result = run.cli('publish');

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Missing or changed approved text');
    expect(run.ledger().handoff).toBeNull();
    expect(existsSync(resolve(run.directory, '.omo/search-issue/artifacts'))).toBe(false);
  });

  it('resume: a completed registration without its original digest cannot be reused or backfilled', () => {
    const run = setup();
    run.ready();
    run.ok('register');
    run.ok('publish');
    const ledger = run.ledger();
    const target = resolve(run.directory, ledger.handoff.artifact_path);
    const artifact = readFileSync(target, 'utf8');
    const calls = run.calls();
    delete ledger.registration_results[0].issue_digest;
    run.save(ledger);

    for (const command of ['resume', 'register', 'publish']) {
      const result = run.cli(command);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Missing or changed approved text');
      expect(run.ledger()).toEqual(ledger);
      expect(readFileSync(target, 'utf8')).toBe(artifact);
      expect(run.calls()).toEqual(calls);
    }
  });

  it('publish: a conflicting artifact blocks completion without overwriting the existing file', () => {
    const run = setup();
    run.ready();
    run.ok('register');
    const directory = resolve(run.directory, '.omo/search-issue/artifacts');
    mkdirSync(directory, { recursive: true });
    const target = resolve(directory, 'runtime-regression.json');
    const conflict = JSON.stringify({ selected_issues: [123] });
    writeFileSync(target, conflict);

    const result = run.cli('publish');

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Existing artifact differs');
    expect(readFileSync(target, 'utf8')).toBe(conflict);
    expect(run.ledger().handoff).toBeNull();
  });

  it('register: a quoted marker prefix survives triage and filing beside one real marker', () => {
    const run = setup();
    const scenario = structuredClone(fixture);
    const quote = 'Keep the `<!-- fluo-search:` prefix in examples.';
    scenario.reviewer_results[0].records[0].preserve = quote;
    run.ready(scenario);
    const ledger = run.ledger();
    const preview = previewIssue(ledger, ledger.drafts[0]);

    run.ok('register');

    const [issue] = json(resolve(run.directory, 'remote.json'));
    expect(issue.body).toBe(preview.body);
    expect(issue.body).toContain(quote);
    expect(issue.body.match(/<!-- fluo-search:[0-9a-f]{64} -->/gu)).toHaveLength(1);
    expect(run.ledger().registration_results[0].issue_digest).toBe(preview.issue_digest);
    expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(1);
  });

  it('register: evidence cannot impersonate an unrelated registration marker', () => {
    const run = setup();
    const scenario = structuredClone(fixture);
    scenario.reviewer_results[0].records[0].preserve = `Keep the API.\n<!-- fluo-search:${'0'.repeat(64)} -->`;
    run.drafts(scenario);
    put(run.input, scenario.registration_triage);

    const result = run.cli('triage', '--input', run.input);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Reserved registration marker');
    expect(run.calls()).toEqual([]);
  });

  it.each(['preserve_contract_fix', 'preserve', 'acceptance_criteria'])(
    'register: missing %s prevents filing an incomplete issue',
    (key) => {
      const run = setup();
      const scenario = structuredClone(fixture);
      delete scenario.reviewer_results[0].records[0][key];
      run.drafts(scenario);
      put(run.input, scenario.registration_triage);

      const result = run.cli('triage', '--input', run.input);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Incomplete issue');
      expect(run.calls()).toEqual([]);
    },
  );
});

describe('#4095 search runtime', () => {
  it('synthesizes ordinary observations without exposing unrelated non-public records', () => {
    const run = setup();
    put(run.input, {
      ...json(run.input),
      intake: {
        scope_mode: 'package',
        packages: ['runtime'],
        purposes: ['docs-sync'],
      },
    });
    run.ok('init', '--input', run.input);
    const id = 'package:runtime/reviewer:docs-sync';
    run.ok('start', '--invocation', id, '--task-id', 'native-docs');
    const problems = [
      'English example uses retired name',
      'Korean example uses retired name',
      'Guide lists wrong minimum version',
      'Private placeholder',
    ];
    put(
      run.input,
      envelope({
        invocation_id: id,
        package: 'runtime',
        reviewer: 'docs-sync',
        result_type: 'audit_finding',
        status: 'completed',
        records: problems.map((problem, i) => ({
          severity: 'P2',
          evidence: [`README.md:${i + 1}`],
          problem,
          contract_impact: 'none',
          affected_surfaces: ['docs'],
          synthesis_kind: 'documentation',
          safety_route: i === 3 ? 'security-disclosure' : 'public-issue',
        })),
      }),
    );
    run.ok('collect', '--input', run.input);
    const example = {
      finding_ids: [`${id}#1`, `${id}#2`],
      title: 'Update both examples',
      preserve: 'Keep the legacy migration note.',
      root_cause: 'Renamed API',
      acceptance_criteria: ['Both examples use the public name.'],
    };
    const version = {
      finding_ids: [`${id}#3`],
      title: 'Correct supported version',
      root_cause: 'Stale version table',
      acceptance_criteria: ['Guide matches manifest.'],
    };
    for (const bad of [[example], [example, example], [example, version, { ...version, finding_ids: [`${id}#4`] }]]) {
      put(run.input, bad);
      expect(run.cli('drafts', '--input', run.input).status).not.toBe(0);
      run.ok('resume');
    }
    put(run.input, [version, { ...example, finding_ids: [...example.finding_ids].reverse() }]);
    run.ok('drafts', '--input', run.input);
    const drafts = run.ledger().drafts;
    expect(drafts).toMatchObject([
      { draft_id: 'D1', findings: [{ safety_route: 'security-disclosure' }] },
      { draft_id: 'D2', findings: example.finding_ids.map((finding_id) => ({ finding_id })) },
      { draft_id: 'D3', findings: [{ finding_id: `${id}#3` }] },
    ]);
    const decision = (index: number, outcome: string) => ({
      draft_id: drafts[index].draft_id,
      decision: outcome,
      reason: 'Fixture review',
      labels: drafts[index].labels,
      confidence: 'high',
      safety_route: 'public-issue',
      duplicate_of: null,
    });
    const approved = { ...decision(1, 'register'), issue_digest: previewIssue(run.ledger(), drafts[1]).issue_digest };
    put(run.input, [decision(0, 'register'), approved, decision(2, 'defer')]);
    expect(run.cli('triage', '--input', run.input).stderr).toContain('Non-public source');
    run.ok('resume');
    put(run.input, [{ ...decision(0, 'reject'), safety_route: 'security-disclosure' }, approved, decision(2, 'defer')]);
    run.ok('triage', '--input', run.input);
    run.ok('register');
    run.ok('publish');
    const creates = run.calls().filter((args) => args[1] === 'create');
    expect(creates).toHaveLength(1);
    const body = creates[0][creates[0].indexOf('--body') + 1];
    checkBody(body);
    for (const detail of [
      example.root_cause,
      example.title,
      example.preserve,
      ...problems.slice(0, 2),
      'README.md:1',
      'README.md:2',
    ]) {
      expect(body).toContain(detail);
    }
    expect(body).toContain(example.acceptance_criteria[0]);
    expect(body).not.toContain('Private placeholder');
    expect(body).not.toContain(version.root_cause);
    expect(json(resolve(run.directory, run.ledger().handoff.artifact_path)).selected_issues).toEqual([8001]);
  });
  it.each(['recover', 'create', 'failed', 'truncated', 'malformed', 'ambiguous'])(
    'registration: large paginated history %s preserves safe registration',
    async (mode) => {
      const run = setup();
      run.ready();
      const { renderIssue } = await import(resolve(scripts, 'registration.mjs'));
      const ledger = run.ledger();
      const draft = ledger.drafts[0];
      const remote = Array.from({ length: 30 }, (_, index) => ({
        number: 9000 + index,
        url: `https://github.com/fluojs/fluo/issues/${9000 + index}`,
        title: draft.title,
        body:
          mode !== 'create' && (index === 29 || (index === 0 && mode !== 'recover'))
            ? renderIssue(ledger, draft)
            : 'x'.repeat(64000),
      }));
      if (mode === 'malformed') remote[15].number = -1;
      expect(Buffer.byteLength(JSON.stringify(remote))).toBeGreaterThan(1024 * 1024);
      put(resolve(run.directory, 'remote.json'), remote);
      const config = resolve(run.directory, 'gh.json');
      put(config, {
        ...json(config),
        failed_page: mode === 'failed' ? 2 : null,
        truncated_page: mode === 'truncated' ? 2 : null,
      });

      const result = run.cli('register');

      const creates = run.calls().filter((args) => args[1] === 'create');
      if (mode === 'recover' || mode === 'create') {
        expect(result.status, result.stderr).toBe(0);
        const number = mode === 'recover' ? 9029 : 8001;
        expect(run.ledger().registration_results[0]).toMatchObject({
          issue_number: number,
          issue_url: `https://github.com/fluojs/fluo/issues/${number}`,
        });
        expect(creates).toHaveLength(mode === 'recover' ? 0 : 1);
      } else {
        expect(result.status).not.toBe(0);
        expect(run.ledger().status).toBe('blocked');
        expect(creates).toEqual([]);
      }
    },
  );
  it.each(['fake_issue_numbers', 'reviewer_results'])('intake: synthetic %s creates no runtime state', (key) => {
    const run = setup();
    put(run.input, { ...json(run.input), [key]: fixture[key] });

    expect(run.cli('init', '--input', run.input).status).not.toBe(0);
    expect(existsSync(run.out)).toBe(false);
    expect(run.calls()).toEqual([]);
  });
  it('register: a linked worktree cannot hide a pending send from primary intake', () => {
    const run = setup();
    run.ready();
    const git = (...args: string[]) => execFileSync('git', args, { cwd: run.directory, stdio: 'pipe' });
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'base');
    const linked = resolve(run.directory, 'linked');
    git('worktree', 'add', '--detach', linked, 'HEAD');
    const out = resolve(linked, '.omo/search-issue/registrations/runtime-regression');
    mkdirSync(out, { recursive: true });
    const path = resolve(out, 'ledger.json');
    const before = JSON.stringify(run.ledger());
    writeFileSync(path, before);
    const env = {
      ...process.env,
      PATH: [resolve(run.directory, 'bin'), process.env.PATH].join(delimiter),
      SEARCH_STUB_ROOT: run.directory,
    };

    const result = spawnSync(
      process.execPath,
      [resolve(scripts, 'run.mjs'), 'register', '--root', linked, '--out', out],
      { encoding: 'utf8', env },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('primary checkout');
    expect(run.calls()).toEqual([]);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('init: mismatched registration directory -> no ledger is published', () => {
    const run = setup();
    put(run.input, { ...json(run.input), run_id: 'another-registration' });

    const result = run.cli('init', '--input', run.input);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('run_id');
    expect(existsSync(resolve(run.out, 'ledger.json'))).toBe(false);
    expect(run.calls()).toEqual([]);
  });

  it('ledger: production and fixture validate against one schema', async () => {
    const run = setup();
    run.ready();
    const output = resolve(run.directory, 'fixture');
    mkdirSync(output);
    const result = spawnSync(
      process.execPath,
      [
        resolve(scripts, 'run-scenario.mjs'),
        '--fixture-only',
        '--scenario',
        resolve(root, 'tooling/governance/fixtures/search-issue-native/full-registration.json'),
        '--out',
        output,
      ],
      { encoding: 'utf8' },
    );
    expect(result.status, result.stderr).toBe(0);
    const { assertLedger } = await import(resolve(scripts, 'ledger-contract.mjs'));

    expect(() => assertLedger(run.ledger())).not.toThrow();
    expect(() => assertLedger(json(resolve(output, 'ledger.json')))).not.toThrow();
  });

  it.each(['drafts', 'register', 'publish', 'resume', 'block', 'collect', 'triage'])(
    'ledger: invalid stored state blocks %s before external access',
    (command) => {
      const run = setup();
      run.ready();
      run.save({ ...run.ledger(), status: 'invented' });

      expect(run.cli(command, '--reason', 'interrupted', '--input', run.input).status).not.toBe(0);
      expect(run.calls()).toEqual([]);
    },
  );

  it('registration: existing local receipt and artifact are reused', () => {
    const run = setup();
    run.ready();
    run.ok('register');
    run.ok('publish');
    const before = run.ledger();

    run.ok('register');
    run.ok('publish');

    expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(1);
    expect(run.ledger()).toEqual(before);
    expect(run.ledger().registration_results[0]).toMatchObject({
      issue_number: 8001,
      issue_url: 'https://github.com/fluojs/fluo/issues/8001',
    });
    expect(json(resolve(run.directory, '.omo/search-issue/artifacts/runtime-regression.json')).selected_issues).toEqual(
      [8001],
    );
  });

  it.each([true, 'kill', 'malformed'])(
    'registration: interruption %s recovers receipt without creating again',
    (interrupt) => {
      const run = setup();
      run.ready();
      const config = resolve(run.directory, 'gh.json');
      put(config, { ...json(config), interrupt, search_stale: true });
      expect(run.cli('register').status).not.toBe(0);
      expect(run.ledger().status).toBe(interrupt === 'kill' ? 'registering' : 'blocked');
      expect(run.ledger().registration_results).toEqual([]);
      put(config, { ...json(config), interrupt: false });
      run.ok('resume');

      run.ok('register');

      expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(1);
      expect(run.ledger().registration_results[0]).toMatchObject({
        issue_number: 8001,
        issue_url: 'https://github.com/fluojs/fluo/issues/8001',
      });
    },
  );

  it('stored refusal: only matching draft and independent evidence allow partial registration', async () => {
    const run = setup();
    const scenario = structuredClone(fixture);
    scenario.registration_triage[1].decision = 'register';
    Object.assign(scenario.reviewer_results[2].records[0], {
      preserve: 'Keep valid routes.',
      acceptance_criteria: ['Reject malformed routes.'],
    });
    run.ready(scenario);
    const config = resolve(run.directory, 'gh.json');
    put(config, { ...json(config), denied: true });
    const failed = run.cli('register');
    expect(failed.status).not.toBe(0);
    const { repository, run_id, pending_issue_digest: digest } = run.ledger();
    const directory = resolve(run.directory, '.omo/approvals');
    mkdirSync(directory, { recursive: true });
    const path = resolve(directory, `no-create-${digest}.json`);
    const evidence = Buffer.from(failed.stderr);
    const proof = {
      repository,
      run_id,
      digest,
      outcome: 'not-created',
      approval_id: 'operator',
      sha256: createHash('sha256').update(evidence).digest('hex'),
    };
    put(path, proof);
    writeFileSync(`${path}.log`, evidence);
    run.ok('confirm-no-create');
    const partial = run.ledger();
    const calls = run.calls();
    const { runStore } = await import(resolve(scripts, 'runtime-store.mjs'));
    const store = runStore(run.directory, run.out);
    try {
      expect(store.read()).toEqual(partial);
      rmSync(path);
      expect(() => store.read()).toThrow();
      expect(() => store.save(partial)).toThrow();
      for (const change of [
        { repository: 'other/repo' },
        { run_id: 'other' },
        { digest: '0'.repeat(64) },
        { outcome: 'unknown' },
        { approval_id: 'another' },
        { sha256: '0'.repeat(64) },
      ]) {
        put(path, { ...proof, ...change });
        expect(() => store.read()).toThrow();
      }
      put(path, proof);
      rmSync(`${path}.log`);
      expect(() => store.read()).toThrow();
      writeFileSync(`${path}.log`, 'changed bytes');
      expect(() => store.read()).toThrow();
      writeFileSync(`${path}.log`, evidence);
      const forged = structuredClone(partial);
      forged.registration_results[0].no_create.sha256 = '0'.repeat(64);
      expect(() => store.save(forged)).toThrow();
      const swapped = structuredClone(partial);
      swapped.registration_results[0].draft_id = partial.registration_triage[1].draft_id;
      expect(() => store.save(swapped)).toThrow();
      expect(store.read()).toEqual(partial);
      expect(run.calls()).toEqual(calls);
    } finally {
      store.close();
    }
    put(config, { ...json(config), denied: false });

    run.ok('register');
    run.ok('publish');

    expect(run.ledger().registration_results[0]).toEqual(partial.registration_results[0]);
    expect(json(resolve(run.directory, run.ledger().handoff.artifact_path)).selected_issues).toEqual([8001]);
  });

  it.each([false, true])('close a refused create only with independent evidence (remote exists: %s)', (created) => {
    const run = setup();
    run.ready();
    const config = resolve(run.directory, 'gh.json');
    put(config, { ...json(config), denied: !created, interrupt: created });
    const failed = run.cli('register');
    expect(failed.status).not.toBe(0);
    const pending = run.ledger();
    const digest = pending.pending_issue_digest;
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    const directory = resolve(run.directory, '.omo/approvals');
    mkdirSync(directory, { recursive: true });
    const path = resolve(directory, `no-create-${digest}.json`);
    const evidence = Buffer.from(failed.stderr);
    const proof = {
      repository: pending.repository,
      run_id: pending.run_id,
      digest,
      outcome: 'not-created',
      approval_id: 'independent-operator-verification',
      sha256: createHash('sha256').update(evidence).digest('hex'),
    };
    const resolveFailure = () => run.cli('confirm-no-create');
    expect(resolveFailure().status).not.toBe(0);
    put(path, proof);
    expect(resolveFailure().status).not.toBe(0);
    writeFileSync(`${path}.log`, evidence);
    put(path, { ...proof, run_id: 'wrong-run' });
    expect(resolveFailure().status).not.toBe(0);
    put(path, proof);
    writeFileSync(`${path}.log`, 'changed bytes');
    expect(resolveFailure().status).not.toBe(0);
    writeFileSync(`${path}.log`, evidence);
    expect(run.ledger().pending_issue_digest).toBe(digest);
    expect(run.ledger().blocked_reason).toBe(pending.blocked_reason);
    if (created) {
      expect(resolveFailure().status).not.toBe(0);
      expect(run.ledger().pending_issue_digest).toBe(digest);
    } else {
      run.ok('confirm-no-create');
      expect(run.ledger().pending_issue_digest).toBeUndefined();
      expect(run.ledger().registration_results[0]).toMatchObject({
        issue_number: null,
        issue_digest: digest,
        no_create: { approval_id: proof.approval_id, sha256: proof.sha256 },
      });
      expect(readFileSync(`${path}.log`)).toEqual(evidence);
      expect(resolveFailure().status).not.toBe(0);
      run.ok('register');
      run.ok('publish');
      expect(run.ledger().status).toBe('completed');
      expect(run.ledger().handoff).toBeNull();
    }
    expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(1);
  });

  it.each(['title', 'body', 'marker'])(
    'registration: lost response followed by changed %s blocks recovery without another send',
    (field) => {
      const run = setup();
      run.ready();
      const config = resolve(run.directory, 'gh.json');
      put(config, { ...json(config), interrupt: true });
      expect(run.cli('register').status).not.toBe(0);
      put(config, { ...json(config), interrupt: false });
      const path = resolve(run.directory, 'remote.json');
      const [issue] = json(path);
      const changed =
        field === 'marker'
          ? { ...issue, body: issue.body.split('<!--')[0] }
          : { ...issue, [field]: `Different scope\n${issue[field]}` };
      put(path, [changed]);
      run.ok('resume');

      const result = run.cli('register');

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(field === 'marker' ? 'Unconfirmed registration' : 'differs from approved text');
      expect(run.ledger()).toMatchObject({ status: 'blocked', registration_results: [], handoff: null });
      expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(1);
      put(path, [issue]);
      run.ok('resume');
      run.ok('register');
      run.ok('publish');
      expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(1);
      expect(json(resolve(run.directory, run.ledger().handoff.artifact_path)).issue_digests).toEqual([
        run.ledger().registration_results[0].issue_digest,
      ]);
    },
  );

  it.each([
    { field: 'title', check: 'approval' },
    { field: 'body', check: 'approval' },
    { field: 'marker', check: 'approval' },
    { field: 'marker', check: 'invalid remote target' },
    { field: 'marker', check: 'conflicting identity' },
    { field: 'body', check: 'quoted marker prefix' },
    { field: 'body', check: 'duplicate marker' },
  ])(
    'reconcile: approved $field correction resolves only the lost send and preserves the original digest ($check)',
    async ({ field, check }) => {
      const run = setup();
      const scenario = structuredClone(fixture);
      if (field === 'title') {
        scenario.registration_triage[1].decision = 'register';
        Object.assign(scenario.reviewer_results[2].records[0], {
          preserve: 'Keep valid routes.',
          acceptance_criteria: ['Reject malformed routes.'],
        });
      }
      run.ready(scenario);
      const config = resolve(run.directory, 'gh.json');
      put(config, { ...json(config), interrupt: true });
      expect(run.cli('register').status).not.toBe(0);
      const path = resolve(run.directory, 'remote.json');
      const [issue] = json(path);
      const { issueDigest } = await import(resolve(scripts, '../../issue-preflight/scripts/contracts.mjs'));
      const original = issueDigest(issue);
      const clarification = check === 'quoted marker prefix' ? 'Example: `<!-- fluo-search:`' : 'Clarification';
      const edited =
        field === 'marker'
          ? { ...issue, body: issue.body.split('<!--')[0] }
          : { ...issue, [field]: `${issue[field]}\n${clarification}` };
      const digest = issueDigest(edited);
      const approval = {
        repository: 'fluojs/fluo',
        issue: issue.number,
        original,
        digest,
        approved: true,
        approval_id: 'owner-confirmed-correction',
      };
      const approvals = resolve(run.directory, '.omo/approvals');
      mkdirSync(approvals, { recursive: true });
      const receipt = resolve(approvals, `issue-${issue.number}-${digest}.json`);
      put(path, [edited]);
      const reconcile = () => {
        run.ok('resume');
        return run.cli('reconcile', '--issue', String(issue.number));
      };
      if (check === 'approval' || check === 'quoted marker prefix') {
        expect(reconcile().stderr).toContain('issue registration mismatch');
        put(receipt, { ...approval, original: '0'.repeat(64) });
        expect(reconcile().stderr).toContain('issue registration mismatch');
      }
      put(receipt, approval);
      if (check === 'duplicate marker') {
        for (const extra of [issue.body.split('\n').at(-1), `<!-- fluo-search:${'0'.repeat(64)} -->`]) {
          const conflict = { ...edited, body: `${edited.body}\n${extra}` };
          const conflictDigest = issueDigest(conflict);
          put(resolve(approvals, `issue-${issue.number}-${conflictDigest}.json`), {
            ...approval,
            digest: conflictDigest,
          });
          put(path, [conflict]);
          const result = reconcile();
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain('Invalid or ambiguous registration target');
        }
      }
      if (check === 'invalid remote target') {
        for (const invalid of [
          { pull_request: {} },
          { state: 'closed' },
          { url: 'https://github.com/other/repo/issues/8001' },
        ]) {
          put(path, [{ ...edited, ...invalid }]);
          const result = reconcile();
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain('Invalid or ambiguous registration target');
        }
      }
      if (check === 'conflicting identity') {
        put(path, [{ ...edited, title: 'Edited again' }]);
        const changed = reconcile();
        expect(changed.status).not.toBe(0);
        expect(changed.stderr).toContain('issue registration mismatch');
        put(path, [edited, { ...issue, number: 8002, url: 'https://github.com/fluojs/fluo/issues/8002' }]);
        const duplicate = reconcile();
        expect(duplicate.status).not.toBe(0);
        expect(duplicate.stderr).toContain('Invalid or ambiguous registration target');
      }
      put(path, [edited]);
      expect(run.ledger().pending_issue_digest).toBe(original);

      const result = reconcile();

      expect(result.status, result.stderr).toBe(0);
      expect(run.ledger().pending_issue_digest).toBeUndefined();
      expect(run.ledger().registration_results).toMatchObject([{ issue_number: issue.number, issue_digest: original }]);
      if (field !== 'title') {
        run.ok('register');
        run.ok('publish');
        expect(json(resolve(run.directory, run.ledger().handoff.artifact_path))).toMatchObject({
          selected_issues: [issue.number],
          issue_digests: [original],
        });
      }
      expect(json(path)).toEqual([edited]);
      expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(1);
    },
  );

  it.each(['failed', 'ambiguous', 'missing-label', 'bad-receipt'])(
    'registration: %s evidence blocks additional creation',
    (failure) => {
      const run = setup();
      run.ready();
      if (failure === 'failed') {
        const config = resolve(run.directory, 'gh.json');
        put(config, { ...json(config), lookup_failure: true });
      } else if (failure === 'missing-label') {
        put(resolve(run.directory, 'gh.json'), { labels: [] });
      } else {
        run.ok('register');
        const remote = json(resolve(run.directory, 'remote.json'));
        if (failure === 'ambiguous') {
          run.save({ ...run.ledger(), registration_results: [] });
          put(resolve(run.directory, 'remote.json'), [
            ...remote,
            { ...remote[0], number: 8002, url: 'https://github.com/fluojs/fluo/issues/8002' },
          ]);
        } else {
          const ledger = run.ledger();
          ledger.registration_results[0].issue_url = 'https://github.com/other/repo/issues/8001';
          run.save(ledger);
        }
      }
      const created = run.calls().filter((args) => args[1] === 'create').length;

      expect(run.cli('register').status).not.toBe(0);
      expect(run.calls().filter((args) => args[1] === 'create')).toHaveLength(created);
    },
  );

  it('interrupt: resume preserves expected and started invocations', () => {
    const run = setup();
    run.ok('init', '--input', run.input);
    const id = fixture.reviewer_results[0].invocation_id;
    run.ok('start', '--invocation', id, '--task-id', 'native-paused');
    const before = run.ledger().invocations;
    run.ok('block', '--reason', 'user interrupted');

    run.ok('resume');

    expect(run.ledger().invocations).toEqual(before);
    expect(run.ledger().invocations.map((item: { status: string }) => item.status)).toEqual([
      'started',
      'expected',
      'expected',
      'expected',
    ]);
    expect(run.cli('drafts').status).not.toBe(0);
    expect(run.calls()).toEqual([]);
  });

  it.each(['duplicate', 'missing', 'security', 'support', 'foreign-package'])(
    'triage: %s decision cannot reach creation',
    (failure) => {
      const run = setup();
      run.ready();
      const ledger = run.ledger();
      if (failure === 'duplicate') ledger.registration_triage.push(ledger.registration_triage[0]);
      if (failure === 'missing') ledger.registration_triage.pop();
      if (failure === 'security') ledger.registration_triage[0].labels.push('scope:security');
      if (failure === 'support') ledger.registration_triage[0].safety_route = 'support';
      if (failure === 'foreign-package') ledger.registration_triage[0].labels.push('pkg:redis');
      run.save(ledger);

      expect(run.cli('register').status).not.toBe(0);
      expect(run.calls()).toEqual([]);
    },
  );

  it.each([
    { explicit_harness_invocation: false, investigation_only: false },
    { explicit_harness_invocation: true, investigation_only: true },
  ])('authority: restricted run completes without GitHub or artifact', (authority) => {
    const run = setup();
    put(run.input, { ...json(run.input), authority });
    run.ready();

    run.ok('register');
    run.ok('publish');

    expect(run.calls()).toEqual([]);
    expect(run.ledger().handoff).toBeNull();
    expect(existsSync(resolve(run.directory, '.omo/search-issue/artifacts'))).toBe(false);
  });

  it.each(['missing-task', 'wrong-package', 'wrong-reviewer', 'wrong-type', 'duplicate', 'malformed'])(
    'collection: %s cannot complete a native invocation',
    (failure) => {
      const run = setup();
      run.ok('init', '--input', run.input);
      const result = envelope(fixture.reviewer_results[0]);
      if (failure !== 'missing-task')
        run.ok('start', '--invocation', String(result.invocation_id), '--task-id', 'native-result');
      if (failure === 'wrong-package') result.package = 'http';
      if (failure === 'wrong-reviewer') result.reviewer = 'feature-rd';
      if (failure === 'wrong-type') result.result_type = 'rd_brief';
      if (failure === 'malformed') result.contract_version = 2;
      const input = resolve(run.directory, 'result.json');
      put(input, result);
      if (failure === 'duplicate') run.ok('collect', '--input', input);

      expect(run.cli('collect', '--input', input).status).not.toBe(0);
      expect(run.cli('drafts').status).not.toBe(0);
      expect(run.calls()).toEqual([]);
    },
  );
});
