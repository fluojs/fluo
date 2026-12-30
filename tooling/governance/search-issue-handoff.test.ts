import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const canonicalValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonicalValue);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonicalValue(entry)]),
  );
};

const approvalBinding = (
  approval: Readonly<Record<string, unknown>>,
  artifact: Readonly<Record<string, unknown>>,
  plan: Readonly<Record<string, unknown>>,
): string =>
  createHash('sha256')
    .update(
      JSON.stringify(
        canonicalValue({
          version: 1,
          gate: approval['gate'],
          approval_id: approval['approval_id'],
          artifact_id: artifact['artifact_id'],
          artifact_sha256: artifact['sha256'],
          issue_numbers: approval['issue_numbers'] ?? [],
          plan,
        }),
      ),
    )
    .digest('hex');

const root = process.cwd();
const searchFixture = resolve(root, '.agents/skills/search-issue/scripts/run-scenario.mjs');
const createLedgerFixture = resolve(root, '.agents/skills/create-ledger/scripts/fixtures/run-scenario.mjs');
const ledgerVerifier = resolve(root, 'tooling/governance/verify-lane-ledger.mjs');

const parseRecord = (value: string): Readonly<Record<string, unknown>> => {
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new TypeError('Expected a JSON object.');
  }
  return Object.fromEntries(Object.entries(parsed));
};

describe('search issue handoff', () => {
  it('passes the confirmed artifact into create-ledger and rejects alternate paths and obsolete artifacts', () => {
    const outputRoot = mkdtempSync(resolve(tmpdir(), 'fluo-search-handoff-'));
    const createOutput = resolve(outputRoot, 'create-output');
    const scenarioPath = resolve(outputRoot, 'create-scenario.json');

    try {
      execFileSync(process.execPath, [
        searchFixture,
        '--fixture-only',
        '--scenario',
        resolve(root, 'tooling/governance/fixtures/search-issue-native/full-registration.json'),
        '--out',
        outputRoot,
      ]);
      const input = '.omo/search-issue/artifacts/search-native-full-registration.json';
      const artifact = parseRecord(readFileSync(resolve(outputRoot, input), 'utf8'));
      expect(artifact['repository']).toBe('fluojs/fluo');
      const issues = artifact['selected_issues'];
      if (!Array.isArray(issues)) throw new TypeError('Expected confirmed issue numbers.');
      expect(artifact['issue_digests']).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/u)]);
      const plan = {
        preflight_overlap: 1,
        dependency_reasons: [],
        lane_id: 'lane-search-runtime',
        base_branch: 'main',
        source: {
          artifact_id: artifact['artifact_id'],
          sha256: artifact['sha256'],
        },
        merge_policy: 'supervisor-auto',
        pr_merge_method: 'squash',
        authority_scope: {
          issue_creation: false,
          pr_creation: true,
          pr_merge: true,
          publish_via_github_actions: false,
          cleanup_command_worktrees: true,
          root_main_sync_ff_only: true,
        },
        retry_policy: {
          retry_count_is_terminal: true,
          max_same_failure_repeats: 3,
          max_wall_clock_minutes: 180,
          stop_on_child_contract_error: true,
        },
        confirmed_issues: issues,
        suggested_but_excluded: [],
        backlog_candidates: [],
        release_handoffs: [],
        lanes: [{ name: 'runtime', queue: issues }],
        dependency_graph: {},
      };
      const approvals = [
        {
          gate: 'confirmed-issues',
          approval_id: 'approval-lane-search-runtime-confirmed-issues',
          approved: true,
          issue_numbers: issues,
        },
        {
          gate: 'suggested-additions',
          approval_id: 'approval-lane-search-runtime-suggested-additions',
          approved: true,
          issue_numbers: [],
        },
        {
          gate: 'lane-plan',
          approval_id: 'approval-lane-search-runtime-lane-plan',
          approved: true,
          release_handoff_attestations: [],
        },
      ].map((approval) => ({
        ...approval,
        binding_sha256: approvalBinding(approval, artifact, plan),
      }));
      const prepare = (artifactPath: string, selected: Readonly<Record<string, unknown>>) => {
        writeFileSync(
          scenarioPath,
          JSON.stringify({
            intake: { mode: 'artifact', artifact_path: artifactPath },
            artifacts: { [artifactPath]: selected },
            approvals,
            recommended_issue_numbers: [],
            plan,
          }),
        );
        return parseRecord(
          execFileSync(
            process.execPath,
            [createLedgerFixture, '--fixture-only', '--scenario', scenarioPath, '--out', createOutput],
            { encoding: 'utf8' },
          ),
        );
      };

      expect(prepare(input.replace('artifacts/', 'artifacts/legacy/'), artifact)).toMatchObject({ status: 'rejected' });
      expect(
        prepare(input, { version: 1, search_run_id: artifact['search_run_id'], selected_issues: issues }),
      ).toMatchObject({ status: 'rejected' });
      const result = prepare(input, artifact);

      expect(result).toEqual({
        status: 'ready',
        ledger: '.omo/ledgers/lane-search-runtime.json',
      });
      const ledgerPath = resolve(createOutput, '.omo/ledgers/lane-search-runtime.json');
      const ledger = parseRecord(readFileSync(ledgerPath, 'utf8'));
      expect(ledger).not.toHaveProperty('version');
      expect(ledger).toMatchObject({
        status: 'ready',
        created_by: 'create-ledger',
        lane_id: plan.lane_id,
        run_id: plan.lane_id,
        source: { ...plan.source, search_ledger: input },
      });
      for (const approval of approvals) {
        const path = resolve(createOutput, `.omo/approvals/${approval.approval_id}.json`);
        expect(parseRecord(readFileSync(path, 'utf8'))).toMatchObject({
          version: 1,
          gate: approval.gate,
          binding_sha256: approval.binding_sha256,
        });
      }
      expect(
        execFileSync(process.execPath, [ledgerVerifier, ledgerPath], {
          encoding: 'utf8',
        }),
      ).toContain('Lane ledger check passed for 1 file(s).');
    } finally {
      rmSync(outputRoot, { recursive: true, force: true });
    }
  });
});
