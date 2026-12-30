import { expect, it } from 'vitest';

import { readGovernanceText } from './package-documentation.mjs';
import { enforceReactPageCatalogContract } from './react-page-catalog-contract.mjs';

const path = 'packages/react/src/page-catalog.ts';
const source = readGovernanceText(path);

it('accepts the current compiled HTTP catalog provenance', () => {
  expect(() => enforceReactPageCatalogContract()).not.toThrow();
});

it.each(['undefined', "'uri'", 'route.path.startsWith("/v") ? "uri" : undefined'])(
  'rejects erased or guessed version selection (%s)',
  (replacement) => {
    const variant = source.replace(
      'versionSelection: descriptor.metadata.versionSelection',
      `versionSelection: ${replacement}`,
    );
    expect(variant).not.toBe(source);
    expect(() =>
      enforceReactPageCatalogContract((candidate: string) =>
        candidate === path ? variant : readGovernanceText(candidate),
      ),
    ).toThrow(/authoritative HTTP version selection/u);
  },
);
