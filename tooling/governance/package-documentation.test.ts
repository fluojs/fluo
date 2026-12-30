import { expect, it } from 'vitest';

import { readPackageDocumentation } from './package-documentation.mjs';
import { enforceContractCompanionUpdates } from './verify-platform-consistency-governance.mjs';

it.each(['.md', '.ko.md'])('package docs: %s index -> only directly linked local owners count once', (suffix) => {
  const other = suffix === '.md' ? '.ko.md' : '.md';
  const home = `[Docs](./docs/README${suffix})`;
  const index = [
    `[API](./reference/api${suffix})`,
    `[Anchor](./reference/api${suffix}#entry)`,
    `[Topic](./topic${suffix})`,
    `[Other](./topic${other})`,
    `[Outside](../other${suffix})`,
    `[External](https://example.org/topic${suffix})`,
    `<!-- [Hidden](./hidden${suffix}) -->`,
    `\`[Example](./example${suffix})\``,
  ].join('\n');
  const api = `[Further reading](./hidden${suffix})`;
  const files = new Map([
    [`packages/demo/README${suffix}`, home],
    [`packages/demo/docs/README${suffix}`, index],
    [`packages/demo/docs/reference/api${suffix}`, api],
    [`packages/demo/docs/topic${suffix}`, 'topic'],
  ]);

  const text = readPackageDocumentation(
    `packages/demo/README${suffix}`,
    (path) => files.get(path) ?? `unexpected: ${path}`,
  );

  expect(text).toBe([home, api, 'topic'].join('\n\n'));
});

it.each([
  ['packages/demo/README.md', 'summary'],
  ['packages/demo/README.md', '[Wrong locale](./docs/README.ko.md)'],
  ['packages/demo/README.md', '```\n[Docs](./docs/README.md)\n```'],
  ['packages/demo/src/index.ts', '[Docs](./docs/README.md)'],
  ['examples/demo/README.md', '[Docs](./docs/README.md)'],
])('package docs: %s without an active package index -> original bytes only', (path, source) => {
  const result = readPackageDocumentation(path, (candidate) => (candidate === path ? source : 'unexpected'));

  expect(result).toBe(source);
});

it('package docs: missing linked owner -> propagate the read failure', () => {
  const read = (path: string) => {
    if (path === 'packages/demo/README.md') return '[Docs](./docs/README.md)';
    if (path === 'packages/demo/docs/README.md') return '[API](./reference/api.md)';
    throw new Error(`Missing ${path}`);
  };

  expect(() => readPackageDocumentation('packages/demo/README.md', read)).toThrow(
    'Missing packages/demo/docs/reference/api.md',
  );
});

it('Queue companion gate: topic-only change -> still requires producer regression evidence', () => {
  const changed = [
    'packages/queue/docs/reference/dispatch.ko.md',
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
    'tooling/governance/package-documentation.test.ts',
  ];

  expect(() => enforceContractCompanionUpdates(changed)).toThrow('packages/queue/src/public-surface.test.ts');
});
