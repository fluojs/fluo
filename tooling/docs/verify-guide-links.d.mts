export function activeLinks(markdown: string): IterableIterator<string>;
export function markdownAnchors(markdown: string): ReadonlySet<string>;
export function verifyGuideLinks(readText: (path: string) => string): void;
