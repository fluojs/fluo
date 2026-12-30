import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { transformFileAsync } from '@babel/core';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

const { directory: packageRootPath, root: repoRootPath } = builtPackage(import.meta.url, '@fluojs/openapi');
const requiredArtifactPaths = [
  resolve(packageRootPath, 'dist/index.d.ts'),
  resolve(packageRootPath, 'dist/index.js'),
  resolve(packageRootPath, 'dist/openapi-module.js'),
  resolve(packageRootPath, 'dist/schema-builder.js'),
] as const;
const babelConfigPath = resolve(repoRootPath, 'tooling/babel/babel.config.cjs');
const publishedRuntimePairs = [
  {
    runtimePath: resolve(packageRootPath, 'dist/openapi-module.js'),
    sourcePath: resolve(packageRootPath, 'src/openapi-module.ts'),
  },
  {
    runtimePath: resolve(packageRootPath, 'dist/schema-builder.js'),
    sourcePath: resolve(packageRootPath, 'src/schema-builder.ts'),
  },
] as const;
const publishedResultMarker = 'FLUO_OPENAPI_PUBLISHED_CONTRACT_RESULT=' as const;

function runPublishedCommand(
  args: string[],
  options: { cwd: string; timeoutMs: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolveResult, reject) => {
    // Terminate the whole probe tree on a deadline.
    const child = spawn(process.execPath, args, {
      cwd: options.cwd,
      env: process.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let spawnError: NodeJS.ErrnoException | undefined;
    let timedOut = false;
    let shutdownDeadline: ReturnType<typeof setTimeout> | undefined;
    const deadline = setTimeout(() => {
      timedOut = true;
      shutdownDeadline = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        reject(
          new Error(
            `Published contract command timed out after ${options.timeoutMs}ms and did not close within 5000ms of SIGKILL.` +
              `\nstdout:\n${stdout}\nstderr:\n${stderr}`,
          ),
        );
      }, 5_000);
      if (child.pid !== undefined) {
        try {
          // SIGKILL also bounds shutdown when a child ignores SIGTERM.
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) {
            throw error;
          }
        }
      }
    }, options.timeoutMs);

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      spawnError = error;
    });
    child.on('close', (status, signal) => {
      clearTimeout(deadline);
      clearTimeout(shutdownDeadline);
      const reason = timedOut
        ? `timed out after ${options.timeoutMs}ms (SIGKILL)`
        : spawnError
          ? `spawn failed (${spawnError.code}): ${spawnError.message}`
          : signal
            ? `terminated by signal ${signal}`
            : status !== 0
              ? `exited with status ${status}`
              : undefined;

      if (reason !== undefined) {
        reject(new Error(`Published contract command ${reason}.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
        return;
      }

      resolveResult({ stdout, stderr });
    });
  });
}

function normalizeRuntimeAst(sourceText: string, filePath: string): string {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

  return ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true }).printFile(sourceFile);
}

const publishedContractProbe = `
  const { OpenApiModule } = await import('@fluojs/openapi');
  const { FluoFactory, defineModule } = await import('@fluojs/runtime');

  const createRequest = (path) => ({
    body: undefined,
    cookies: {},
    headers: {},
    method: 'GET',
    params: {},
    path,
    query: {},
    raw: {},
    url: path,
  });
  const createResponse = () => ({
    committed: false,
    headers: {},
    redirect(status, location) {
      this.setStatus(status);
      this.setHeader('location', location);
      this.committed = true;
    },
    send(body) {
      this.body = body;
      this.committed = true;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    setStatus(code) {
      this.statusCode = code;
      this.statusSet = true;
    },
  });

  class AppModule {}

  defineModule(AppModule, {
    imports: [
      OpenApiModule.forRoot({
        documentPath: '//contracts//openapi.json/',
        documentTransform: (document) => ({
          ...document,
          components: {
            schemas: {
              PublishedContract: {
                type: ['string', 'null'],
              },
            },
          },
        }),
        title: 'Published Contract API',
        ui: true,
        uiPath: '/contracts//docs/',
        version: '1.0.0',
      }),
    ],
  });

  const app = await FluoFactory.create(AppModule);

  try {
    const documentResponse = createResponse();
    const uiResponse = createResponse();

    await app.dispatch(createRequest('/contracts/openapi.json'), documentResponse);
    await app.dispatch(createRequest('/contracts/docs'), uiResponse);

    process.stdout.write(${JSON.stringify(publishedResultMarker)} + JSON.stringify({
      documentBody: documentResponse.body,
      documentStatus: documentResponse.statusCode,
      uiBody: uiResponse.body,
      uiStatus: uiResponse.statusCode,
    }) + '\\n');
  } finally {
    await app.close();
  }
`;

describe('published contract subprocess failures', () => {
  it.each([
    { reason: 'exited with status 17', script: 'process.exitCode = 17;' },
    { reason: 'terminated by signal SIGTERM', script: 'process.kill(process.pid, "SIGTERM");' },
  ])('reports $reason with both output streams before parsing a marker', async ({ reason, script }) => {
    const args = [
      '--eval',
      `
      process.stdout.write(${JSON.stringify(`${publishedResultMarker}{}\n`)});
      process.stderr.write('probe stderr\\n');
      ${script}
    `,
    ];

    const result = runPublishedCommand(args, { cwd: packageRootPath, timeoutMs: 10_000 });

    await expect(result).rejects.toThrow(reason);
    await expect(result).rejects.toThrow(`${publishedResultMarker}{}`);
    await expect(result).rejects.toThrow('probe stderr');
  });

  it('reports a spawn error without attempting marker parsing', async () => {
    const result = runPublishedCommand(['--eval', ''], {
      cwd: resolve(packageRootPath, 'missing-published-contract-cwd'),
      timeoutMs: 10_000,
    });

    await expect(result).rejects.toThrow('spawn failed (ENOENT)');
  });

  it('kills a timed out process group including a descendant that ignores SIGTERM', async () => {
    const args = [
      '--input-type=module',
      '--eval',
      `
      import { spawn } from 'node:child_process';
      process.on('SIGTERM', () => {});
      const descendant = spawn(process.execPath, ['--eval', \`
        process.on('SIGTERM', () => {});
        process.stdout.write('descendant ready\\\\n');
        setInterval(() => {}, 60_000);
      \`], { stdio: ['ignore', 'pipe', 'inherit'] });
      descendant.stdout.once('data', () => {
        process.stdout.write('process group=' + process.pid + '\\n');
        process.stderr.write('timeout stderr\\n');
      });
    `,
    ];

    const failure: unknown = await runPublishedCommand(args, { cwd: packageRootPath, timeoutMs: 5_000 }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(Error);
    if (!(failure instanceof Error)) {
      throw new TypeError('Expected the deadline to fail the command.');
    }
    expect(failure.message).toContain('timed out after 5000ms (SIGKILL)');
    expect(failure.message).toContain('timeout stderr');
    const group = /process group=(\d+)/.exec(failure.message)?.[1];
    expect(group).toBeDefined();
    expect(() => process.kill(Number(group), 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    // Observe the OS after close, without polling. Orphan zombies cannot do
    // work and may briefly remain until the host's init process reaps them.
    const processes = spawnSync('ps', ['-axo', 'pgid=,stat='], { encoding: 'utf8', timeout: 5_000 });
    expect(processes.error).toBeUndefined();
    expect(processes.status, processes.stderr).toBe(0);
    expect(
      processes.stdout.split('\n').filter((line) => {
        const [pgid, state] = line.trim().split(/\s+/);
        return pgid === group && !state?.startsWith('Z');
      }),
    ).toEqual([]);
  }, 20_000);
});

describe('@fluojs/openapi published contract', () => {
  it('keeps published runtime implementations aligned with source', async () => {
    // Given
    expect(requiredArtifactPaths.every((artifactPath) => existsSync(artifactPath))).toBe(true);

    // When
    const runtimeComparisons = await Promise.all(
      publishedRuntimePairs.map(async ({ runtimePath, sourcePath }) => {
        const transformedSource = await transformFileAsync(sourcePath, {
          babelrc: false,
          configFile: babelConfigPath,
        });

        if (typeof transformedSource?.code !== 'string') {
          throw new TypeError(`Babel did not emit ${sourcePath}.`);
        }

        return {
          emitted: normalizeRuntimeAst(transformedSource.code, sourcePath),
          published: normalizeRuntimeAst(readFileSync(runtimePath, 'utf8'), runtimePath),
        };
      }),
    );

    // Then
    for (const comparison of runtimeComparisons) {
      expect(comparison.published).toBe(comparison.emitted);
    }
  });

  it('exposes only the static offline builder in cold built JavaScript', () => {
    const runtimeEntry = readFileSync(resolve(packageRootPath, 'dist/index.js'), 'utf8');

    expect(runtimeEntry).toContain('schema-builder');
    expect(runtimeEntry).not.toContain('handler-registry');
    expect(runtimeEntry).not.toContain('buildOpenApiDocument');
  });

  it('compiles a strict package root consumer against real published declarations and rejects each legacy import', () => {
    const directory = realpathSync(mkdtempSync(resolve(tmpdir(), 'fluo-openapi-consumer-')));
    const supportedPath = resolve(directory, 'supported.mts');
    const legacySymbols = ['buildOpenApiDocument', 'BuildOpenApiDocumentOptions', 'OpenApiHandlerRegistry'] as const;
    const legacyPaths = legacySymbols.map((symbol) => resolve(directory, `${symbol}.mts`));
    try {
      const scope = resolve(directory, 'node_modules/@fluojs');
      mkdirSync(scope, { recursive: true });
      symlinkSync(packageRootPath, resolve(scope, 'openapi'), 'dir');
      symlinkSync(resolve(packageRootPath, 'node_modules/@fluojs/http'), resolve(scope, 'http'), 'dir');
      symlinkSync(resolve(repoRootPath, 'node_modules/@types'), resolve(directory, 'node_modules/@types'), 'dir');
      writeFileSync(
        supportedPath,
        `
        import {
          OpenApiDocumentBuilder,
          type OpenApiDocumentBuilderOptions,
          type OpenApiDocument,
        } from '@fluojs/openapi';
        import { createHandlerMapping } from '@fluojs/http';
        class PublishedController { list() { return []; } }
        const sources = [{ controllerToken: PublishedController }];
        const options: OpenApiDocumentBuilderOptions = {
          sources,
          descriptors: createHandlerMapping(sources).descriptors,
          operationPathPrefix: '/contracts',
          title: 'Published Offline API',
          version: '1.0.0',
          defaultErrorResponsesPolicy: 'omit',
        };
        const document: OpenApiDocument = OpenApiDocumentBuilder.build(options);
        const version: '3.1.0' = document.openapi;
        void version;
      `,
      );
      for (const [index, path] of legacyPaths.entries()) {
        writeFileSync(path, `import { ${legacySymbols[index]} } from '@fluojs/openapi';`);
      }
      // No project config, source aliases, ambient stubs or paths are inherited.
      const options: ts.CompilerOptions = {
        strict: true,
        noEmit: true,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        target: ts.ScriptTarget.ES2022,
        types: ['node'],
      };

      const program = ts.createProgram([supportedPath, ...legacyPaths], options);
      const diagnostics = ts.getPreEmitDiagnostics(program);
      const diagnosticText = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        getCanonicalFileName: (path) => path,
        getCurrentDirectory: () => directory,
        getNewLine: () => '\n',
      });

      const resolved = ts.resolveModuleName('@fluojs/openapi', supportedPath, options, ts.sys).resolvedModule;
      expect(resolved?.resolvedFileName).toBe(realpathSync(resolve(packageRootPath, 'dist/index.d.ts')));
      for (const path of ['index.d.ts', 'schema-builder.d.ts', 'openapi-module.d.ts']) {
        expect(program.getSourceFile(realpathSync(resolve(packageRootPath, 'dist', path)))?.isDeclarationFile).toBe(
          true,
        );
      }
      expect(
        program.getSourceFiles().filter((file) => file.fileName.startsWith(resolve(packageRootPath, 'src'))),
      ).toEqual([]);
      expect(
        diagnostics.filter((diagnostic) => !legacyPaths.includes(diagnostic.file?.fileName ?? '')),
        diagnosticText,
      ).toEqual([]);
      expect(diagnostics, diagnosticText).toHaveLength(legacySymbols.length);
      for (const [index, path] of legacyPaths.entries()) {
        const errors = diagnostics.filter((diagnostic) => diagnostic.file?.fileName === path);
        expect(errors, diagnosticText).toHaveLength(1);
        const error = errors[0];
        expect([2305, 2724], diagnosticText).toContain(error?.code);
        expect(error?.file?.text.slice(error.start, (error.start ?? 0) + (error.length ?? 0)), diagnosticText).toBe(
          legacySymbols[index],
        );
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it('runs the static offline builder from the published root entrypoint', async () => {
    const publishedApi = await import('@fluojs/openapi');
    const document = publishedApi.OpenApiDocumentBuilder.build({
      defaultErrorResponsesPolicy: 'omit',
      title: 'Published Offline API',
      version: '1.0.0',
    });

    expect(document).toMatchObject({
      info: { title: 'Published Offline API', version: '1.0.0' },
      openapi: '3.1.0',
      paths: {},
    });
  });

  it('serves normalized custom routes and OpenAPI 3.1 schemas through the published root entrypoint', async () => {
    // Given
    expect(requiredArtifactPaths.every((artifactPath) => existsSync(artifactPath))).toBe(true);

    // When
    const result = await runPublishedCommand(['--input-type=module', '--eval', publishedContractProbe], {
      cwd: packageRootPath,
      timeoutMs: 30_000,
    });
    const serializedResult = result.stdout.split('\n').find((line) => line.startsWith(publishedResultMarker));

    // Then
    expect(serializedResult, result.stdout).toBeDefined();
    const publishedResult: unknown = JSON.parse(serializedResult?.slice(publishedResultMarker.length) ?? 'null');

    expect(publishedResult).toMatchObject({
      documentBody: {
        components: {
          schemas: {
            PublishedContract: {
              type: ['string', 'null'],
            },
          },
        },
        info: {
          title: 'Published Contract API',
          version: '1.0.0',
        },
      },
      documentStatus: 200,
      uiStatus: 200,
    });
    expect(publishedResult).toEqual(
      expect.objectContaining({
        uiBody: expect.stringContaining('/contracts/openapi.json'),
      }),
    );
  }, 40_000);
});
