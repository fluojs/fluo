import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

function evaluate(
  command: 'dev' | 'build' | 'start',
  options: {
    studio?: boolean;
    dryRun?: boolean;
    outcome?: 'success' | 'exit' | 'throw';
    mutation?: 'static' | 'dynamic';
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'fluo-studio-evaluation-'));
  const sourceRoot = dirname(fileURLToPath(import.meta.url));
  try {
    mkdirSync(join(root, 'commands'));
    mkdirSync(join(root, 'studio'));
    writeFileSync(join(root, 'package.json'), '{"type":"module","name":"evaluation-consumer"}\n');
    for (const path of [
      'commands/scripts',
      'commands/package-manager',
      'commands/project-tools',
      'deno-support',
      'studio/runtime-config',
    ]) {
      let source = readFileSync(join(sourceRoot, '..', `${path}.ts`), 'utf8');
      if (path === 'commands/scripts') {
        if (options.mutation === 'static') source = `import '../studio/sidecar.js';\n${source}`;
        if (options.mutation === 'dynamic') {
          source = source.replace(
            'const parsed = parseScriptArgs(argv);',
            'await loadDefaultStudioSidecarFactory();\nconst parsed = parseScriptArgs(argv);',
          );
        }
      }
      writeFileSync(
        join(root, `${path}.js`),
        ts.transpileModule(source, {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
      );
    }
    writeFileSync(
      join(root, 'studio/sidecar.js'),
      `
import { appendFileSync } from 'node:fs';
const event = (value) => appendFileSync('events.jsonl', JSON.stringify(value) + '\\n');
event('evaluated');
${options.studio && !options.dryRun ? '' : "throw new Error('Forbidden Studio module evaluation');"}
export async function startStudioSidecar() {
  event('started');
  return { env: {}, token: 'controlled', url: 'http://127.0.0.1:51234', async close() { event('closed'); } };
}
`,
    );
    writeFileSync(
      join(root, 'run.mjs'),
      `
import { appendFileSync } from 'node:fs';
import { runScriptCommand } from './commands/scripts.js';
const event = (value) => appendFileSync('events.jsonl', JSON.stringify(value) + '\\n');
try {
  const code = await runScriptCommand(${JSON.stringify(command)},
    ${JSON.stringify([...(options.studio ? ['--studio'] : []), ...(options.dryRun ? ['--dry-run'] : [])])}, {
      cwd: process.cwd(), env: {}, stdout: { write() {} }, stderr: { write() {} },
      async spawnCommand() {
        event('runner');
        ${options.outcome === 'throw' ? "throw new Error('runner failure');" : `return ${options.outcome === 'exit' ? 7 : 0};`}
      },
    });
  process.stdout.write(JSON.stringify({ code }));
} catch (error) {
  process.stderr.write(error.message);
  process.exitCode = 1;
}
`,
    );
    const child = spawnSync(process.execPath, [join(root, 'run.mjs')], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10_000,
    });
    const events = (() => {
      try {
        return readFileSync(join(root, 'events.jsonl'), 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
        throw error;
      }
    })();
    return { child, events };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('script command lazy boundaries', () => {
  it.each([
    { command: 'dev' },
    { command: 'build' },
    { command: 'start' },
    { command: 'dev', studio: true, dryRun: true },
  ] as const)('does not evaluate Studio for $command (Studio dry-run: $dryRun)', ({ command, ...options }) => {
    const result = evaluate(command, options);

    expect(result.child.error).toBeUndefined();
    expect(result.child.status, result.child.stderr).toBe(0);
    expect(JSON.parse(result.child.stdout)).toEqual({ code: 0 });
    expect(result.events).toEqual('dryRun' in options ? [] : command === 'build' ? ['runner', 'runner'] : ['runner']);
  });

  it.each(['success', 'exit', 'throw'] as const)(
    'loads the default Studio factory and closes after runner %s',
    (outcome) => {
      const result = evaluate('dev', { studio: true, outcome });

      expect(result.child.error).toBeUndefined();
      expect(result.events).toEqual(['evaluated', 'started', 'runner', 'closed']);
      expect(result.child.status).toBe(outcome === 'throw' ? 1 : 0);
      if (outcome === 'throw') expect(result.child.stderr).toContain('runner failure');
      else expect(JSON.parse(result.child.stdout)).toEqual({ code: outcome === 'exit' ? 7 : 0 });
    },
  );

  it.each(['static', 'dynamic'] as const)('detects %s loading in every forbidden module graph', (mutation) => {
    for (const command of ['dev', 'build', 'start'] as const) {
      for (const options of [{}, ...(command === 'dev' ? [{ studio: true, dryRun: true }] : [])]) {
        const result = evaluate(command, { ...options, mutation });

        expect(result.child.error).toBeUndefined();
        expect(result.child.status).toBe(1);
        expect(result.child.stderr).toContain('Forbidden Studio module evaluation');
        expect(result.events).toEqual(['evaluated']);
      }
    }
  });

  it('keeps optional Studio sidecar loading behind the dev --studio path', () => {
    const sourceRoot = dirname(fileURLToPath(import.meta.url));
    const scriptsSource = readFileSync(join(sourceRoot, 'scripts.ts'), 'utf8');

    expect(scriptsSource).not.toContain('import { startStudioSidecar');
    expect(scriptsSource).toContain('import type { startStudioSidecar');
    expect(scriptsSource).toContain("await import('../studio/sidecar.js')");
  });
});
