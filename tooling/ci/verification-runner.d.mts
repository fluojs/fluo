import type { LaneReview, VerificationPlan } from './local-verification.mjs';
import type { buildOutputs } from './prepared-build.mjs';

type Observations = {
  readonly attempt: string;
  readonly observations: readonly {
    readonly attempt: string;
    readonly taskId: string;
    readonly root: string;
    readonly commandDigest: string;
    readonly commandStartedAt?: string;
    readonly launchStartedAt?: string;
    readonly launchDigest?: string;
    readonly runtime: string;
    readonly headSha: string;
    readonly treeSha: string;
    readonly planDigest: string;
    readonly nativeDigest?: string;
    readonly traceDigest?: string;
    readonly next?: {
      readonly evidence: string;
      readonly files: readonly { readonly name: string; readonly size: number; readonly digest: string }[];
    };
    readonly groups?: {
      readonly count: number;
      readonly declared: readonly string[];
      readonly results: readonly {
        readonly file: string;
        readonly id: string;
        readonly name: string;
        readonly status: string;
        readonly reason?: string;
      }[];
    };
    readonly selection?: readonly (readonly [string, string, string])[];
    readonly optionsMatch?: boolean;
    readonly cwd?: string;
    readonly argv?: readonly string[];
    readonly browserRuns?: readonly {
      readonly surface: string;
      readonly argv: readonly string[];
      readonly cwd: string;
      readonly configFile: string;
      readonly projects: readonly string[];
      readonly selection?: readonly (readonly [string, string, string, string])[] | null;
      readonly shard: null;
      readonly startTime: string;
      readonly duration: number;
    }[];
    readonly suiteCount?: number;
    readonly index: number;
    readonly runner: 'node' | 'vitest' | 'playwright' | 'bun';
    readonly scope: string;
    readonly count: number;
    readonly status: string;
    readonly shard?: string;
    readonly declared: readonly string[];
    readonly cases: readonly {
      readonly file: string;
      readonly id: string;
      readonly status: string;
      readonly name?: string;
      readonly startTime?: string;
      readonly duration?: number;
      readonly project?: string;
      readonly surface?: string;
      readonly reason?: string;
    }[];
  }[];
};

export type VerificationTaskResult = Observations & {
  readonly launchDigest?: string;
  readonly stage: 'execution' | 'preparation' | 'consumption';
  readonly reports: readonly { readonly path: string; readonly digest: string }[];
  readonly inputDigest: string | null;
  readonly version: 2;
  readonly taskId: string;
  readonly status: 'passed' | 'failed';
  readonly headSha: string;
  readonly treeSha: string;
  readonly planDigest: string;
  readonly imageKey: string;
  readonly imageId: string;
  readonly environment: Readonly<Record<string, unknown>>;
  readonly commands: readonly {
    readonly command: VerificationPlan['tasks'][number]['commands'][number];
    readonly stdoutBytes: number;
    readonly stderrBytes: number;
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly exitCode: number | null;
    readonly signal: string | null;
    readonly spawnError: string | null;
    readonly identityBefore: { readonly headSha: string; readonly treeSha: string; readonly statusDigest: string };
    readonly identityAfter: {
      readonly headSha: string;
      readonly treeSha: string;
      readonly statusDigest: string;
    } | null;
  }[];
  readonly logs: readonly {
    readonly commandIndex: number;
    readonly path: string;
    readonly digest: string;
    readonly origin: string;
  }[];
  readonly artifacts: readonly { readonly path: string; readonly digest: string; readonly size: number }[];
  readonly startedAt: string;
  readonly completedAt: string;
};

export function validatePlan(plan: VerificationPlan, catalogRoot?: string): VerificationPlan;
export function validateTaskResult(
  plan: VerificationPlan,
  task: VerificationPlan['tasks'][number],
  result: VerificationTaskResult,
  output: string,
  artifacts: string,
): VerificationTaskResult;
export function aggregateResults(
  plan: VerificationPlan,
  output: string,
  artifacts: string,
  jobResults?: Readonly<Record<string, { readonly result: string }>> | null,
  catalogRoot?: string,
): VerificationTaskResult[];
export function restoreBuildInputs(
  plan: VerificationPlan,
  task: VerificationPlan['tasks'][number],
  artifacts: string,
  root: string,
  metadataDigest: string,
): { outputs: ReturnType<typeof buildOutputs>; installationDigest: string } | undefined;
export function installationDigest(root: string): string;
export function inspectTaskTools(
  lock: VerificationPlan['environment']['lock'],
  task: VerificationPlan['tasks'][number],
  cwd: string,
  env: NodeJS.ProcessEnv,
): { node: string; pnpm?: string; npm?: string };
export function runTask(
  plan: VerificationPlan,
  taskId: string,
  output: string,
  artifacts: string,
  planPath: string,
  sourceRoot?: string,
): VerificationTaskResult;
export function main(argv?: readonly string[]): void;

type HostLaunch = {
  readonly laneReview?: LaneReview;
  readonly attempt: string;
  readonly startedAt: string;
  readonly headSha: string;
  readonly treeSha: string;
  readonly planDigest: string;
};

export type VerificationHostResult = Observations &
  HostLaunch & {
    readonly driver: { readonly node: string; readonly platform: string; readonly arch: string };
    readonly checkout: string;
    readonly root: string;
    readonly reports: readonly { readonly path: string; readonly digest: string }[];
    readonly status: 'passed' | 'failed';
    readonly commands: readonly {
      readonly command: VerificationPlan['hostChecks'][number];
      readonly startedAt: string;
      readonly finishedAt: string;
      readonly stdoutBytes: number;
      readonly stderrBytes: number;
      readonly exitCode: number | null;
      readonly signal: string | null;
      readonly spawnError: string | null;
    }[];
    readonly logs: readonly { readonly path: string; readonly digest: string; readonly origin: string }[];
  };
export function recordHostLaunch(
  plan: VerificationPlan,
  output: string,
  startedAt: string,
  laneReview?: LaneReview,
): HostLaunch;
export function runLaunchedHostChecks(
  plan: VerificationPlan,
  launch: HostLaunch,
  paths: { readonly output: string; readonly sourceRoot: string },
): VerificationHostResult;
export function runHostChecks(plan: VerificationPlan, output: string, sourceRoot?: string): VerificationHostResult;
export function validateHostChecks(
  plan: VerificationPlan,
  result: VerificationHostResult,
  output: string,
): VerificationHostResult;
