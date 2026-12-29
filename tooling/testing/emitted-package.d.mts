export function emittedPackage(
  testUrl: string,
  name: string,
): {
  directory: string;
  root: string;
  consume<T>(read: () => T): T;
};
export function builtPackage(
  testUrl: string,
  name: string,
  snapshotPackages?: readonly string[],
): ReturnType<typeof emittedPackage>;
