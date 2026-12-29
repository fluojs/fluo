import { readGovernanceText } from './package-documentation.mjs';
const lifecycleContractRequirements = [
  [
    'packages/runtime/README.md',
    ['PlatformLifecycleConflictError', 'PLATFORM_LIFECYCLE_CONFLICT', 'strictly exclusive'],
  ],
  [
    'packages/runtime/README.ko.md',
    ['PlatformLifecycleConflictError', 'PLATFORM_LIFECYCLE_CONFLICT', '엄격한 exclusive'],
  ],
  ['docs/architecture/platform-consistency-design.md', ['PlatformLifecycleConflictError', 'MUST NOT queue']],
  ['docs/architecture/platform-consistency-design.ko.md', ['PlatformLifecycleConflictError', 'queue하면 안 된다']],
  ['docs/contracts/third-party-extension-contract.md', ['PlatformLifecycleConflictError', 'MUST NOT queue']],
  ['docs/contracts/third-party-extension-contract.ko.md', ['PlatformLifecycleConflictError', 'queue하면 안 됩니다']],
  [
    'docs/contracts/platform-conformance-authoring-checklist.md',
    [
      'PlatformLifecycleConflictError',
      'all four `start()` / `stop()` overlap pairs',
      'PlatformShellLifecycleConformanceHarness.create',
    ],
  ],
  [
    'docs/contracts/platform-conformance-authoring-checklist.ko.md',
    [
      'PlatformLifecycleConflictError',
      '네 가지 `start()` / `stop()` overlap pair',
      'PlatformShellLifecycleConformanceHarness.create',
    ],
  ],
  [
    'docs/CONTEXT.md',
    [
      'PlatformShell lifecycle exclusivity',
      'PlatformLifecycleConflictError',
      'PlatformShellLifecycleConformanceHarness.create',
    ],
  ],
  [
    'docs/CONTEXT.ko.md',
    [
      'PlatformShell lifecycle exclusivity',
      'PlatformLifecycleConflictError',
      'PlatformShellLifecycleConformanceHarness.create',
    ],
  ],
  ['packages/testing/package.json', ['./platform-shell-lifecycle-conformance']],
  ['packages/runtime/src/platform-shell.lifecycle.test.ts', ['PlatformShellLifecycleConformanceHarness.create']],
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Platform shell lifecycle contract check failed: ${message}`);
  }
}

export function enforcePlatformShellLifecycleContract(readText = readGovernanceText) {
  for (const [relativePath, requiredMarkers] of lifecycleContractRequirements) {
    const content = readText(relativePath);
    const missingMarkers = requiredMarkers.filter((marker) => !content.includes(marker));
    assert(
      missingMarkers.length === 0,
      `${relativePath} must keep strict PlatformShell lifecycle exclusivity synchronized; missing: ${missingMarkers.join(', ')}.`,
    );
  }
}

// Adapter observation deadlines are separate from PlatformShell overlap exclusivity above.
export function enforceFastifyBoundedCloseDocs(readText = readGovernanceText) {
  for (const suffix of ['.md', '.ko.md']) {
    const path = `docs/getting-started/bootstrap-paths${suffix}`;
    const prose = readText(path).replace(/<!--[\s\S]*?-->/gu, '');
    const section = prose.match(/^## Shutdown Sequence\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/mu)?.[1] ?? '';
    const step =
      section
        .match(/^\d+\.\s+([^\n]*(?:\n(?!\d+\.|#|\s*$)[^\n]+)*)/gmu)
        ?.find((entry) => /\bFastify\b/u.test(entry))
        ?.replace(/`|\*\*|__/gu, '')
        .replace(/\s+/gu, ' ') ?? '';
    const ko = suffix === '.ko.md';
    const bounded = ko
      ? /Fastify.*shutdownTimeoutMs.*(?:최대|까지).*?(?:대기|기다)/u
      : /Fastify.*(?:waits?|awaits?).*(?:up to|within|at most).*shutdownTimeoutMs/iu;
    const caller = ko
      ? /(?:timeout|시간 제한).*?(?:caller-facing|호출자).*?close\(\).*?(?:reject|거부)/u
      : /(?:timeout|times out|deadline).*rejects?.*caller-facing.*close\(\)/iu;
    const retained = ko
      ? /(?:기반|underlying).*Fastify.*close.*cleanup.*(?:settle|완료).*?(?:계속|유지)|(?:기반|underlying).*Fastify.*close.*cleanup.*(?:계속|유지).*?(?:settle|완료)/u
      : /(?:underlying|in-flight).*Fastify.*close.*cleanup.*continu.*(?:settle|settlement)/iu;
    assert(bounded.test(step), `${path}: Fastify waits only up to shutdownTimeoutMs.`);
    assert(caller.test(step), `${path}: timeout rejects the caller-facing close() promise.`);
    assert(retained.test(step), `${path}: underlying close and cleanup continue until settlement.`);
    assert(
      !/cleanup.*(?:does not continue|never continues|계속되지|유지하지)/iu.test(step),
      `${path}: underlying close and cleanup continue until settlement.`,
    );
    const forced =
      /(?:강제.*(?:teardown|종료|정리)|(?:close|cleanup).*취소|forc\w*.*(?:teardown|tear\w*.*down|clos\w*|cleanup)|cancel\w*.*(?:close|cleanup))/iu;
    // Check each assertion separately so a retained-close sentence cannot mask forced teardown.
    const assertions = step.split(/(?<=[.!?;])\s+|,\s*(?:but|however)\s+/iu);
    assert(
      !assertions.some(
        (entry) => forced.test(entry) && !(ko ? /않|아니|없/u : /\b(?:not|never|without|no)\b/iu).test(entry),
      ),
      `${path}: timeout must not force teardown or cancel retained cleanup.`,
    );
  }
}

export function enforceBunBoundedDrainDocs(readText = readGovernanceText) {
  for (const suffix of ['.md', '.ko.md']) {
    const path = `packages/platform-bun/README${suffix}`;
    const markdown = readText(path)
      .replace(/<!--[\s\S]*?-->/gu, '')
      .replace(/^```[\s\S]*?^```\s*$/gmu, '');
    const ko = suffix === '.ko.md';
    for (const heading of ko ? ['개요', '어댑터 계약'] : ['Overview', 'Adapter Contract']) {
      const section =
        markdown.match(new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=^#{1,2} |(?![\\s\\S]))`, 'mu'))?.[1] ?? '';
      const prose = section.replace(/`|\*\*|__/gu, '').replace(/\s+/gu, ' ');
      assert(
        (ko
          ? /(?:timeout|제한 시간).*(?:caller-facing|호출자).*close\(\).*만.*(?:reject|거부)/u
          : /(?:timeout|deadline).*(?:only rejects?|rejects? only).*caller-facing.*close\(\)/iu
        ).test(prose),
        `${path} ${heading}: bounded timeout only rejects the caller-facing close() promise.`,
      );
      assert(
        (ko
          ? /수락된.*작업.*adapter state.*underlying drain.*(?:끝날|완료).*때까지.*유지/u
          : /accepted work.*adapter state.*(?:retained|kept|remain).*until.*underlying drain.*settl/iu
        ).test(prose),
        `${path} ${heading}: accepted work and adapter state remain retained until the underlying drain settles.`,
      );
      assert(
        /server\.stop\(stopActiveConnections\)/u.test(prose),
        `${path} ${heading}: shutdown starts server.stop(stopActiveConnections).`,
      );
      assert(
        !/(?:does not|never)\s+(?:start|initiate)\w*\s+server\.stop|server\.stop\(stopActiveConnections\)(?:을|를)?\s*시작하지/iu.test(
          prose,
        ),
        `${path} ${heading}: shutdown starts server.stop(stopActiveConnections).`,
      );
      assert(
        /503/u.test(prose) &&
          /(?:new|새|모든 새).*(?:ingress|유입)/iu.test(prose) &&
          /(?:websocket.?upgrade|websocket upgrade)/iu.test(prose),
        `${path} ${heading}: shutdown rejects new HTTP/upgrade ingress with 503.`,
      );
      assert(
        !/(?:accepted work and adapter state (?:are |remain )?(?:not|never) (?:retained|kept)|수락된 작업과 adapter state[^.]*유지되지)/iu.test(
          prose,
        ),
        `${path} ${heading}: accepted work and adapter state remain retained until the underlying drain settles.`,
      );
      if (heading === 'Adapter Contract' || heading === '어댑터 계약') {
        assert(
          (ko ? /그 뒤에야.*close\(\).*state.*정리/u : /(?:after which|only then).*close\(\).*clears?.*state/iu).test(
            prose,
          ),
          `${path} ${heading}: cleanup follows underlying drain settlement.`,
        );
      }
    }
    const statements = markdown
      .replace(/`|\*\*|__/gu, '')
      .replace(/\s+/gu, ' ')
      .split(/(?<=[.!?;])\s+|:\s+|,\s*(?:but|however)\s+/iu);
    const forced = /(?:강제.*(?:내리|teardown|종료)|teardown.*강제|forc\w*.*(?:tear\w*.*down|teardown|clos\w*))/iu;
    assert(
      !statements.some(
        (entry) => forced.test(entry) && !(ko ? /않|아니|없/u : /\b(?:not|never|without|no)\b/iu).test(entry),
      ),
      `${path}: must not promise forced server teardown after timeout.`,
    );
  }
}
