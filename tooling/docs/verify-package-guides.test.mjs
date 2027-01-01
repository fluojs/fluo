import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { verifyPackageGuides } from './verify-package-guides.mjs';

async function fixture(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fluo-package-guides-'));
  const put = async (file, body) => {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, body);
  };
  try {
    await put('packages/sample/package.json', JSON.stringify({ name: '@fluojs/sample', version: '1.0.0' }));
    await put('packages/sample/README.md', '');
    await put('packages/sample/README.ko.md', '');
    await put('packages/private/package.json', JSON.stringify({ name: '@fluojs/private', private: true }));
    await put('packages/sample/src/index.ts', 'export const value = 1;\n');
    await put('tooling/docs/fixtures/package-guides/sample/example.test.ts', 'export {};\n');
    return await run(root, put);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const evidenceFile = 'tooling/docs/fixtures/package-guides/sample/evidence.json';
const evidence = {
  '@fluojs/sample': {
    sources: ['packages/sample/src/index.ts'],
    tests: ['tooling/docs/fixtures/package-guides/sample/example.test.ts'],
    compositions: ['sample + runtime'],
    verifiedCommands: ['node --test example.test.ts: exit 0'],
  },
};

test('requires local evidence for every public package, excluding private fixtures', async () => {
  await fixture(async (root) => {
    const result = await verifyPackageGuides(root);
    assert.equal(result.packages, 1);
    assert.deepEqual(result.issues, [{ code: 'missing-evidence', package: '@fluojs/sample' }]);
  });
});

test('reports affected packages from local evidence without a website page', async () => {
  await fixture(async (root, put) => {
    await put(evidenceFile, JSON.stringify(evidence));
    const result = await verifyPackageGuides(root, { changedFiles: ['packages/sample/src/index.ts'] });
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.affected, [{ package: '@fluojs/sample' }]);
  });
});

test('rejects evidence reused for a different package, unknown IDs and broken local paths', async () => {
  await fixture(async (root, put) => {
    await put('packages/other/package.json', JSON.stringify({ name: '@fluojs/other' }));
    await put('packages/other/README.md', '');
    await put('packages/other/README.ko.md', '');
    await put(
      evidenceFile,
      JSON.stringify({
        '@fluojs/sample': { ...evidence['@fluojs/sample'], tests: ['missing.test.ts', 'packages/sample/src'] },
        '@fluojs/other': evidence['@fluojs/sample'],
        '@fluojs/missing': evidence['@fluojs/sample'],
      }),
    );
    const { issues } = await verifyPackageGuides(root);
    assert.ok(issues.some((issue) => issue.code === 'unknown-package' && issue.package === '@fluojs/missing'));
    assert.deepEqual(
      issues.filter((issue) => issue.code === 'missing-evidence-path').map((issue) => issue.path),
      ['missing.test.ts', 'packages/sample/src'],
    );
    assert.deepEqual(
      issues.filter((issue) => issue.code === 'missing-package-source'),
      [{ code: 'missing-package-source', package: '@fluojs/other' }],
    );
  });
});

test('never counts a page-only entry as execution evidence', async () => {
  await fixture(async (root, put) => {
    await put(evidenceFile, JSON.stringify({ '@fluojs/sample': { page: 'sample.mdx' } }));
    const result = await verifyPackageGuides(root);
    assert.ok(result.issues.some((issue) => issue.code === 'incomplete-evidence'));
  });
});

test('rejects two evidence owners for one package even when they agree', async () => {
  await fixture(async (root, put) => {
    await put(evidenceFile, JSON.stringify(evidence));
    await put('tooling/docs/fixtures/package-guides/other/evidence.json', JSON.stringify(evidence));
    assert.ok(
      (await verifyPackageGuides(root)).issues.some(
        (issue) => issue.code === 'duplicate-evidence' && issue.package === '@fluojs/sample',
      ),
    );
  });
});

test('package navigation rejects a public package missing both READMEs even without docs', async () => {
  await fixture(async (root, put) => {
    await put(evidenceFile, JSON.stringify(evidence));
    await rm(path.join(root, 'packages/sample/README.md'));
    await rm(path.join(root, 'packages/sample/README.ko.md'));

    const { issues } = await verifyPackageGuides(root);

    assert.deepEqual(issues.map((issue) => issue.path).sort(), [
      'packages/sample/README.ko.md',
      'packages/sample/README.md',
    ]);
  });
});

async function checkNavigation(overrides) {
  return fixture(async (root, put) => {
    await put(evidenceFile, JSON.stringify(evidence));
    const files = {
      'README.md': '[Docs](./docs/README.md)',
      'README.ko.md': '[문서](./docs/README.ko.md)',
      'docs/README.md': '[API][api] [Topic](./topic.md)\n\n[api]: ./reference/api.md#usage',
      'docs/README.ko.md': '[API](./reference/api.ko.md) [주제](./topic.ko.md)',
      'docs/reference/api.md':
        '## Usage\n[Docs](../README.md) [Source](../../src/index.ts) [Tree](../../src/) [Site](https://example.org)',
      'docs/reference/api.ko.md': '## Example\n[문서](../README.ko.md) [예시](#example)',
      'docs/topic.md': '[Docs](./README.md)',
      'docs/topic.ko.md': '[문서](./README.ko.md)',
      ...overrides,
    };
    for (const [file, body] of Object.entries(files)) {
      if (body !== null) {
        await put(`packages/sample/${file}`, body);
      }
    }
    return verifyPackageGuides(root);
  });
}

for (const [scenario, overrides, code, file] of [
  ['absent index', { 'docs/README.md': null, 'docs/README.ko.md': null }, 'missing-package-doc', 'docs/README.md'],
  ['missing translation', { 'docs/reference/api.ko.md': null }, 'missing-package-doc', 'docs/reference/api.ko.md'],
  ['Korean-only topic', { 'docs/topic.md': null }, 'missing-package-doc', 'docs/topic.md'],
  ['wrong index locale', { 'README.ko.md': '[Docs](./docs/README.md)' }, 'missing-package-doc-link', 'README.ko.md'],
  [
    'inactive nested page',
    {
      'docs/README.md': '[Topic](./topic.md)\n\n`[API](./reference/api.md)`',
      'README.md': '[Docs](./docs/README.md) [API](./docs/reference/api.md)',
    },
    'missing-package-doc-link',
    'docs/README.md',
  ],
  [
    'wrong topic locale',
    {
      'docs/README.ko.md': '[API](./reference/api.ko.md) [Topic](./topic.md)',
    },
    'missing-package-doc-link',
    'docs/README.ko.md',
  ],
  [
    'wrong backlink locale',
    { 'docs/reference/api.ko.md': '[Docs](../README.md)' },
    'missing-package-doc-link',
    'docs/reference/api.ko.md',
  ],
  ['missing backlink', { 'docs/topic.md': '[Package](../README.md)' }, 'missing-package-doc-link', 'docs/topic.md'],
  [
    'broken relative link',
    { 'docs/reference/api.md': '## Usage\n[Docs](../README.md) [Guide](../missing.md#usage)' },
    'invalid-package-doc-link',
    'docs/reference/api.md',
  ],
  [
    'directory posing as a page',
    {
      'docs/topic.md': '[Docs](./README.md) [Source](../src/page.md)',
      'src/page.md/index.ts': '',
    },
    'invalid-package-doc-link',
    'docs/topic.md',
  ],
]) {
  test(`package navigation rejects ${scenario}`, async () => {
    const { issues } = await checkNavigation(overrides);

    assert.ok(issues.some((issue) => issue.code === code && issue.path === `packages/sample/${file}`));
  });
}

test('package navigation warns only for package READMEs above 250 lines', async () => {
  const { issues, warnings } = await checkNavigation({
    'README.md': `[Docs](./docs/README.md)\n${'line\n'.repeat(249)}`,
    'README.ko.md': `[문서](./docs/README.ko.md)\n${'line\n'.repeat(250)}`,
    'docs/topic.ko.md': `[문서](./README.ko.md)\n${'line\n'.repeat(250)}`,
  });

  assert.deepEqual(issues, []);
  assert.deepEqual(warnings, [
    { code: 'long-package-doc', package: '@fluojs/sample', path: 'packages/sample/README.ko.md', lines: 251 },
  ]);
});

test('package fragments resolve aliases, inline code, encoded Korean and duplicate heading IDs', async () => {
  const { issues } = await checkNavigation({
    'README.md': '[Docs](./docs/README.md) [Old](./docs/topic.md#old-api) [Named](./docs/topic.md#v1)',
    'docs/topic.md': [
      '[Docs](./README.md) [First](#fetchkeyt--api) [Next](#fetchkeyt--api-1)',
      '<a id="old-api"></a>',
      "<a name='v1'></a>",
      '## `fetchKey<T>()` & API',
      '## `fetchKey<T>()` & API',
      '',
      'Other options',
      '---',
      '[Options](#other-options)',
    ].join('\n'),
    'docs/topic.ko.md': '[문서](./README.ko.md) [예시](./reference/api.ko.md?plain=1#api-%EC%82%AC%EC%9A%A9)',
    'docs/reference/api.ko.md': '[문서](../README.ko.md)\n## `API` 사용',
  });

  assert.deepEqual(issues, []);
});

test('package fragments reject missing and inactive targets in the actual destination', async () => {
  const { issues } = await checkNavigation({
    'README.md': '## Elsewhere\n[Docs](./docs/README.md) [Other](./docs/topic.md#elsewhere) [Local](#gone)',
    'docs/topic.md': [
      '[Docs](./README.md) [Code](#hidden) [Comment](#alias) [Extra](#real-1) [Literal](#fake)',
      '````md',
      '```',
      '## Hidden',
      '## Real',
      '````',
      '<!--',
      '<a id="alias"></a>',
      '-->',
      '`<a id="fake"></a>`',
      '## Real',
      '<a data-id="data"></a> [Data](#data)',
    ].join('\n'),
  });

  assert.deepEqual(issues.map((issue) => issue.link).sort(), [
    '#alias',
    '#data',
    '#fake',
    '#gone',
    '#hidden',
    '#real-1',
    './docs/topic.md#elsewhere',
  ]);
});
