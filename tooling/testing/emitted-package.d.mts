export function emittedPackage(testUrl: string, name: string): {
  directory: string;
  root: string;
  consume<T>(read: () => T): T;
};
