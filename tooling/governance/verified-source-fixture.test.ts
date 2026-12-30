import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

import { verifiedSourceFixture } from './verified-source-fixture.js';

const owner = 'docs/architecture/di-and-modules.md';
const ranges = 'tooling/governance/fixtures/source-ranges/disposal.txt';
const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8');

it('rejects a missing localized reference to the source fixture', () => {
  expect(() =>
    verifiedSourceFixture(owner, 'disposal', (path) =>
      path === owner ? read(path).replace(ranges, 'missing.txt') : read(path),
    ),
  ).toThrow(`Missing ${ranges}`);
});

it('rejects drift in the referenced source rather than comparing two views of the same file', () => {
  expect(() =>
    verifiedSourceFixture(owner, 'disposal', (path) =>
      path === 'packages/di/src/container.ts' ? `// shifted source\n${read(path)}` : read(path),
    ),
  ).toThrow('Source excerpt drift: packages/di/src/container.ts:742-763');
});

it('rejects a corrupted digest independently of the source bytes', () => {
  expect(() =>
    verifiedSourceFixture(owner, 'disposal', (path) =>
      path === ranges ? read(path).replace(/[a-f0-9]{64}/u, '0'.repeat(64)) : read(path),
    ),
  ).toThrow('Source excerpt drift: packages/di/src/container.ts:742-763');
});
