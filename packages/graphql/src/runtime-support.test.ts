import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { enforceMandatoryFirstPartyDependencyEngineAlignment } from '../../../tooling/governance/verify-platform-consistency-governance.mjs';

describe('@fluojs/graphql runtime support metadata', () => {
  it('declares the patched ws dependency floor', () => {
    const manifest = readFileSync(new URL('../package.json', import.meta.url), 'utf8');

    expect(manifest).toContain('"ws": "^8.21.0"');
  });

  it('omits a package-wide Node.js engine constraint', () => {
    const manifest = readFileSync(new URL('../package.json', import.meta.url), 'utf8');

    expect(JSON.parse(manifest)).not.toHaveProperty('engines.node');
  });

  it('checks mandatory dependencies against the supported Node.js runtime window', () => {
    expect(() => enforceMandatoryFirstPartyDependencyEngineAlignment(
      undefined, new Set(['@fluojs/graphql']),
    )).not.toThrow();
  });
});
