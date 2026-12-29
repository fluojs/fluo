import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { buildVerificationPlan, semanticPlanDigest } from './local-verification.mjs';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const taskWorkflow = readFileSync(new URL('../../.github/workflows/node-verification.yml', import.meta.url), 'utf8');
const releaseWorkflow = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
const extendedWorkflow = readFileSync(
  new URL('../../.github/workflows/extended-verification.yml', import.meta.url),
  'utf8',
);
const identity = {
  baseRef: 'origin/main',
  baseSha: 'b'.repeat(40),
  changedFilesDigest: 'c'.repeat(64),
  clean: true,
  diffDigest: 'd'.repeat(64),
  headSha: 'a'.repeat(40),
  mergeBase: 'e'.repeat(40),
  root: '/repo',
  treeSha: 'f'.repeat(40),
  worktreeStatusDigest: '0'.repeat(64),
};

it('image cache: plan only looks up the key, archives misses and leaves downloads to consumers', () => {
  const planJob = job(workflow, 'plan');
  const planSteps = planJob.split('\n      - ');

  const lookup = planSteps.find((step) => step.includes('id: image-cache'));
  const archiveStep = planSteps.find((step) => step.includes("['save', '--output'"));

  expect(lookup).toContain('uses: actions/cache@');
  expect(lookup).toContain('lookup-only: true');
  expect(planJob).not.toContain('docker load');
  expect(archiveStep).toBeDefined();
  expect(archiveStep).toContain("if: steps.image-cache.outputs.cache-hit != 'true'");
  for (const consumer of [job(workflow, 'host'), job(taskWorkflow, 'task')]) {
    expect(consumer).toContain('uses: actions/cache/restore@');
    expect(consumer).not.toContain('lookup-only: true');
    expect(consumer).toContain('docker load --input "$RUNNER_TEMP/fluo-verification-image/image.tar"');
  }
});

function job(source: string, id: string): string {
  const start = source.indexOf(`  ${id}:\n`);
  if (start === -1) throw new Error(`Missing job: ${id}`);
  return source.slice(start).split(/\n(?= {2}[a-z][a-z-]*:\n)/u)[0] ?? '';
}

for (const [mode, profile, changedFiles, floorNode] of [
  ['full', 'pr', ['package.json'], false],
  ['scoped', 'pr', ['packages/email/src/index.ts'], false],
  ['docs', 'pr', ['docs/reference/node-support.md'], false],
  ['full', 'extended', ['tooling/ci/local-verification.mjs'], false],
  ['full', 'pr', ['.agents/skills/execute-lane/scripts/guard.mjs'], true],
  ['full', 'pr', ['.agents/skills/execute-lane/scripts/guard.test.mjs'], true],
  ['full', 'extended', ['.agents/skills/execute-lane/scripts/guard.test.mjs'], false],
  ['full', 'pr', ['tooling/ci/local-verification.mjs'], true],
  ['full', 'pr', ['tooling/ci/local-verification.mjs', 'packages/cli/src/index.ts'], true],
] as const)
  it(`workflow matrix resolver: ${profile}/${mode} ${changedFiles.join(', ')} -> exact selected groups`, () => {
    // Given
    const plan = buildVerificationPlan({ changedFiles: [...changedFiles], identity, profile });
    expect(plan.mode).toBe(mode);
    const nodeSuites = plan.tasks
      .filter(({ runtime }) => runtime === 'compat24')
      .flatMap(({ commands }) => commands.filter(({ argv }) => argv.join(' ') === 'test:node'));
    expect(nodeSuites).toHaveLength(floorNode ? 1 : 0);
    const script = job(workflow, 'plan').match(/node --input-type=module <<'EOF'\n([\s\S]+?)\n {10}EOF/u)?.[1];
    if (!script) throw new Error('Missing executable workflow matrix resolver');
    const root = mkdtempSync(join(tmpdir(), 'fluo-ci-plan-'));
    const output = join(root, 'output');
    mkdirSync(join(root, '.omo/ci-plan'), { recursive: true });
    writeFileSync(join(root, '.omo/ci-plan/plan.json'), JSON.stringify(plan));

    try {
      // When
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root,
        env: { ...process.env, PROFILE: profile, GITHUB_OUTPUT: output },
        encoding: 'utf8',
      });

      // Then
      expect(result.status, result.stderr).toBe(0);
      const fields = Object.fromEntries(
        readFileSync(output, 'utf8')
          .trim()
          .split('\n')
          .map((line) => {
            const separator = line.indexOf('=');
            return [line.slice(0, separator), line.slice(separator + 1)];
          }),
      );
      expect(fields.source_sha).toBe(identity.headSha);
      const tasks: unknown = JSON.parse(fields.tasks ?? 'null');
      const postBuild = plan.tasks
        .map(({ id }) => id)
        .filter((id) => id !== 'build' && !id.startsWith('compatibility-'));
      expect(tasks).toEqual([
        ...postBuild.filter((id) => id === 'react-product'),
        ...postBuild.filter((id) => id !== 'react-product'),
      ]);
      expect(tasks).toHaveLength(
        plan.tasks.length - (mode === 'full' && profile === 'pr' ? 11 : mode !== 'docs' ? 3 : 0),
      );
      expect(fields.has_build).toBe(String(plan.tasks.some(({ id }) => id === 'build')));
      expect(fields.has_docs).toBeUndefined();
      expect(JSON.parse(fields.compatibility ?? 'null')).toEqual(
        plan.tasks.map(({ id }) => id).filter((id) => id.startsWith('compatibility-')),
      );
      const jobs = workflow.slice(workflow.indexOf('\njobs:\n'));
      expect([...jobs.matchAll(/^ {2}([a-zA-Z_][\w-]*):\n/gm)].map((match) => match[1])).toEqual([
        'plan',
        'host',
        'build',
        'verification',
        'compatibility',
        'verify',
      ]);
      expect(job(workflow, 'verification')).toContain(`task: \${{ fromJSON(needs.plan.outputs.tasks) }}`);
      expect(job(workflow, 'compatibility')).toContain(`task: \${{ fromJSON(needs.plan.outputs.compatibility) }}`);
      const reusableJobs = taskWorkflow.slice(taskWorkflow.indexOf('\njobs:\n'));
      expect([...reusableJobs.matchAll(/^ {2}([a-zA-Z_][\w-]*):\n/gm)].map((match) => match[1])).toEqual(['task']);
      if (mode === 'full') {
        expect(plan.tasks.length + 3).toBe(profile === 'pr' ? 28 : 20);
        expect(tasks).toContain('react-product');
        expect(JSON.parse(fields.compatibility)).toEqual(
          profile === 'extended'
            ? ['compatibility-floor', 'compatibility-next']
            : [
                'compatibility-floor-1',
                'compatibility-floor-2',
                'compatibility-floor-3',
                'compatibility-floor-4',
                'compatibility-floor-smoke',
                'compatibility-next-1',
                'compatibility-next-2',
                'compatibility-next-3',
                'compatibility-next-4',
                'compatibility-next-smoke',
              ],
        );
      }
      expect(job(workflow, 'verification')).toContain('always()');
      expect(job(workflow, 'verification')).toContain("needs.build.result == 'skipped'");
      expect(job(workflow, 'verify')).toContain(`if: \${{ always() }}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

it('workflow matrix resolver rejects a plan that removes or duplicates one compatibility shard', () => {
  // Given: the full PR resolver script embedded in ci.yml and a valid canonical plan.
  const script = job(workflow, 'plan').match(/node --input-type=module <<'EOF'\n([\s\S]+?)\n {10}EOF/u)?.[1];
  if (!script) throw new Error('Missing executable workflow matrix resolver');
  const canonical = buildVerificationPlan({ changedFiles: ['package.json'], identity });
  expect(canonical.tasks).toHaveLength(25);

  for (const defect of [
    (tasks: typeof canonical.tasks) => tasks.filter(({ id }) => id !== 'compatibility-floor-3'),
    (tasks: typeof canonical.tasks) => {
      return tasks.flatMap((task) => (task.id === 'compatibility-next-2' ? [task, task] : [task]));
    },
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'fluo-ci-plan-defect-'));
    try {
      const changed = { ...canonical, tasks: defect(canonical.tasks) };
      // Keep the semantic digest consistent so only the partition/inventory guard can reject it.
      const plan = { ...changed, semanticDigest: semanticPlanDigest(changed) };
      mkdirSync(join(root, '.omo/ci-plan'), { recursive: true });
      writeFileSync(join(root, '.omo/ci-plan/plan.json'), JSON.stringify(plan));
      const output = join(root, 'output');

      // When
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root,
        env: { ...process.env, PROFILE: 'pr', GITHUB_OUTPUT: output },
        encoding: 'utf8',
      });

      // Then: a missing or duplicated shard is never a passing partition.
      expect(result.status, result.stderr).not.toBe(0);
      expect(result.stderr).toMatch(/partition|inventory|disjoint|exhaustive|Unexpected/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

it('uses the same task runner and frozen plan on every remote execution', () => {
  // Given
  const task = job(taskWorkflow, 'task');

  // When / Then
  expect(task).toContain(`ref: \${{ inputs.source-sha }}`);
  expect(task).toContain('name: ci-plan');
  expect(task).toContain('node tooling/ci/verification-runner.mjs --plan .omo/ci-plan/plan.json --task "$TASK_ID"');
  expect(task).not.toContain('run: pnpm verify');
  expect(task).not.toContain('continue-on-error');
  expect(job(workflow, 'plan')).toContain('--base-ref "$BASE_SHA" --profile "$PROFILE"');
});

it('retains all primary shards and examples while explicitly excluding absent apps tests', () => {
  // Given
  const plan = buildVerificationPlan({ changedFiles: ['package.json'], identity });

  // When
  const commands = plan.tasks.flatMap(({ commands }) => commands);

  // Then
  for (let shard = 1; shard <= 4; shard += 1) {
    expect(commands.some(({ argv }) => argv.includes('packages') && argv.includes(`--shard=${shard}/4`))).toBe(true);
  }
  for (let shard = 1; shard <= 2; shard += 1) {
    expect(commands.some(({ argv }) => argv.includes('tooling') && argv.includes(`--shard=${shard}/2`))).toBe(true);
  }
  expect(commands.filter(({ argv }) => argv.includes('--project') && argv.includes('examples'))).toHaveLength(1);
  expect(commands.filter(({ argv }) => argv.includes('--project') && argv.includes('apps'))).toHaveLength(0);
  const captures = commands.filter(
    ({ executable, argv }) =>
      executable === 'node' && argv.includes('tooling/ci/react-product-acceptance.mjs') && argv[2] === 'tooling',
  );
  expect(captures).toHaveLength(1);
  expect(plan.tasks.find(({ id }) => id === 'react-product')?.commands).toContain(captures[0]);
  for (const base of ['compatibility-floor', 'compatibility-next']) {
    for (let shard = 1; shard <= 4; shard += 1) {
      const shardCommand = plan.tasks
        .find(({ id }) => id === `${base}-${shard}`)
        ?.commands.find(({ argv }) => argv.includes('vitest') && argv.includes('packages'));
      expect(shardCommand?.argv).toContain(`--shard=${shard}/4`);
      expect(shardCommand?.argv).toContain(`--outputFile=/evidence/${base}-${shard}-vitest.json`);
    }
  }
  expect(plan.notApplicableCapabilities.apps).toMatch(/^no-suite:/u);
  expect(commands.filter(({ argv }) => argv.join(' ') === 'verify:docs')).toHaveLength(1);
  expect(workflow).not.toContain('deterministic-preflight:');
  expect(workflow).not.toContain('verify-platform-consistency-governance:');
});

it('preserves all native runtime and packed-consumer verification capabilities', () => {
  // Given
  const plan = buildVerificationPlan({ changedFiles: ['package.json'], identity });

  // When
  const commands = plan.tasks.flatMap(({ commands }) => commands);
  const args = commands.map(({ argv }) => argv.join(' '));

  // Then
  for (const path of [
    'tooling/native-runtime/platform-bun-native-conformance.test.mjs',
    'tooling/native-runtime/drizzle-bun-conformance.test.mjs',
    'tooling/native-runtime/cloudflare-workers-response-cookie-conformance.test.mjs',
    'packages/testing/src/portability/web-runtime-adapter-portability.test.ts',
  ]) {
    expect(
      args.some((value) => value.includes(path)),
      path,
    ).toBe(true);
  }
  expect(
    args.filter((value) => value.includes('tooling/native-runtime/response-cookie-conformance.test.mjs')),
  ).toHaveLength(1);
  expect(args.some((value) => value.includes('duplicate-module-safety'))).toBe(true);
  expect(args.some((value) => value.includes('@fluojs/studio') && value.includes('test:browser'))).toBe(true);
});

it('requires producer provenance before any shared build consumer runs', () => {
  // Given
  const task = job(taskWorkflow, 'task');

  // When / Then
  expect(job(workflow, 'verification')).toContain('needs: [plan, build]');
  expect(job(workflow, 'compatibility')).toContain('needs: plan');
  expect(task).toContain('node tooling/ci/acquire-build-artifact.mjs --id "$ARTIFACT_ID" --digest "$ARTIFACT_DIGEST"');
  expect(task).toContain('--sha "$SOURCE_SHA" --name "ci-build-$SOURCE_SHA" --run-id "$GITHUB_RUN_ID"');
  expect(task.indexOf('acquire-build-artifact.mjs')).toBeLessThan(task.indexOf('verification-runner.mjs'));
  expect(task).toContain('include-hidden-files: true');
  expect(task).toContain('if-no-files-found: error');
});

it('retains failed task evidence without expecting a website artifact', () => {
  // Given
  const task = job(taskWorkflow, 'task');

  // When / Then
  expect(task).not.toContain('docs-site');
  expect(job(workflow, 'verify')).not.toContain('docs-site');
  expect(task).toMatch(
    /name: Upload task evidence including failures\n\s+if: \$\{\{ always\(\) && steps\.task-history\.outcome == 'success' \}\}/u,
  );
  expect(task).toContain(`name: ci-result-\${{ inputs.task-id }}`);
  expect(job(workflow, 'verify')).toContain('needs: [plan, host, build, verification, compatibility]');
  expect(job(workflow, 'verify')).toContain(`VERIFICATION_RESULTS: \${{ toJSON(needs) }}`);
  expect(job(workflow, 'verify')).toContain('--aggregate');
});

it('keeps retry-safe canonical artifacts without discarding historical task evidence', () => {
  // Given
  const taskSteps = job(taskWorkflow, 'task').split(/\n {6}- /u);
  const planSteps = job(workflow, 'plan').split(/\n {6}- /u);
  const host = job(workflow, 'host');
  const hostSteps = host.split(/\n {6}- /u);

  // When / Then
  for (const [steps, name] of [
    [taskSteps, 'ci-build-'],
    [taskSteps, 'ci-result-'],
    [planSteps, 'ci-plan'],
    [hostSteps, 'ci-result-host-checks'],
  ] as const) {
    const uploads = steps.filter(
      (step) =>
        /uses: actions\/upload-artifact@(?:v6|[\da-f]{40} # v6)$/mu.test(step) && step.includes(`name: ${name}`),
    );
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toContain('overwrite: true');
  }
  expect(taskWorkflow).toContain('name: ci-history-');
  expect(taskWorkflow).toContain('github.run_attempt');
  expect(host).toContain(`name: ci-history-host-checks-\${{ github.run_attempt }}`);
  expect(host).toContain("always() && steps.host-history.outcome == 'success'");
  expect(job(workflow, 'verify')).toContain('pattern: ci-result-*');
});

it('host checks: frozen plan available -> run alongside build and compatibility on the planned source', () => {
  const host = job(workflow, 'host');

  for (const id of ['host', 'build', 'compatibility']) {
    expect(job(workflow, id)).toMatch(/^ {4}needs: plan$/mu);
  }
  expect(host).toContain(`ref: \${{ needs.plan.outputs.source-sha }}`);
  expect(host).toContain(`key: \${{ needs.plan.outputs.image-cache-key }}`);
  expect(host).toContain('name: ci-plan');
  expect(host).toContain('verification-runner.mjs --plan .omo/ci-plan/plan.json --host-checks');
  expect(host).not.toContain('continue-on-error');
  expect(job(workflow, 'plan')).not.toContain('--host-checks');
});

it('gates publishing on the extended profile of the exact release source', () => {
  // Given
  const release = job(releaseWorkflow, 'release');
  const extended = job(releaseWorkflow, 'extended-verification');

  // When / Then
  const readiness = job(releaseWorkflow, 'readiness');
  expect(release).toContain('needs: [extended-verification, readiness]');
  expect(readiness).not.toMatch(/^ +needs:/mu);
  expect(readiness).toContain('contents: read');
  expect(readiness).not.toMatch(/: write|secrets\.|changesets\/action/u);
  expect(readiness).toContain('pnpm verify:release-readiness --skip-build');
  expect(release).toContain('actions: read');
  expect(release).toContain('changesets/action@');
  expect(release).toContain('needs.readiness.outputs.artifact-id');
  expect(release).toContain('needs.readiness.outputs.artifact-digest');
  expect(release).toContain('--sha "$GITHUB_SHA" --name "release-build-$GITHUB_SHA" --run-id "$GITHUB_RUN_ID"');
  expect(extended).toContain('uses: ./.github/workflows/ci.yml');
  expect(extended).toContain('profile: extended');
  expect(extended).toContain(`source-sha: \${{ github.sha }}`);
  expect(extendedWorkflow).toContain('profile: extended');
  expect(extendedWorkflow).not.toContain('pull_request:');
});

it('keeps the separate two-hour soak out of normal PR job expansion', () => {
  // Given: extended reliability work has its own scheduled/manual workflow.
  const soakWorkflow = readFileSync(
    new URL('../../.github/workflows/react-reliability-soak.yml', import.meta.url),
    'utf8',
  );
  // When / Then: no PR event or extra matrix expands the normal eighteen-job run.
  expect(soakWorkflow).not.toMatch(/^ {2}pull_request:/mu);
  expect(soakWorkflow).toMatch(/^ {2}workflow_dispatch:/mu);
  expect(soakWorkflow).toMatch(/^ {2}schedule:/mu);
  expect(soakWorkflow).toContain("FLUO_RELIABILITY_SOAK_MS: '7200000'");
  expect(
    buildVerificationPlan({
      changedFiles: ['integration-apps/react-vite-ssr/tests/long-session.spec.ts'],
      identity,
      forceFull: true,
    }).tasks,
  ).toHaveLength(25);
});

it('registers the new Node regression suites without recursively executing them from tooling tests', () => {
  // Given
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

  // When / Then
  expect(packageJson.scripts['test:node']).toContain('tooling/ci/*.test.mjs');
  expect(packageJson.scripts['test:node']).toContain('tooling/testing/redis-native-fixture.test.mjs');
  expect(packageJson.scripts['test:node']).toContain('.agents/skills/execute-lane/scripts/*.test.mjs');
  expect(packageJson.scripts['test:verify']).toContain('pnpm test:node');
});
