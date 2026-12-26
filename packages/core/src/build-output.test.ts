import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

const supportedBuildModules = [
  'decorators',
  'errors',
  'index',
  'internal',
  'lifecycle',
  'metadata',
  'metadata-preload',
  'public-token',
  'request-pipeline',
  'studio-contracts',
  'transaction',
  'types',
  'utils',
] as const;
const expectedDistEntries = supportedBuildModules
  .flatMap((moduleName) => [
    `${moduleName}.d.ts`,
    `${moduleName}.d.ts.map`,
    `${moduleName}.js`,
  ])
  .concat('metadata')
  .sort();

it('keeps published build output limited to supported modules', () => {
  // Given
  const { directory } = builtPackage(import.meta.url, '@fluojs/core');

  // When
  const distEntries = readdirSync(join(directory, 'dist')).sort();

  // Then
  expect(distEntries).toEqual(expectedDistEntries);
}, 300_000);
