export type VerificationIdentity = {
  readonly baseRef: string;
  readonly baseSha: string;
  readonly changedFilesDigest: string;
  readonly clean: boolean;
  readonly diffDigest: string;
  readonly headSha: string;
  readonly mergeBase: string;
  readonly root: string;
  readonly treeSha: string;
  readonly worktreeStatusDigest: string;
};

export type VerificationCommand = {
  readonly executable: 'pnpm' | 'node' | 'bun';
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly runtimeVersion?: string;
  readonly when?: string;
};

export type VerificationTask = {
  readonly id: string;
  readonly runtime: 'primary' | 'compat24' | 'compat26' | 'runtimeFloor';
  readonly dependencies: readonly string[];
  readonly capabilities: readonly string[];
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly commands: readonly VerificationCommand[];
};

export type VerificationManifest = {
  readonly intentionalOverlap: Readonly<Record<string, string>>;
  readonly separateTests: Readonly<Record<string, string>>;
  readonly testOwners: Readonly<Record<string, readonly string[]>>;
  readonly version: 2;
  readonly testProjects: Readonly<
    Record<
      string,
      {
        readonly include: readonly string[];
        readonly exclude: readonly string[];
      }
    >
  >;
  readonly hostChecks: readonly (VerificationCommand & { readonly id: string })[];
  readonly tasks: readonly VerificationTask[];
  readonly companions: readonly {
    readonly commands: readonly VerificationCommand[];
    readonly id: string;
    readonly when: string;
  }[];
  readonly rules: readonly { readonly commands: readonly VerificationCommand[]; readonly prefix: string }[];
  readonly scope: {
    readonly fullPrefixes: readonly string[];
    readonly fullPaths: readonly string[];
    readonly companionEdges?: readonly {
      readonly owners: readonly string[];
      readonly consumers?: readonly string[];
      readonly tasks?: readonly string[];
      readonly buildPackages?: readonly string[];
      readonly toolingPaths?: readonly string[];
    }[];
  };
};

export type VerificationPlan = {
  readonly intentionalOverlap: Readonly<Record<string, string>>;
  readonly attempt?: string;
  readonly launchDigest?: string;
  readonly executions: readonly {
    readonly taskId: string;
    readonly index: number;
    readonly runner: 'vitest' | 'node' | 'playwright' | 'bun';
    readonly scope: string;
    readonly files: readonly string[];
    readonly shard?: string;
  }[];
  readonly version: 2;
  readonly hostChecks: readonly (VerificationCommand & { readonly id: string })[];
  readonly profile: 'pr' | 'extended';
  readonly changedFiles: readonly string[];
  readonly cleanDist: boolean;
  readonly companionChecks: readonly string[];
  readonly capabilityTasks: Readonly<Record<string, readonly string[]>>;
  readonly environment: {
    readonly lock: Readonly<Record<string, unknown>>;
    readonly lockDigest: string;
    readonly imageKey: string;
  };
  readonly identity: VerificationIdentity;
  readonly source: { readonly headSha: string; readonly treeSha: string; readonly baseSha: string };
  readonly manifestDigest: string;
  readonly semanticDigest: string;
  readonly mode: 'full' | 'scoped' | 'docs';
  readonly forceFull: boolean;
  readonly selection: import('./detect-pr-verification-scope.mjs').VerificationSelection;
  readonly notApplicableCapabilities: Readonly<Record<string, string>>;
  readonly notApplicableCommands: readonly {
    readonly taskId: string;
    readonly command: VerificationCommand;
    readonly reason: string;
  }[];
  readonly testCatalog: Readonly<Record<string, readonly string[]>>;
  readonly tasks: readonly VerificationTask[];
};

export type LaneReview = {
  readonly work_sha256: string;
  readonly reviews_sha256: string;
  readonly reviewAcceptedAt: string;
  readonly headSha: string;
  readonly baseSha: string;
};

export function laneReviewKey(review: LaneReview): string;
export function matchesLaneReview(
  review: unknown,
  source: VerificationPlan['source'],
  startedAt: string,
): review is LaneReview;

export type VerificationReceiptEvidence = {
  readonly receiptPath: string;
  readonly receiptSha256: string;
  readonly worktree: string;
};

export function digest(value: string | Buffer): string;
export function semanticPlanDigest(plan: VerificationPlan): string;
export function taskToolPolicy(
  lock: VerificationPlan['environment']['lock'],
  task: VerificationTask,
): {
  readonly node: string;
  readonly pnpm: string | undefined;
  readonly requiresNpm: boolean;
};
export function selectedToolsMatch(policy: ReturnType<typeof taskToolPolicy>, selected: unknown): boolean;
export function manifestPath(root: string): string;
export function readVerificationManifest(path?: URL | string): VerificationManifest;
type ImageRecipe = { readonly dockerfile: Buffer; readonly installer: Buffer };
export function buildVerificationPlan(input: {
  readonly recipe?: ImageRecipe;
  readonly changedFiles: readonly string[];
  readonly identity: VerificationIdentity;
  readonly manifest?: VerificationManifest;
  readonly profile?: 'pr' | 'extended';
  readonly lock?: Readonly<Record<string, unknown>>;
  readonly root?: string;
  readonly forceFull?: boolean;
}): VerificationPlan;
export function verificationModeForChanges(
  changedFiles: readonly string[],
  manifest?: VerificationManifest,
): 'full' | 'scoped' | 'docs';
export function receiptIsCurrent(receipt: unknown, identity: VerificationIdentity, recipe?: ImageRecipe): boolean;
export function receiptMatchesPlan(
  receipt: unknown,
  identity: VerificationIdentity,
  plan: VerificationPlan,
  recipe?: ImageRecipe,
): boolean;
export function validateReceiptEvidence(
  receipt: unknown,
  evidence: VerificationReceiptEvidence,
  recipe?: ImageRecipe,
): { readonly valid: boolean; readonly reason?: string };
export function validateReceiptOriginals(
  receipt: unknown,
  root: string,
): { readonly valid: boolean; readonly reason?: string };
export function validateReceipt(
  receipt: unknown,
  recipe?: ImageRecipe,
): { readonly valid: boolean; readonly reason?: string };
