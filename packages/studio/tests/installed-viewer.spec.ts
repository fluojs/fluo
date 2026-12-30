import { spawn, spawnSync, type ChildProcessByStdio, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Readable } from 'node:stream';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { readViewerUrl, stopViewerProcess } from '../src/viewer-process.js';

const packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidenceDirectory = resolve(packageDirectory, 'evidence');
const snapshotFixture = readFileSync(join(packageDirectory, 'tests', 'fixtures', 'studio-snapshot.json'));
const snapshotFixturePayload = JSON.parse(snapshotFixture.toString()) as Record<string, unknown>;
const timingFixture = {
  phases: [{ durationMs: 4.56, name: 'bootstrap_module' }],
  totalMs: 4.56,
  version: 1,
} as const;
const reportSummaryFixture = {
  componentCount: 2,
  diagnosticCount: 1,
  errorCount: 0,
  healthStatus: 'degraded',
  readinessStatus: 'degraded',
  timingTotalMs: 4.56,
  warningCount: 1,
} as const;
const COMMIT_COMMAND_TIMEOUT_MS = 10_000;
const BUILD_COMMAND_TIMEOUT_MS = 120_000;
const PACKAGE_COMMAND_TIMEOUT_MS = 60_000;
const INSTALL_COMMAND_TIMEOUT_MS = 120_000;
const VIEWER_COMMAND_TIMEOUT_MS = 10_000;
const commit = runCommand('git', ['rev-parse', 'HEAD'], packageDirectory, COMMIT_COMMAND_TIMEOUT_MS).stdout.trim();
const corePackageDirectory = resolve(packageDirectory, '..', 'core');
const diagnosticsPackageDirectory = resolve(packageDirectory, '..', 'diagnostics');
const persistencePackageDirectory = resolve(packageDirectory, '..', 'persistence');
const viewports = [
  { height: 900, name: 'desktop', width: 1440 },
  { height: 844, name: 'mobile', width: 390 },
] as const;

let consumerDirectory: string | undefined;
let viewerProcess: ChildProcessByStdio<null, Readable, Readable> | undefined;
let viewerUrl: URL | undefined;

function commandDiagnostics(command: string, arguments_: readonly string[], result: SpawnSyncReturns<string>): string {
  return [
    `${command} ${arguments_.join(' ')}`,
    `error: ${result.error?.message ?? 'none'}`,
    `signal: ${result.signal ?? 'none'}`,
    `status: ${String(result.status)}`,
    `stdout:\n${result.stdout}`,
    `stderr:\n${result.stderr}`,
  ].join('\n');
}

function runCommand(
  command: string,
  arguments_: readonly string[],
  cwd: string,
  timeout: number,
): SpawnSyncReturns<string> {
  const result = spawnSync(command, arguments_, { cwd, encoding: 'utf8', timeout });

  if (result.error || result.signal !== null || result.status !== 0) {
    throw new Error(commandDiagnostics(command, arguments_, result));
  }

  return result;
}

function packPackage(packagePath: string, tarballDirectory: string): string {
  const existingArchives = new Set(readdirSync(tarballDirectory));
  runCommand(
    'pnpm',
    ['pack', '--json', '--pack-destination', tarballDirectory],
    packagePath,
    PACKAGE_COMMAND_TIMEOUT_MS,
  );
  const tarballName = readdirSync(tarballDirectory).find(
    (entry) => entry.endsWith('.tgz') && !existingArchives.has(entry),
  );
  if (!tarballName) {
    throw new Error(`pnpm pack did not report a tarball for ${packagePath}.`);
  }

  return join(tarballDirectory, tarballName);
}

function pngDimensions(path: string): { readonly height: number; readonly width: number } {
  const content = readFileSync(path);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];

  expect([...content.subarray(0, signature.length)]).toEqual(signature);
  return { height: content.readUInt32BE(20), width: content.readUInt32BE(16) };
}

async function captureEvidence(page: Page, label: string, viewport: (typeof viewports)[number], servedUrl: URL) {
  mkdirSync(evidenceDirectory, { recursive: true });
  const path = join(evidenceDirectory, `issue-3333-${label}-${viewport.name}.png`);
  const measuredDimensions = await page.evaluate(() => {
    const body = document.body;
    const root = document.documentElement;

    return {
      document: {
        height: Math.max(body?.scrollHeight ?? 0, root.scrollHeight, window.innerHeight),
        width: Math.max(body?.scrollWidth ?? 0, root.scrollWidth, window.innerWidth),
      },
      viewport: { height: window.innerHeight, width: window.innerWidth },
    };
  });
  const captureClip = {
    height: measuredDimensions.document.height,
    width: viewport.width,
    x: 0,
    y: 0,
  };
  await page.screenshot({ clip: captureClip, fullPage: true, path });
  const dimensions = pngDimensions(path);
  const metadata = {
    browser: 'Google Chrome',
    byteSize: statSync(path).size,
    captureClip,
    commit,
    deviceScaleFactor: 1,
    documentDimensions: measuredDimensions.document,
    measuredViewport: measuredDimensions.viewport,
    path,
    pngDimensions: dimensions,
    servedUrl: servedUrl.href,
    viewport: { height: viewport.height, width: viewport.width },
  };

  expect(metadata.byteSize).toBeGreaterThan(0);
  expect(metadata.measuredViewport).toEqual(metadata.viewport);
  expect(dimensions.width).toBe(viewport.width);
  expect(dimensions.height).toBe(captureClip.height);
  expect(dimensions.height).toBeGreaterThanOrEqual(viewport.height);
  writeFileSync(path.replace(/\.png$/u, '.json'), `${JSON.stringify(metadata, null, 2)}\n`);
  return metadata;
}

async function openViewer(
  browser: Browser,
  viewport: (typeof viewports)[number],
): Promise<{ readonly context: BrowserContext; readonly page: Page }> {
  const context = await browser.newContext({
    colorScheme: 'dark',
    deviceScaleFactor: 1,
    viewport: { height: viewport.height, width: viewport.width },
  });
  const page = await context.newPage();
  return { context, page };
}

test.beforeAll(async () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'fluo-studio-installed-viewer-'));
  consumerDirectory = sandbox;
  try {
    const tarballDirectory = join(sandbox, 'tarball');
    const installedConsumer = join(sandbox, 'consumer');
    mkdirSync(tarballDirectory);
    mkdirSync(installedConsumer);
    writeFileSync(join(sandbox, '.fluo-studio-installed-viewer.json'), '{"managed":true}\n');

    runCommand('pnpm', ['build'], diagnosticsPackageDirectory, BUILD_COMMAND_TIMEOUT_MS);
    runCommand('pnpm', ['build'], persistencePackageDirectory, BUILD_COMMAND_TIMEOUT_MS);
    runCommand('pnpm', ['build'], corePackageDirectory, BUILD_COMMAND_TIMEOUT_MS);
    runCommand('pnpm', ['build'], packageDirectory, BUILD_COMMAND_TIMEOUT_MS);
    const diagnosticsTarball = packPackage(diagnosticsPackageDirectory, tarballDirectory);
    const persistenceTarball = packPackage(persistencePackageDirectory, tarballDirectory);
    const coreTarball = packPackage(corePackageDirectory, tarballDirectory);
    const studioTarball = packPackage(packageDirectory, tarballDirectory);
    writeFileSync(
      join(installedConsumer, 'package.json'),
      `${JSON.stringify(
        {
          name: 'fluo-studio-installed-viewer-consumer',
          private: true,
          dependencies: {
            '@fluojs/core': `file:${coreTarball}`,
            '@fluojs/diagnostics': `file:${diagnosticsTarball}`,
            '@fluojs/persistence': `file:${persistenceTarball}`,
            '@fluojs/studio': `file:${studioTarball}`,
          },
        },
        null,
        2,
      )}\n`,
    );

    const installation = runCommand(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'],
      installedConsumer,
      INSTALL_COMMAND_TIMEOUT_MS,
    );
    const dependencies = runCommand(
      'npm',
      ['ls', '@fluojs/core', '@fluojs/diagnostics', '@fluojs/persistence', '@fluojs/studio'],
      installedConsumer,
      INSTALL_COMMAND_TIMEOUT_MS,
    );
    expect(installation.stdout).toContain('added');
    expect(dependencies.stdout).toContain('@fluojs/core@');
    expect(dependencies.stdout).toContain('@fluojs/diagnostics@');
    expect(dependencies.stdout).toContain('@fluojs/persistence@');
    expect(dependencies.stdout).toContain('@fluojs/studio@');
    const binary = join(installedConsumer, 'node_modules', '.bin', 'fluo-studio-viewer');
    const help = runCommand(binary, ['--help'], installedConsumer, VIEWER_COMMAND_TIMEOUT_MS);
    expect(help.stdout).toContain('Usage: fluo-studio-viewer');
    const invalidPort = spawnSync(binary, ['--port', 'not-a-port'], {
      cwd: installedConsumer,
      encoding: 'utf8',
      timeout: VIEWER_COMMAND_TIMEOUT_MS,
    });
    const invalidPortDiagnostics = commandDiagnostics(binary, ['--port', 'not-a-port'], invalidPort);
    expect(invalidPort.error, invalidPortDiagnostics).toBeUndefined();
    expect(invalidPort.signal, invalidPortDiagnostics).toBeNull();
    expect(invalidPort.status, invalidPortDiagnostics).toBe(1);
    expect(invalidPort.stderr, invalidPortDiagnostics).toContain('Invalid port');

    const launchedViewer = spawn(binary, ['--port', '0'], {
      cwd: installedConsumer,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    viewerProcess = launchedViewer;
    viewerUrl = await readViewerUrl(launchedViewer);
  } catch (error) {
    rmSync(sandbox, { force: true, recursive: true });
    consumerDirectory = undefined;
    throw error;
  }
});

test.afterAll(async () => {
  try {
    if (viewerProcess) {
      await stopViewerProcess(viewerProcess);
    }
  } finally {
    if (consumerDirectory) {
      rmSync(consumerDirectory, { force: true, recursive: true });
    }
  }
});

test('selects explicitly correlated graph nodes for colliding routes in the installed viewer', async ({ browser }) => {
  if (!viewerUrl) {
    throw new Error('Installed viewer setup did not complete.');
  }

  const { context, page } = await openViewer(browser, viewports[0]);
  const snapshotEvent = {
    emittedAt: '2026-09-04T00:00:01.000Z',
    epoch: 'epoch-installed-route-collision',
    eventId: 'epoch-installed-route-collision:1',
    payload: {
      appId: 'app-installed-route-collision',
      diagnostics: [],
      generatedAt: '2026-09-04T00:00:00.000Z',
      graph: {
        edges: [],
        nodes: [
          { id: 'route-node:first', kind: 'route', label: 'GET /users' },
          { id: 'route-node:second', kind: 'route', label: 'GET /users' },
        ],
      },
      requests: [],
      routes: [
        {
          controller: 'Users Controller',
          graphNodeId: 'route-node:first',
          handler: 'list',
          id: 'GET /users Users Controller list',
          kind: 'react-page',
          method: 'GET',
          params: [],
          path: '/users',
        },
        {
          controller: 'Users_Controller',
          graphNodeId: 'route-node:second',
          handler: 'list',
          id: 'GET /users Users_Controller list',
          kind: 'http',
          method: 'GET',
          params: [],
          path: '/users',
        },
      ],
      version: 1,
    },
    sequence: 1,
    source: { appId: 'app-installed-route-collision', runtime: 'node' },
    type: 'snapshot',
    version: 1,
  };

  try {
    await page.addInitScript((event) => {
      class FakeEventSource {
        onerror: ((event: Event) => void) | null = null;
        onopen: ((event: Event) => void) | null = null;
        addEventListener(): void {}
        close(): void {}
        removeEventListener(): void {}
      }

      Object.defineProperty(window, 'EventSource', { configurable: true, value: FakeEventSource });
      Object.defineProperty(window, 'fetch', {
        configurable: true,
        value: async () => ({ json: async () => ({ events: [event], sequence: 1 }), ok: true, status: 200 }),
      });
      (window as typeof window & { __FLUO_STUDIO__: { eventsUrl: string; stateUrl: string } }).__FLUO_STUDIO__ = {
        eventsUrl: '/api/events',
        stateUrl: '/api/state',
      };
    }, snapshotEvent);
    await page.goto(viewerUrl.href);
    await expect(page.locator('.route-row')).toHaveCount(2);

    await page.locator('.route-row').nth(1).click();

    await expect(page.locator('.live-graph-details')).toContainText('id: route-node:second');
  } finally {
    await context.close();
  }
});

test('opens the installed public viewer bin and exercises its file workflow in Chrome', async ({ browser }) => {
  if (!consumerDirectory || !viewerUrl) {
    throw new Error('Installed viewer setup did not complete.');
  }

  const url = viewerUrl;
  const fileUrl = pathToFileURL(
    join(consumerDirectory, 'consumer', 'node_modules', '@fluojs', 'studio', 'dist', 'index.html'),
  );

  for (const viewport of viewports) {
    const { context, page } = await openViewer(browser, viewport);
    try {
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(url.href);
      await expect(page.locator('#app')).not.toBeEmpty();
      const httpMountedEvidence = await captureEvidence(page, '02-http-mounted', viewport, url);
      expect(httpMountedEvidence.captureClip.width).toBe(viewport.width);
      expect(httpMountedEvidence.captureClip.height).toBeGreaterThanOrEqual(viewport.height);
      expect(httpMountedEvidence.measuredViewport).toEqual({ height: viewport.height, width: viewport.width });

      await page.setInputFiles('#file-input', {
        buffer: snapshotFixture,
        mimeType: 'application/json',
        name: 'snapshot.json',
      });
      await expect(page.locator('#graph-host')).toContainText('redis.default');
      await expect(page.locator('#graph-host')).toContainText('queue.default');
      await expect(page.locator('.notice')).toHaveText('Diagnostics file loaded successfully.');
      await expect(page.getByRole('heading', { name: 'QUEUE_DEPENDENCY_NOT_READY' })).toBeVisible();
      await expect(page.getByText('Verify Redis connectivity and queue configuration.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Snapshot-derived report summary' })).toBeVisible();
      await expect(page.getByText('report components: 2')).toBeVisible();
      await expect(page.getByText('report diagnostics: 1')).toBeVisible();
      await expect(page.getByText('report errors: 0')).toBeVisible();
      await expect(page.getByText('report warnings: 1')).toBeVisible();
      await expect(page.getByText('report health: degraded')).toBeVisible();
      await expect(page.getByText('report readiness: degraded')).toBeVisible();
      await expect(page.getByText('report timing: unavailable')).toBeVisible();
      await captureEvidence(page, '03-snapshot-loaded', viewport, url);

      await page.setInputFiles('#file-input', {
        buffer: Buffer.from(JSON.stringify({ snapshot: snapshotFixturePayload, timing: timingFixture })),
        mimeType: 'application/json',
        name: 'snapshot-with-timing.json',
      });
      await expect(page.getByRole('heading', { name: 'Snapshot-derived report summary' })).toBeVisible();
      await expect(page.getByText('report components: 2')).toBeVisible();
      await expect(page.getByText('report diagnostics: 1')).toBeVisible();
      await expect(page.getByText('report errors: 0')).toBeVisible();
      await expect(page.getByText('report warnings: 1')).toBeVisible();
      await expect(page.getByText('report health: degraded')).toBeVisible();
      await expect(page.getByText('report readiness: degraded')).toBeVisible();
      await expect(page.getByText('report timing: 4.560ms')).toBeVisible();

      await page.setInputFiles('#file-input', {
        buffer: Buffer.from(
          JSON.stringify({
            generatedAt: snapshotFixturePayload.generatedAt,
            snapshot: snapshotFixturePayload,
            summary: reportSummaryFixture,
            timing: timingFixture,
            version: 1,
          }),
        ),
        mimeType: 'application/json',
        name: 'inspect-report.json',
      });
      await expect(page.getByRole('heading', { name: 'Canonical report summary' })).toBeVisible();
      await expect(page.getByText('report components: 2')).toBeVisible();
      await expect(page.getByText('report diagnostics: 1')).toBeVisible();
      await expect(page.getByText('report errors: 0')).toBeVisible();
      await expect(page.getByText('report warnings: 1')).toBeVisible();
      await expect(page.getByText('report health: degraded')).toBeVisible();
      await expect(page.getByText('report readiness: degraded')).toBeVisible();
      await expect(page.getByText('report timing: 4.560ms')).toBeVisible();

      await page.setInputFiles('#file-input', {
        buffer: snapshotFixture,
        mimeType: 'application/json',
        name: 'snapshot.json',
      });
      await page.locator('#search').fill('does-not-match');
      await expect(page.getByText('report components: 0')).toBeVisible();
      await expect(page.getByText('report diagnostics: 0')).toBeVisible();
      await captureEvidence(page, '04-filtered-empty', viewport, url);
      await page.locator('#search').fill('');
      await expect(page.getByText('report components: 2')).toBeVisible();
      await page.locator('#readiness-degraded').check();
      await expect(page.getByText('report components: 1')).toBeVisible();
      await page.locator('#severity-warning').check();
      await expect(page.getByText('report diagnostics: 1')).toBeVisible();
      await page.locator('#readiness-degraded').uncheck();
      await page.locator('#severity-warning').uncheck();
      await expect(page.getByText('report components: 2')).toBeVisible();

      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url.origin });
      await page.getByRole('button', { name: 'Copy Mermaid' }).click();
      await expect(page.getByText('Mermaid copied to clipboard.')).toBeVisible();
      const clipboard = await page.evaluate(() => navigator.clipboard.readText());
      expect(clipboard).toContain('graph TD');
      expect(clipboard).toContain('redis.default');
      expect(clipboard).toContain('queue.default');
      expect(clipboard).toContain('C2 --> C1');
      expect(clipboard).toContain('class C2 degraded');
      await captureEvidence(page, '05-mermaid-copied', viewport, url);
      expect(pageErrors).toEqual([]);

      await page.goto(fileUrl.href);
      await expect(page.locator('#app')).toBeEmpty();
      await captureEvidence(page, '01-file-origin-blank', viewport, fileUrl);
    } finally {
      await context.close();
    }
  }
});
