import { describe, expect, it } from 'vitest';

import { readGovernanceText } from '../../../tooling/governance/package-documentation.mjs';
import { enforceBunBoundedDrainDocs as enforceBoundedDrainDocumentation } from '../../../tooling/governance/platform-shell-lifecycle-contract.mjs';

const docs = [
  {
    path: 'packages/platform-bun/README.md',
    language: 'English',
    retainedState: 'accepted work and adapter state remain retained until the underlying drain settles',
    timeout: 'bounded timeout only rejects the caller-facing `close()` promise',
    forcedTeardown: 'Bun forcefully tears the server down',
  },
  {
    path: 'packages/platform-bun/README.ko.md',
    language: 'Korean',
    retainedState: '수락된 작업과 adapter state는 underlying drain이 끝날 때까지 유지됩니다',
    timeout: 'bounded timeout은 caller-facing `close()` promise만 reject합니다',
    forcedTeardown: 'Bun이 서버를 강제로 내리기 전에',
  },
] as const;

function overrideFile(relativePath: string, transform: (content: string) => string): (requestedPath: string) => string {
  return (requestedPath) => {
    const original = readGovernanceText(requestedPath);

    if (requestedPath !== relativePath) {
      return original;
    }

    const mutated = transform(original);

    if (mutated === original) {
      throw new Error(
        `Governance fixture for ${relativePath} left the source unchanged: update its anchor so this test continues to prove the guard detects documentation drift.`,
      );
    }

    return mutated;
  };
}

describe('Bun bounded-drain documentation contract', () => {
  it.each(docs)('rejects forced teardown outside the contract sections in $language', ({ path, forcedTeardown }) => {
    const readMutated = overrideFile(path, (content) => `${content}\n## FAQ\n\n${forcedTeardown} after timeout.\n`);
    expect(() => enforceBoundedDrainDocumentation(readMutated)).toThrow(/forced server teardown/u);
  });

  it.each(
    docs.flatMap((document) =>
      (document.language === 'English' ? ['Overview', 'Adapter Contract'] : ['개요', '어댑터 계약']).flatMap(
        (heading) =>
          [
            [
              document,
              heading,
              'timeout',
              document.language === 'English'
                ? /The bounded timeout only rejects the caller-facing `close\(\)` promise/u
                : /bounded timeout은 caller-facing `close\(\)` promise만 reject합니다/u,
            ],
            [
              document,
              heading,
              'retention',
              document.language === 'English'
                ? /accepted work and adapter state remain retained until the underlying drain settles/u
                : /수락된 작업과 adapter state는 underlying drain이 끝날 때까지 유지(?:됩니다|되며)/u,
            ],
            [document, heading, 'ingress', /503/u],
            [document, heading, 'server-stop', /server\.stop\(stopActiveConnections\)/u],
          ] as const,
      ),
    ),
  )('requires %s %s %s independently despite a healthy other section', (document, heading, _name, pattern) => {
    const readWithoutClause = overrideFile(document.path, (content) => {
      const sectionPattern = new RegExp(`(^## ${heading}\\s*\\n)([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'mu');
      return content.replace(
        sectionPattern,
        (_section, title: string, body: string) => title + body.replace(pattern, 'omitted'),
      );
    });

    expect(() => enforceBoundedDrainDocumentation(readWithoutClause)).toThrow(document.path);
  });

  it.each(docs)('rejects one missing retained-state clause while another remains in $language', (document) => {
    const missing = overrideFile(document.path, (content) => content.replace(document.retainedState, ''));

    expect(() => enforceBoundedDrainDocumentation(missing)).toThrow(/accepted work and adapter state/u);
  });

  it.each(docs)('accepts line wrapping inside $language bounded-close guidance', (document) => {
    const wrapped = overrideFile(document.path, (content) =>
      content.replaceAll(
        document.timeout,
        document.timeout
          .replace('timeout only rejects', 'deadline rejects only')
          .replace('timeout은 caller-facing', '제한 시간은 호출자')
          .replace('reject합니다', '거부합니다')
          .replaceAll(' ', '\n'),
      ),
    );

    expect(() => enforceBoundedDrainDocumentation(wrapped)).not.toThrow();
  });

  it.each(docs)('rejects a paraphrased forced teardown in $language', (document) => {
    const contradictory = overrideFile(document.path, (content) =>
      content.replace(document.timeout, `${document.timeout}. Timeout force-closes the server.`),
    );

    expect(() => enforceBoundedDrainDocumentation(contradictory)).toThrow(/forced server teardown/u);
  });

  it('documents caller-facing timeout without promising forced teardown', () => {
    expect(() => enforceBoundedDrainDocumentation()).not.toThrow();
  });

  it.each(docs)('rejects missing retained-state documentation in $language README', (document) => {
    const readWithoutRetainedState = overrideFile(document.path, (content) =>
      content.replaceAll(document.retainedState, ''),
    );

    expect(() => enforceBoundedDrainDocumentation(readWithoutRetainedState)).toThrow(
      /accepted work and adapter state remain retained/i,
    );
  });

  it.each(docs)('rejects forced-teardown documentation in $language README', (document) => {
    const readWithForcedTeardown = overrideFile(document.path, (content) =>
      content.replace(document.timeout, `${document.timeout} ${document.forcedTeardown}`),
    );

    expect(() => enforceBoundedDrainDocumentation(readWithForcedTeardown)).toThrow(
      /must not promise forced server teardown/i,
    );
  });
});
