export interface DirectProcessEnvViolation {
  excerpt: string;
  line: number;
  path: string;
}

export interface NodeGlobalBufferViolation {
  excerpt: string;
  line: number;
  path: string;
}

export function isGovernedPackageSourcePath(relativePath: string): boolean;
export function collectDirectProcessEnvViolations(
  relativePaths: readonly string[],
  readSource: (relativePath: string) => string,
): DirectProcessEnvViolation[];
export function collectNodeGlobalBufferViolations(
  relativePaths: readonly string[],
  readSource: (relativePath: string) => string,
): NodeGlobalBufferViolation[];
export function enforceMandatoryFirstPartyDependencyEngineAlignment(
  readText?: (relativePath: string) => string,
  packageNames?: ReadonlySet<string>,
): void;
export function mandatoryProductionImporterPackageNamesForLockfileChange(
  previousLockfileText: string,
  currentLockfileText: string,
): Set<string>;
export function enforceCliMigrationTransformDocs(
  readText?: (relativePath: string) => string,
): void;
export function enforceCanonicalRuntimeMatrixReferences(
  readText?: (relativePath: string) => string,
): void;
export function parsePackageNamesFromFamilyTable(markdown: string, sectionTitle: string): string[];
export function enforceNoDirectProcessEnvInOrdinaryPackageSource(
  relativePaths?: readonly string[],
  readSource?: (relativePath: string) => string,
): void;
export function enforceNoNodeGlobalBufferInCloudflareWorkerServices(
  relativePaths?: readonly string[],
  readSource?: (relativePath: string) => string,
): void;
export function enforceContractCompanionUpdates(
  changedFiles: readonly string[],
  migrationGuideSnapshots?: Readonly<Record<string, { base: unknown; head: unknown }>>,
): void;
export function migrationGuideSnapshotsFromGit(
  runCommand?: (
    command: string,
    args: string[],
    options?: { allowFailure?: boolean },
  ) => { status: number; stdout: string },
  env?: { GITHUB_BASE_REF?: string },
): Record<string, { base: string; head: string }> | undefined;
export function navigationSnapshotsFromGit(
  paths: readonly string[],
  runCommand?: Parameters<typeof migrationGuideSnapshotsFromGit>[0],
  env?: { GITHUB_BASE_REF?: string },
  root?: string,
): Record<string, { base: string; head: string | undefined }> | undefined;
export function enforceEmailMigrationCompanions(changedFiles: readonly string[]): void;
export function enforceTerminusRuntimeHealthContractCompanions(
  changedFiles: readonly string[],
  readChangedPatch?: (path: string) => string,
): void;
export function enforceReactClientSubpathContract(): void;
export function enforceReactPageCatalogContract(readText?: (relativePath: string) => string): void;
export function enforceReactPageMetadataIdentityContract(): void;
export function enforceReactRscGraduationEvidenceUpdates(
  changedFiles: readonly string[],
  readText?: (relativePath: string) => string,
): void;
export function enforceReactRscGraduationGovernance(
  changedFiles: readonly string[],
  readText?: (relativePath: string) => string,
): void;
export function enforceReactRscGraduationPolicy(readText?: (relativePath: string) => string): void;
export function enforceReactServerFunctionContract(): void;
export function enforceHttpRuntimeCancellationAndContextIsolation(readText?: (relativePath: string) => string): void;
export function enforceHttpCatchAllRouteGrammarDecision(): void;
export function enforceHttpCustomMethodContract(): void;
export function enforceHttpAdapterPortabilityDocumentationContract(
  readText?: (relativePath: string) => string,
): void;
export function enforceOpenApiNullableNormalizationContract(
  readText?: (relativePath: string) => string,
): void;
export function isSupportedNodeListenerVersion(version: string): boolean;
export function enforcePlatformFastifyEngineDocumentation(
  readText?: (relativePath: string) => string,
): void;
export function enforcePlatformNodejsEngineDocumentation(
  readText?: (relativePath: string) => string,
): void;
export function enforceCloudflareWorkersLifecycleDocsSync(
  readText?: (relativePath: string) => string,
): void;
export function enforceCacheManagerNestjsMigrationDocs(
  readText?: (relativePath: string) => string,
): void;
export function enforceSerializerResponseOwnershipDocsSync(
  readText?: (relativePath: string) => string,
): void;
export function enforceExpressRuntimeMigrationDocsSync(
  readText?: (relativePath: string) => string,
): void;
export function enforcePlatformShellLifecycleContract(
  readText?: (relativePath: string) => string,
): void;
export function enforcePassportJsBridgeNestjsMigration(
  readText?: (relativePath: string) => string,
): void;
export function enforceEmailLifecycleDocsContract(
  readText?: (relativePath: string) => string,
): void;
export function enforceJwtAsyncRegistrationContract(
  readText?: (relativePath: string) => string,
): void;
export function enforceGraphqlRuntimeBoundaryDiscoverability(): void;
export function enforceMicroservicesSafetyGuidanceParity(): void;
export function enforceMicroservicesSafetyRuntimeEvidence(): void;
export function enforceRedisStreamsSubpathExportEvidence(): void;
export function enforceQueueWorkerOwnershipContract(
  readText?: (relativePath: string) => string,
): void;
export function enforceQueueWorkerOwnershipContractFromSources(
  sources: Readonly<Record<string, string>>,
): void;
export function enforceNotificationsQueueCancellationDocumentationContract(
  readText?: (relativePath: string) => string,
): void;
export function enforcePersistenceTransactionInterceptorCompatibility(
  readText?: (relativePath: string) => string,
): void;
export function enforceStudioStaticGraphLimitsContract(
  readText?: (relativePath: string) => string,
): void;
/**
 * Requires Runtime Studio declarations to use `@fluojs/core/internal` rather
 * than a Studio package import.
 */
export function enforceStudioPublicContractOwnership(
  readText?: (relativePath: string) => string,
): void;
export function main(): Promise<void>;
