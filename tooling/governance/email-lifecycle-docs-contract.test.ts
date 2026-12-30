import { describe, expect, it } from 'vitest';

import { readGovernanceText as read } from './package-documentation.mjs';
import { enforceEmailLifecycleDocsContract, enforceSlackDocsContract } from './email-lifecycle-docs-contract.mjs';

it('rejects a Korean claim that delivery cannot proceed without startup verification', () => {
  const path = 'docs/reference/package-surface.ko.md';
  const original = read(path);
  const reversed = original.replace('전달이 진행될 수 있습니다', '전달이 진행되지 않습니다');
  expect(reversed).not.toBe(original);
  expect(() =>
    enforceEmailLifecycleDocsContract((requested) => (requested === path ? reversed : read(requested))),
  ).toThrow(/EMAIL_STARTUP/u);
});

it.each([
  ['packages/email/README.md', 'fail with `EmailLifecycleError`', 'do not fail with `EmailLifecycleError`'],
  ['packages/email/README.ko.md', '`EmailLifecycleError`로 실패합니다', '`EmailLifecycleError`로 실패하지 않습니다'],
])('rejects negating terminal rejection in %s', (path, before, after) => {
  const original = read(path);
  const reversed = original.replace(before, after);
  expect(reversed).not.toBe(original);
  expect(() =>
    enforceEmailLifecycleDocsContract((requested) => (requested === path ? reversed : read(requested))),
  ).toThrow(/EMAIL_TERMINAL/u);
  expect(() =>
    enforceEmailLifecycleDocsContract((requested) =>
      requested === path ? `${original}\n\n${reversed}` : read(requested),
    ),
  ).toThrow(/EMAIL_TERMINAL/u);
});

it.each([
  ['packages/email/README.md', 'intentionally module-first', 'intentionally not module-first'],
  ['packages/email/README.ko.md', 'module-first입니다', 'module-first가 아닙니다'],
  ['packages/email/README.md', 'Register email delivery through', 'Do not register email delivery through'],
  ['packages/email/README.ko.md', '를 통해 수행해야 합니다', '를 통해 수행하면 안 됩니다'],
])('rejects negating registration in %s by changing %s', (path, before, after) => {
  const original = read(path);
  const reversed = original.replace(before, after);
  expect(reversed).not.toBe(original);
  expect(() =>
    enforceEmailLifecycleDocsContract((requested) => (requested === path ? reversed : read(requested))),
  ).toThrow(/EMAIL_REGISTRATION/u);
  const instruction = reversed.split('\n').find((line) => line.includes(after));
  expect(instruction).toBeDefined();
  expect(() =>
    enforceEmailLifecycleDocsContract((requested) =>
      requested === path ? `${original}\n\n${instruction}` : read(requested),
    ),
  ).toThrow(/EMAIL_REGISTRATION/u);
});

const readmeMutations = [
  ['module registration', /EmailModule\.forRoot/gu, 'WrongModule.forRoot', 'EMAIL_REGISTRATION'],
  ['obsolete helper', /(?=^# )/mu, 'createEmailProviders\n', 'EMAIL_OBSOLETE'],
] as const;

describe('Email lifecycle documentation contract', () => {
  it.each(['.md', '.ko.md'])('accepts formatting and equivalent registration prose in %s', (suffix) => {
    const path = `packages/email/README${suffix}`;
    const original = read(path);
    const mutated = original
      .replace('Register email delivery through', 'Configure email delivery using')
      .replace('이메일 등록은', '이메일 delivery 등록은')
      .replaceAll('module-first', '**module-first**')
      .replaceAll('caller-facing', 'caller-facing\n');
    expect(mutated).not.toBe(original);

    expect(() =>
      enforceEmailLifecycleDocsContract((requested) => (requested === path ? mutated : read(requested))),
    ).not.toThrow();
  });

  it.each(
    ['.md', '.ko.md'].flatMap((suffix) =>
      ['docs/reference/package-surface', 'docs/CONTEXT'].flatMap((base) =>
        [
          'stopping',
          'stopped',
          'failed',
          'created',
          'starting',
          'opt-in',
          'EmailLifecycleError',
          'verifyOnModuleInit',
          suffix === '.ko.md' ? '항상' : 'unconditional',
          suffix === '.ko.md' ? '이 옵션이 없으면' : 'without that option',
        ].map((term) => [`${base}${suffix}`, term] as const),
      ),
    ),
  )('rejects %s independently missing %s within the Email summary', (relativePath, term) => {
    const original = read(relativePath);
    const mutated = original.replace(
      /(^- \*\*`@fluojs\/email`\*\*:[^\n]+|^Email discoverability[^\n]+)/gmu,
      (paragraph) => paragraph.replace(new RegExp(term, 'giu'), 'omitted'),
    );
    expect(mutated).not.toBe(original);

    expect(() => enforceEmailLifecycleDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /EMAIL_(?:STARTUP|TERMINAL)/u,
    );
  });

  it.each([
    [
      'packages/email/README.md',
      'delivery waits until bootstrap verification has completed successfully',
      'delivery proceeds before bootstrap verification completes',
    ],
    [
      'packages/email/README.ko.md',
      'bootstrap 검증이 성공적으로 끝날 때까지 delivery가 transport handoff로 진행되지 않습니다',
      'bootstrap 검증이 끝나기 전에 delivery가 transport handoff로 진행됩니다',
    ],
  ])('rejects reversed opt-in bootstrap gating in %s', (relativePath, before, after) => {
    const original = read(relativePath);
    const mutated = original.replace(before, after);
    expect(mutated).not.toBe(original);

    expect(() => enforceEmailLifecycleDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /EMAIL_STARTUP/u,
    );
  });

  it.each(
    ['.md', '.ko.md'].flatMap((suffix) =>
      readmeMutations.map((mutation) => [`packages/email/README${suffix}`, ...mutation] as const),
    ),
  )('rejects %s %s independently', (relativePath, _name, pattern, replacement, diagnostic) => {
    const original = read(relativePath);
    const mutated = original.replace(pattern, replacement);
    expect(mutated).not.toBe(original);

    expect(() => enforceEmailLifecycleDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      diagnostic,
    );
  });

  it.each([
    ['packages/email/README.md', /Once shutdown starts,[^\n]+EmailLifecycleError/u],
    ['packages/email/README.ko.md', /shutdown이 시작된 뒤에는[^\n]+EmailLifecycleError/u],
  ])('rejects %s terminal-error substitution even when its API inventory remains healthy', (relativePath, pattern) => {
    const original = read(relativePath);
    const mutated = original.replace(pattern, (clause) => clause.replace('EmailLifecycleError', 'Error'));
    expect(mutated).not.toBe(original);

    expect(() => enforceEmailLifecycleDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /EMAIL_TERMINAL/u,
    );
  });

  it.each(['.md', '.ko.md'])('rejects Slack obsolete names in %s independently of Email', (suffix) => {
    const relativePath = `packages/slack/README${suffix}`;
    const mutated = `${read(relativePath)}\nUse createSlackProviders and \`SLACK\`.\n`;

    expect(() => enforceEmailLifecycleDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /SLACK_OBSOLETE/u,
    );
  });

  it.each(['.md', '.ko.md'])(
    'rejects chat readiness isReady in %s while keeping the correct example as a decoy',
    (suffix) => {
      const relativePath = `docs/guides/chat-delivery${suffix}`;
      const original = read(relativePath);
      const mutated =
        original.replace('slackStatus.readiness.status', 'slackStatus.isReady') +
        '\n<!-- if (slackStatus.readiness.status !== "ready") {} -->\n';
      expect(mutated).not.toBe(original);

      expect(() => enforceEmailLifecycleDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
        /SLACK_STATUS_RECIPE/u,
      );
    },
  );

  it('distinguishes terminal rejection from opt-in startup verification across canonical EN/KO docs', () => {
    expect(() => enforceEmailLifecycleDocsContract()).not.toThrow();
  });

  it('rejects a package-surface summary that omits the opt-in startup boundary', () => {
    const readText = (relativePath: string): string => {
      if (relativePath === 'docs/reference/package-surface.md') {
        return '- **`@fluojs/email`**: `stopping`, `stopped`, and `failed` reject with `EmailLifecycleError`.';
      }

      return read(relativePath);
    };

    expect(() => enforceEmailLifecycleDocsContract(readText)).toThrowError(/docs\/reference\/package-surface\.md/);
  });
});

describe('Slack documentation semantics', () => {
  const mutations = [
    ['obsolete provider', (text: string) => `${text}\ncreateSlackProviders()\n`, 'SLACK_OBSOLETE'],
    ['legacy token', (text: string) => `${text}\nUse \`SLACK\`.\n`, 'SLACK_OBSOLETE'],
    [
      'wrong registration',
      (text: string) => text.replaceAll('SlackModule.forRoot', 'SlackModule.forFeature'),
      'SLACK_REGISTRATION',
    ],
    ['singleton', (text: string) => text.replaceAll('singleton', 'multi-client'), 'SLACK_COMPOSITION'],
    [
      'multi-client composition',
      (text: string) =>
        text
          .replaceAll('compose their own', 'automatically discover')
          .replaceAll('자체 module/provider를 조합', '자동 module/provider를 탐색'),
      'SLACK_COMPOSITION',
    ],
    [
      'ready-only delivery',
      (text: string) =>
        text
          .replace('delivery require the lifecycle to be `ready`', 'delivery require the lifecycle to be `starting`')
          .replace('lifecycle이 `ready`일 때만', 'lifecycle이 `starting`일 때만'),
      'SLACK_READY_ONLY',
    ],
    [
      'optional verifier',
      (text: string) =>
        text
          .replace(
            'enabled **and** the resolved transport exposes an optional `verify()` method',
            'enabled regardless of the transport',
          )
          .replace(
            '켜져 있고 해석된 transport가 optional `verify()` 메서드를 노출할 때에만',
            '켜져 있으면 transport 종류와 무관하게',
          ),
      'SLACK_VERIFICATION',
    ],
    [
      'shared initialization drain',
      (text: string) =>
        text
          .replace(
            'waits for the shared bootstrap initialization promise',
            'discards the shared bootstrap initialization promise',
          )
          .replace(
            '공유 bootstrap initialization promise가 settle되기를 기다린 뒤',
            '공유 bootstrap initialization promise를 버리고',
          ),
      'SLACK_SHUTDOWN_ORDER',
    ],
    [
      'owned cleanup serialization',
      (text: string) =>
        text
          .replace(
            'cleanup is serialized across bootstrap-failure cleanup',
            'cleanup is concurrent across bootstrap-failure cleanup',
          )
          .replace(
            'cleanup은 bootstrap 실패 cleanup과 application shutdown 사이에서 직렬화되므로',
            'cleanup은 bootstrap 실패 cleanup과 application shutdown 사이에서 동시에 실행되므로',
          ),
      'SLACK_CLEANUP',
    ],
  ] as const;

  it.each(
    ['.md', '.ko.md'].flatMap((suffix) =>
      mutations.map((mutation) => [`packages/slack/README${suffix}`, ...mutation] as const),
    ),
  )('rejects %s %s independently', (relativePath, _name, mutate, diagnostic) => {
    const original = read(relativePath);
    const mutated = mutate(original);
    expect(mutated).not.toBe(original);

    expect(() => enforceSlackDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      diagnostic,
    );
  });

  it.each(['.md', '.ko.md'])('accepts formatted Slack prose and renamed status bindings in %s', (suffix) => {
    const readText = (path: string): string => {
      const text = read(path);
      if (path === `packages/slack/README${suffix}`) {
        return text.replaceAll('`verify()`', '**verify()**').replaceAll('singleton', '**singleton**');
      }
      if (path === `docs/guides/chat-delivery${suffix}`) {
        return (
          text
            .replaceAll('slackStatus', 'deliverySnapshot')
            .replace('slackService.createPlatformStatusSnapshot()', 'slackService.\n createPlatformStatusSnapshot( )')
            .replace("!== 'ready'", '!== "ready"') +
          '\nThe public createSlackPlatformStatusSnapshot export remains available for status adapter inputs.\n'
        );
      }
      return text;
    };

    expect(() => enforceSlackDocsContract(readText)).not.toThrow();
  });

  it.each(
    ['.md', '.ko.md'].flatMap((suffix) => [
      [
        `docs/guides/chat-delivery${suffix}`,
        'slackService.createPlatformStatusSnapshot()',
        'createSlackPlatformStatusSnapshot(slackService)',
      ],
      [
        `docs/guides/chat-delivery${suffix}`,
        "slackStatus.readiness.status !== 'ready'",
        "slackStatus.readiness.status === 'ready'",
      ],
    ]),
  )('rejects %s snapshot API or readiness polarity drift', (relativePath, before, after) => {
    const original = read(relativePath);
    const mutated = original.replace(before, after);
    expect(mutated).not.toBe(original);

    expect(() => enforceSlackDocsContract((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      'SLACK_STATUS_RECIPE',
    );
  });
});
