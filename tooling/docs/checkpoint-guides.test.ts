import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { verifyGuideLinks } from './verify-guide-links.mjs';

const root = 'integration-apps/fluo-blog';
const en = `${root}/README.md`;
const ko = `${root}/README.ko.md`;
const manifest = `${root}/package.json`;
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function change(target: string, edit: (source: string) => string) {
  return () => verifyGuideLinks((path) => (path === target ? edit(read(path)) : read(path)));
}

describe('executable checkpoint documentation', () => {
  it('reads the Korean guide first and requires both locales for the complete example', () => {
    const reads: string[] = [];
    verifyGuideLinks((path) => {
      if (path === en || path === ko) reads.push(path);
      return read(path);
    });
    expect(reads).toEqual([ko, en]);
  });

  it.each([manifest, en, ko, `${root}/02-dependency-injection/src/main.ts`])('reports a missing input: %s', (path) => {
    expect(
      change(path, () => {
        throw new Error(path);
      }),
    ).toThrow(path);
  });

  it('rejects a build key that disagrees with its checkpoint', () => {
    expect(change(manifest, (s) => s.replace('build:02', 'build:09'))).toThrow('identity mismatch');
  });

  it('rejects a shortened build inventory', () => {
    expect(change(manifest, () => '{"scripts":{}}')).toThrow('Missing checkpoint scripts');
  });

  it('rejects an omitted checkpoint even when the other locale lists it', () => {
    expect(change(ko, (s) => s.replace('\n01-first-route/', '\n'))).toThrow('checkpoint order');
  });

  it('rejects a translated command that would run a different program', () => {
    expect(change(en, (s) => s.replace('```bash\n', '```bash\nexit 1\n'))).toThrow('inconsistent executable examples');
  });

  it.each(['./missing.md', './README.missing.ko.md', '/docs/tutorial/index', '/ko/docs/tutorial/index'])(
    'rejects a missing local target: %s',
    (url) => {
      expect(change(ko, (s) => `${s}\n[Guide](${url})\n`)).toThrow(/ENOENT|invalid local link/u);
    },
  );

  it('ignores links in fenced code and does not request remote tutorials', () => {
    const sample = '\n```text\n[Example](./missing.md)\n```\n[Website](https://example.invalid)\n';
    expect(change(en, (s) => s + sample)).not.toThrow();
  });
});
