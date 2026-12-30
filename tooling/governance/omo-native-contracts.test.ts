import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const contractRoot = resolve(process.cwd(), '.agents/workflow-contracts');
const contractNames = ['search-artifact', 'ledger', 'blocker'] as const;
const modulePath = resolve(contractRoot, 'contracts.mjs');
const { schemaFailure } = await import(resolve(contractRoot, 'schema-validator.mjs'));

const artifactDigest = (
  value: Readonly<{
    version: number;
    artifact_id: string;
    search_run_id: string;
    repository: string;
    selected_issues: readonly number[];
  }>,
): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        version: value.version,
        artifact_id: value.artifact_id,
        search_run_id: value.search_run_id,
        repository: value.repository,
        selected_issues: value.selected_issues,
      }),
    )
    .digest('hex');

const artifactIdentity = {
  version: 2,
  artifact_id: 'search:search-2026-08-runtime',
  search_run_id: 'search-2026-08-runtime',
  repository: 'fluojs/fluo',
  selected_issues: [4101],
} as const;
const artifact = {
  ...artifactIdentity,
  sha256: artifactDigest(artifactIdentity),
};
const issueNumber = 4101;
const lane = {
  preflight_overlap: 1,
  run_id: 'lane-4101-runtime',
  lane_id: 'lane-4101-runtime',
  status: 'ready',
  created_by: 'create-ledger',
  base_branch: 'main',
  source: {
    type: 'search-issue',
    search_run_id: artifact.search_run_id,
    search_ledger: `.omo/search-issue/artifacts/${artifact.search_run_id}.json`,
    artifact_id: artifact.artifact_id,
    sha256: artifact.sha256,
  },
  merge_policy: 'supervisor-auto',
  pr_merge_method: 'squash',
  authority_scope: {
    issue_creation: false,
    pr_creation: true,
    pr_merge: true,
    cleanup_command_worktrees: true,
    root_main_sync_ff_only: true,
    publish_via_github_actions: false,
  },
  retry_policy: {
    retry_count_is_terminal: true,
    max_same_failure_repeats: 3,
    max_wall_clock_minutes: 180,
    stop_on_child_contract_error: true,
  },
  confirmed_issues: [issueNumber],
  release_handoffs: [],
  lanes: [{ name: 'runtime', queue: [issueNumber] }],
  dependency_graph: {},
  dependency_reasons: [],
};
const blocker = {
  reviewer: 'code',
  signature: 'missing-abort-path',
  evidence: 'tooling/runtime.ts:42',
  fix_back_eligible: true,
  status: 'unresolved',
};
type ContractsModule = {
  readonly assertContract: (name: string, value: unknown) => void;
  readonly assertLaneSourceBinding: (laneValue: unknown, artifactValue: unknown) => void;
};

let contracts: ContractsModule | undefined;
if (existsSync(modulePath)) {
  contracts = await import(modulePath);
}

const requireContracts = (): ContractsModule => {
  expect(contracts, 'contracts.mjs must expose the shared contract API').toBeDefined();
  if (contracts === undefined) {
    throw new TypeError('contracts.mjs is unavailable');
  }
  return contracts;
};

describe('OMO native workflow JSON schemas', () => {
  it('parses every canonical schema', () => {
    // Given / When
    const parsed = contractNames.map((name) => {
      const path = resolve(contractRoot, `${name}.schema.json`);
      expect(existsSync(path), `${name} schema must exist`).toBe(true);
      const parsedSchema: unknown = JSON.parse(readFileSync(path, 'utf8'));
      return parsedSchema;
    });

    // Then
    expect(parsed).toHaveLength(contractNames.length);
  });

  it.each([
    ['search-artifact', artifact],
    ['ledger', lane],
    ['blocker', blocker],
  ])('accepts the canonical %s fixture and rejects unknown keys', (name, fixture) => {
    // Given
    const api = requireContracts();

    // When / Then
    expect(() => api.assertContract(name, fixture)).not.toThrow();
    expect(() => api.assertContract(name, { ...fixture, legacy: true })).toThrow(/unknown key/u);
  });
});

describe('schemaFailure oneOf composition', () => {
  it.each([
    { name: 'one match', oneOf: [{ type: 'string' }, { type: 'null' }], value: 'ok', failure: null },
    {
      name: 'zero matches',
      oneOf: [{ type: 'string' }, { type: 'null' }],
      value: 1,
      failure: 'value must match exactly one variant',
    },
    {
      name: 'multiple matches',
      oneOf: [{ type: 'string' }, { minLength: 1 }],
      value: 'ok',
      failure: 'value must match exactly one variant',
    },
  ])('schemaFailure: $name -> preserves standalone variant verdict', ({ oneOf, value, failure }) => {
    expect(schemaFailure({ oneOf }, value, 'value')).toBe(failure);
  });

  const siblings = [
    { name: 'required', schema: { required: ['id'] }, valid: { id: 1 }, invalid: {}, path: 'value.id' },
    {
      name: 'additionalProperties false',
      schema: { additionalProperties: false },
      valid: {},
      invalid: { extra: 1 },
      path: 'value',
    },
    {
      name: 'additionalProperties schema',
      schema: { additionalProperties: { type: 'integer' } },
      valid: { id: 1 },
      invalid: { id: 'bad' },
      path: 'value.id',
    },
    {
      name: 'properties',
      schema: { properties: { id: { type: 'integer' } } },
      valid: { id: 1 },
      invalid: { id: 'bad' },
      path: 'value.id',
    },
    { name: 'type', schema: { type: 'string' }, valid: 'ok', invalid: 1, path: 'value' },
    { name: 'const', schema: { const: 'ok' }, valid: 'ok', invalid: 'bad', path: 'value' },
    { name: 'enum', schema: { enum: ['ok', 'yes'] }, valid: 'yes', invalid: 'bad', path: 'value' },
    { name: 'minLength', schema: { minLength: 2 }, valid: 'ok', invalid: '', path: 'value' },
    {
      name: 'format',
      schema: { format: 'date-time' },
      valid: '2026-11-16T00:00:00Z',
      invalid: '2026-02-30T00:00:00Z',
      path: 'value',
    },
    { name: 'pattern', schema: { pattern: '^ok$' }, valid: 'ok', invalid: 'bad', path: 'value' },
    { name: 'minimum', schema: { minimum: 1 }, valid: 1, invalid: 0, path: 'value' },
    { name: 'maximum', schema: { maximum: 2 }, valid: 2, invalid: 3, path: 'value' },
    { name: 'minItems', schema: { minItems: 1 }, valid: [1], invalid: [], path: 'value' },
    { name: 'uniqueItems', schema: { uniqueItems: true }, valid: [1, 2], invalid: [1, 1], path: 'value' },
    { name: 'items', schema: { items: { type: 'integer' } }, valid: [1], invalid: ['bad'], path: 'value[0]' },
    { name: 'minProperties', schema: { minProperties: 1 }, valid: { id: 1 }, invalid: {}, path: 'value' },
  ];
  for (const { name, schema, valid, invalid, path } of siblings) {
    it(`schemaFailure: oneOf plus ${name} -> applies sibling without mutation`, () => {
      const composed = { oneOf: [{}], ...schema };
      const before = structuredClone({ composed, valid, invalid });

      expect(schemaFailure(composed, valid, 'value')).toBeNull();
      expect(schemaFailure(composed, invalid, 'value')).toMatch(
        new RegExp(`^${path.replace(/[.[\]]/gu, '\\$&')} `, 'u'),
      );
      expect({ composed, valid, invalid }).toEqual(before);
    });
  }

  it.each([
    { oneOf: [{ const: 'other' }], const: 'ok' },
    { oneOf: [{ type: 'string' }, { const: 'ok' }], const: 'ok' },
  ])('schemaFailure: sibling passes but variant count fails -> rejects %#', (schema) => {
    expect(schemaFailure(schema, 'ok', 'value')).toBe('value must match exactly one variant');
  });

  it.each(['properties', 'items', 'additionalProperties'])(
    'schemaFailure: nested %s with root references -> applies sibling at child path',
    (keyword) => {
      const child = {
        oneOf: [{ $ref: '#/$defs/text' }, { type: 'null' }],
        enum: ['ok', null],
      };
      const schema = {
        $defs: { text: { type: 'string' } },
        ...(keyword === 'properties'
          ? { properties: { child } }
          : keyword === 'items'
            ? { items: child }
            : { additionalProperties: child }),
      };
      const valid = keyword === 'items' ? ['ok', null] : { child: 'ok' };
      const invalid = keyword === 'items' ? ['bad'] : { child: 'bad' };

      expect(schemaFailure(schema, valid, 'value')).toBeNull();
      expect(schemaFailure(schema, invalid, 'value')).toBe(
        `${keyword === 'items' ? 'value[0]' : 'value.child'} must be one of ok, `,
      );
    },
  );
});

describe('ledger retry policy schema', () => {
  it.each([
    {
      retry_count_is_terminal: true,
      max_same_failure_repeats: 1,
      max_wall_clock_minutes: Number.MAX_SAFE_INTEGER,
      stop_on_child_contract_error: true,
    },
    {
      retry_count_is_terminal: false,
      max_same_failure_repeats: 3,
      max_wall_clock_minutes: 180,
      stop_on_child_contract_error: true,
    },
    {
      retry_count_is_terminal: false,
      max_same_failure_repeats: null,
      max_wall_clock_minutes: null,
      stop_on_child_contract_error: true,
    },
  ])('assertContract: valid retry policy %# -> accepted', (retry_policy) => {
    expect(() => requireContracts().assertContract('ledger', { ...lane, retry_policy })).not.toThrow();
  });

  const malformed: Record<string, unknown>[] = [
    { ...lane.retry_policy, unknown: true },
    { ...lane.retry_policy, stop_on_child_contract_error: false },
    { ...lane.retry_policy, stop_on_child_contract_error: 'true' },
    { ...lane.retry_policy, retry_count_is_terminal: 'true' },
    { ...lane.retry_policy, max_same_failure_repeats: null },
    { ...lane.retry_policy, max_wall_clock_minutes: null },
    { ...lane.retry_policy, max_same_failure_repeats: null, max_wall_clock_minutes: null },
    { retry_count_is_terminal: true, stop_on_child_contract_error: true },
  ];
  for (const key of Object.keys(lane.retry_policy)) {
    const missing: Record<string, unknown> = { ...lane.retry_policy };
    delete missing[key];
    malformed.push(missing);
  }
  for (const key of ['max_same_failure_repeats', 'max_wall_clock_minutes']) {
    for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      malformed.push({ ...lane.retry_policy, [key]: value });
    }
  }
  it.each(malformed)('assertContract: malformed retry policy %# -> rejected', (retry_policy) => {
    expect(() => requireContracts().assertContract('ledger', { ...lane, retry_policy })).toThrow();
  });
});

describe('OMO native cross-contract invariants', () => {
  it.each([undefined, 'FluoJS/fluo', 'org/..', 'org/repo.git', 'org/repo/path', 'org/repo '])(
    'search-artifact: noncanonical repository %s -> rejected',
    (repository) => {
      const input = JSON.parse(JSON.stringify({ ...artifact, repository }));

      expect(() => requireContracts().assertContract('search-artifact', input)).toThrow(/repository/u);
    },
  );

  it('search-artifact: same issues in another repository -> invalidates the digest', () => {
    const changed = { ...artifact, repository: 'another/fluo' };

    expect(() => requireContracts().assertContract('search-artifact', changed)).toThrow(/sha256.*canonical/u);
  });

  it('rejects a search artifact whose canonical content does not match sha256', () => {
    // Given
    const api = requireContracts();
    const tamperedArtifact = { ...artifact, selected_issues: [9999] };

    // When / Then
    expect(() => api.assertContract('search-artifact', tamperedArtifact)).toThrow(/sha256.*canonical/u);
  });

  it('binds a lane source to both artifact_id and sha256', () => {
    // Given
    const api = requireContracts();

    // When / Then
    expect(() => api.assertLaneSourceBinding(lane, artifact)).not.toThrow();
    expect(() =>
      api.assertLaneSourceBinding({ ...lane, source: { ...lane.source, sha256: 'd'.repeat(64) } }, artifact),
    ).toThrow(/source binding/u);
  });

  it.each([
    { version: 2 },
    { status: 'running' },
    { issue_progress: { 4101: { head_sha: 'b'.repeat(40) } } },
    { lanes: [{ ...lane.lanes[0], worktree: '.worktrees/issue-4101' }] },
    { lanes: [{ ...lane.lanes[0], current_issue: issueNumber }] },
    { source: { ...lane.source, search_ledger: '.omo/search-issue/artifacts/legacy/search-2026-08-runtime.json' } },
  ])('ledger: execution state or noncanonical source %# -> reject, never import', (patch) => {
    const api = requireContracts();

    expect(() => api.assertContract('ledger', { ...lane, ...patch })).toThrow();
  });

  it('blocker: additional retry instructions -> rejected', () => {
    expect(() => requireContracts().assertContract('blocker', { ...blocker, retryable: true })).toThrow(/unknown key/u);
  });

  it('schemaFailure: date-time format -> rejects invalid dates and offsets', () => {
    const schema = { type: 'string', format: 'date-time' };
    for (const generatedAt of [
      'not-a-date',
      '2026-02-30T00:00:00Z',
      '2025-02-29T00:00:00Z',
      '2026-01-01T24:00:00Z',
      '2026-01-01T00:60:00Z',
      '2026-01-01T00:00:60Z',
      '2026-01-01T00:00:00+24:00',
      '2026-01-01T00:00:00+00:60',
    ]) {
      expect(schemaFailure(schema, generatedAt, 'generated_at')).toMatch(/date-time/u);
    }
    for (const generatedAt of [
      '2024-02-29T23:59:59Z',
      '2026-04-30T12:34:56.123456-07:30',
      '2026-01-01T00:00:00+23:59',
    ]) {
      expect(schemaFailure(schema, generatedAt, 'generated_at')).toBeNull();
    }
  });
});
