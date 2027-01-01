import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { enforceMandatoryFirstPartyDependencyEngineAlignment } from '../../../tooling/governance/verify-platform-consistency-governance.mjs';

const nodeListenerEngine = '^24.11.0 || ^26.0.0';

describe('@fluojs/microservices runtime support metadata', () => {
  it('does not impose the TCP listener engine on the package root', () => {
    const manifest = readFileSync(new URL('../package.json', import.meta.url), 'utf8');

    expect(JSON.parse(manifest)).not.toHaveProperty('engines.node');
  });

  it('keeps TCP listener support aligned with the canonical Node platform range', () => {
    const nodePlatformManifest = readFileSync(new URL('../../platform-nodejs/package.json', import.meta.url), 'utf8');

    expect(JSON.parse(nodePlatformManifest).engines.node).toBe(nodeListenerEngine);
  });

  it('allows the full supported Node range across mandatory dependencies', () => {
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(undefined, new Set(['@fluojs/microservices'])),
    ).not.toThrow();
  });

  it('documents the supported Node.js range in both README mirrors', () => {
    // Given: the bilingual package README mirrors.
    // When: each mirror is read.
    // Then: both state the same supported Node.js range.
    for (const relativePath of ['../README.md', '../README.ko.md'] as const) {
      const readme = readFileSync(new URL(relativePath, import.meta.url), 'utf8');

      expect(readme).toContain(`Node.js \`${nodeListenerEngine}\``);
    }
  });
});
