import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const scripts = resolve(process.cwd(), '.agents/skills/create-ledger/scripts');
const { approvalBinding } = await import(resolve(scripts, 'approval-contracts.mjs'));
const { prepareScenario } = await import(resolve(scripts, 'contracts.mjs'));
const { publishPreparedLane } = await import(resolve(scripts, 'publication.mjs'));
export const { readIntake } = await import(resolve(scripts, '../../execute-lane/scripts/intake.mjs'));
export const repository = 'fluojs/fluo';

export function initRepository(root: string) {
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${repository}.git`], { cwd: root });
}

// Exercise the real publisher with fixture receipts bound to the supplied plan.
export function publishAndRead(
  plan: { lane_id: string; confirmed_issues: number[] },
  artifact: { search_run_id: string; selected_issues: number[] },
  issue: number,
) {
  const root = mkdtempSync(resolve(tmpdir(), 'fluo-published-intake-'));
  try {
    initRepository(root);
    const path = `.omo/search-issue/artifacts/${artifact.search_run_id}.json`;
    mkdirSync(resolve(root, '.omo/search-issue/artifacts'), { recursive: true });
    writeFileSync(resolve(root, path), JSON.stringify(artifact));
    const additions = plan.confirmed_issues.slice(artifact.selected_issues.length);
    const approvals = ['confirmed-issues', 'suggested-additions', 'lane-plan'].map((gate) => {
      const approval = {
        gate,
        approval_id: `approval-${plan.lane_id}-${gate}`,
        approved: true,
        ...(gate === 'lane-plan'
          ? { release_handoff_attestations: [] }
          : { issue_numbers: gate === 'confirmed-issues' ? artifact.selected_issues : additions }),
      };
      return { ...approval, binding_sha256: approvalBinding(approval, artifact, plan) };
    });
    const scenario = resolve(root, 'scenario.json');
    writeFileSync(
      scenario,
      JSON.stringify({
        intake: { mode: 'artifact', artifact_path: path },
        artifacts: { [path]: artifact },
        recommend_issues: true,
        recommended_issue_numbers: additions,
        approvals,
        plan,
      }),
    );
    const prepared = prepareScenario(scenario);
    const result = publishPreparedLane(root, prepared);
    if (result.status !== 'ready') {
      throw new Error(`Fixture publication failed: ${result.reason}`);
    }
    const intake = readIntake(root, result.ledger, repository, issue);
    const ledger = JSON.parse(readFileSync(resolve(root, result.ledger), 'utf8'));
    return { ledger, intake };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
