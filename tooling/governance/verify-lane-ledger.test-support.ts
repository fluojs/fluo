import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type LaneLedgerFixture = {
  run_id: string;
  lane_id: string;
  status: string;
  created_by: string;
  base_branch: string;
  merge_policy: string;
  source: Record<string, unknown>;
  authority_scope: Record<string, unknown>;
  retry_policy: Record<string, unknown>;
  lanes: [{ name: string; queue: number[] }, ...{ name: string; queue: number[] }[]];
  confirmed_issues: number[];
  release_handoffs: number[];
  dependency_graph: Record<string, unknown>;
  dependency_reasons: unknown[];
  [key: string]: unknown;
};

export const currentDir = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(currentDir, '../..');
export const validatorPath = resolve(repoRoot, 'tooling/governance/verify-lane-ledger.mjs');
export const fixtureDir = resolve(repoRoot, 'tooling/governance/fixtures/lane-ledger');
export const readyFixturePath = resolve(fixtureDir, 'valid-ready.json');
export function runValidatorPath(ledgerPath: string): string {
  return execFileSync(process.execPath, [validatorPath, ledgerPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function runValidator(fixtureName: string): string {
  return runValidatorPath(resolve(fixtureDir, fixtureName));
}

export function runInvalidValidatorPath(ledgerPath: string): string {
  try {
    runValidatorPath(ledgerPath);
  } catch (error) {
    if (error && typeof error === 'object' && 'stderr' in error) {
      return String(error.stderr);
    }
    throw error;
  }

  throw new Error(`${ledgerPath} unexpectedly passed lane ledger validation`);
}

export function runInvalidValidator(fixtureName: string): string {
  return runInvalidValidatorPath(resolve(fixtureDir, fixtureName));
}

export function runMutatedReadyLedger(
  mutate: (ledger: LaneLedgerFixture) => void,
  validate: (ledgerPath: string) => string = runInvalidValidatorPath,
): string {
  const temporaryDir = mkdtempSync(join(tmpdir(), 'fluo-lane-ledger-'));
  const temporaryLedgerPath = join(temporaryDir, 'ledger.json');

  try {
    const ledger: LaneLedgerFixture = JSON.parse(readFileSync(readyFixturePath, 'utf8'));
    mutate(ledger);
    writeFileSync(temporaryLedgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
    return validate(temporaryLedgerPath);
  } finally {
    rmSync(temporaryDir, { recursive: true, force: true });
  }
}
