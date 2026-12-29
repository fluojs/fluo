export function readRepositoryText(path: string): string;
export function packageDocumentationOwner(path: string): string;
export function readGovernanceText(path: string): string;
export function readPackageDocumentation(path: string, readText: (path: string) => string): string;
