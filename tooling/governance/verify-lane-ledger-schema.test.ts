import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { LaneLedgerFixture } from './verify-lane-ledger.test-support';
import { fixtureDir, runMutatedReadyLedger, runValidatorPath } from './verify-lane-ledger.test-support';

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(`${fixtureDir}/${name}`, 'utf8'));
}

function structuralDiff(left: unknown, right: unknown, path = ''): string[] {
  if (Object.is(left, right)) {
    return [];
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    const indexes = new Set([...left.keys(), ...right.keys()]);
    return [...indexes].flatMap((index) => structuralDiff(left[index], right[index], `${path}[${String(index)}]`));
  }
  if (typeof left === 'object' && left !== null && typeof right === 'object' && right !== null) {
    const leftRecord = Object.fromEntries(Object.entries(left));
    const rightRecord = Object.fromEntries(Object.entries(right));
    const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)]);
    return [...keys].flatMap((key) => structuralDiff(leftRecord[key], rightRecord[key], path ? `${path}.${key}` : key));
  }
  return [path];
}

function setReadyIssues(ledger: LaneLedgerFixture, issues: number[]): void {
  ledger.confirmed_issues = issues;
  ledger.lanes[0].queue = issues;
}

describe('lane ledger invalid fixture isolation', () => {
  const validReady = readFixture('valid-ready.json');

  it.each([
    ['invalid-merge-method.json', ['pr_merge_method']],
    ['invalid-missing-merge-method.json', ['pr_merge_method']],
    ['invalid-pr-merge-false.json', ['authority_scope.pr_merge']],
  ])('keeps %s limited to its named violation', (fixture, expectedDiff) => {
    expect(structuralDiff(validReady, readFixture(fixture))).toEqual(expectedDiff);
  });
});

describe('planning ledger schema', () => {
  it.each([
    'lane_id',
    'run_id',
    'base_branch',
    'created_by',
    'status',
    'source',
    'confirmed_issues',
    'lanes',
    'preflight_overlap',
    'dependency_graph',
    'dependency_reasons',
    'merge_policy',
    'retry_policy',
    'pr_merge_method',
    'authority_scope',
    'release_handoffs',
  ])('rejects a missing root key %s', (key) => {
    expect(runMutatedReadyLedger((ledger) => Reflect.deleteProperty(ledger, key))).toContain(key);
  });

  it.each(['authority_scope', 'retry_policy', 'dependency_graph', 'source'])('rejects an array for %s', (key) => {
    expect(runMutatedReadyLedger((ledger) => (ledger[key] = []))).toContain(key);
  });

  it.each([
    ['preflight_overlap', 2],
    ['release_handoffs', {}],
    ['merge_policy', 'automatic'],
    ['confirmed_issues', []],
    ['confirmed_issues', [1, 1]],
    ['confirmed_issues', [Number.MAX_SAFE_INTEGER + 1]],
    ['lanes', []],
    ['lanes', [{ name: '', queue: [1] }]],
    ['lanes', [{ name: 'a', queue: [] }]],
    ['lanes', [{ name: 'a', queue: [1, 1] }]],
    ['lanes', [{ name: 'a', queue: [2] }]],
    [
      'lanes',
      [
        { name: 'a', queue: [1] },
        { name: 'b', queue: [1] },
      ],
    ],
  ] as const)('rejects invalid %s: %j', (key, value) => {
    expect(runMutatedReadyLedger((ledger) => Object.assign(ledger, { [key]: value }))).toContain(key);
  });

  it('accepts a strict ready ledger from an arbitrary filesystem path', () => {
    expect(runMutatedReadyLedger(() => undefined, runValidatorPath)).toContain(
      'Lane ledger check passed for 1 file(s).',
    );
  });

  it.each(['search-2026-08-18', '20260805T193026+0900-persistence-comprehensive'])(
    'accepts a canonical search source for %s',
    (id) => {
      const output = runMutatedReadyLedger((ledger) => {
        ledger.source.search_run_id = id;
        ledger.source.artifact_id = `search:${id}`;
        ledger.source.search_ledger = `.omo/search-issue/artifacts/${id}.json`;
      }, runValidatorPath);

      expect(output).toContain('Lane ledger check passed for 1 file(s).');
    },
  );

  it.each(['type', 'search_run_id', 'search_ledger', 'artifact_id', 'sha256'])('rejects missing source.%s', (key) => {
    expect(runMutatedReadyLedger((ledger) => Reflect.deleteProperty(ledger.source, key))).toContain(`source.${key}`);
  });

  it.each([
    ['artifact', null],
    ['type', 'existing-issues'],
    ['artifact_id', 'search:other'],
    ['sha256', 'A'.repeat(64)],
    ['search_ledger', '.omo/search-issue/artifacts/other.json'],
    ['search_ledger', '.omo/search-issue/artifacts/legacy/search-runtime.json'],
    ['search_ledger', '.opencode/search-issue/search-runtime.json'],
    ['search_ledger', '.sisyphus/search-issue/search-runtime.json'],
  ] as const)('rejects source.%s substitution %s', (key, value) => {
    expect(runMutatedReadyLedger((ledger) => (ledger.source[key] = value))).toContain('source');
  });

  it.each(['+leading', 'nested/source', 'nested\\source', 'source value', 'source%2Fvalue', '검색', 'id.lock', 'id.'])(
    'rejects unsafe search source ID %s',
    (id) => {
      const error = runMutatedReadyLedger((ledger) => {
        ledger.source.search_run_id = id;
        ledger.source.artifact_id = `search:${id}`;
        ledger.source.search_ledger = `.omo/search-issue/artifacts/${id}.json`;
      });

      expect(error).toContain('source');
    },
  );
});

describe('planning ledger dependencies', () => {
  it.each([
    ['empty', [1], {}],
    ['full', [1], { '1': [] }],
    ['sparse', [1, 2, 3], { '2': [1] }],
    ['external prerequisite', [1], { '1': [999] }],
  ])('accepts %s dependency graph', (_name, issues, dependencyGraph) => {
    expect(
      runMutatedReadyLedger((ledger) => {
        setReadyIssues(ledger, issues);
        ledger.dependency_graph = dependencyGraph;
        ledger.dependency_reasons = Object.entries(dependencyGraph).flatMap(([issue, dependencies]) =>
          dependencies.map((depends_on: number) => ({ issue: Number(issue), depends_on, reason: 'requires API' })),
        );
      }, runValidatorPath),
    ).toContain('Lane ledger check passed for 1 file(s).');
  });

  it.each([
    ['non-object root', [1], []],
    ['non-numeric key', [1], { legacy: [] }],
    ['key outside confirmed issues', [1], { '2': [] }],
    ['scalar dependency list', [1], { '1': 99 }],
    ['string dependency', [1], { '1': ['99'] }],
    ['zero dependency', [1], { '1': [0] }],
    ['negative dependency', [1], { '1': [-1] }],
    ['fractional dependency', [1], { '1': [1.5] }],
    ['unsafe dependency', [1], { '1': [Number.MAX_SAFE_INTEGER + 1] }],
    ['duplicate dependency', [1], { '1': [99, 99] }],
    ['noncanonical key', [1], { '01': [] }],
  ])('rejects %s in dependency graph', (_name, issues, dependencyGraph) => {
    expect(
      runMutatedReadyLedger((ledger) => {
        setReadyIssues(ledger, issues);
        Object.assign(ledger, { dependency_graph: dependencyGraph });
      }),
    ).toMatch(/dependency_(graph|reasons)/u);
  });

  it.each([
    [[1], 'self dependencies'],
    [[1, 2], 'cycles'],
    [[1, 2, 3], 'cycles'],
  ] as const)('rejects cycles with complete reasons for %j', (issues, expected) => {
    const error = runMutatedReadyLedger((ledger) => {
      setReadyIssues(ledger, [...issues]);
      ledger.dependency_reasons = issues.map((issue, index) => {
        const prerequisite = issues[(index + 1) % issues.length];
        ledger.dependency_graph[String(issue)] = [prerequisite];
        return { issue, depends_on: prerequisite, reason: 'requires API' };
      });
    });

    expect(error).toContain(expected);
  });

  const reason = { issue: 2, depends_on: 1, reason: 'requires API' };
  it.each([
    { reasons: [] },
    { reasons: [reason, reason] },
    { reasons: [{ ...reason, reason: ' ' }] },
    { reasons: [{ ...reason, depends_on: 3 }] },
  ])('rejects missing, duplicate or substituted reasons: $reasons', ({ reasons }) => {
    const error = runMutatedReadyLedger((ledger) => {
      setReadyIssues(ledger, [1, 2]);
      ledger.dependency_graph = { '2': [1] };
      ledger.dependency_reasons = reasons;
    });

    expect(error).toContain('dependency_reasons');
  });

  it('rejects duplicate prerequisites even with one reason per unique edge', () => {
    const error = runMutatedReadyLedger((ledger) => {
      setReadyIssues(ledger, [1, 2]);
      ledger.dependency_graph = { '2': [1, 1] };
      ledger.dependency_reasons = [reason];
    });

    expect(error).toContain('dependencies must be unique');
  });
});
