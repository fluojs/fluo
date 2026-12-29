export const preparedRoot: '/prepared';
export function recordPreparedBuild(
  root: string,
  imageKey: string,
  directories?: readonly string[] | null,
  planDigest?: string | null,
  runtime?: string,
  restored?: readonly Output[],
  launchDigest?: string,
): string;
export function verifyBuildInventory(
  root: string,
  path: string | undefined,
  expectedDirectories?: readonly string[] | null,
  expectedPlanDigest?: string | null,
): boolean;
export function verifyPreparedBuild(root: string, path: string | undefined): boolean;
export function consumerRoot(root: string): string;
type Output = { path: string; mode: number; link: string | null; bin: boolean; digest: string };
export function buildOutputs(root: string, directories?: readonly string[] | null): Output[];
export function checkInstalledOutputs(
  root: string,
  directories: readonly string[] | null,
  expected: readonly Output[],
): void;
