import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { contractDigest } from '../../.agents/skills/issue-preflight/scripts/contracts.mjs';
import { validateReviewFact } from '../../.agents/skills/review-head/scripts/contracts.mjs';
import { authoringRejections } from '../../integration-apps/react-vite-ssr/tests/verify-background-starter.mjs';
import { assertMethodConfig, hashObject } from '../benchmarks/react-app-comparison/src/fa-v2.mjs';
import { environmentConfigIdentity, planMeasurements } from '../benchmarks/react-app-comparison/src/measure.mjs';
import { browserObservationPolicy, prepareBrowserCommand, runBrowserOwnedCommand } from './browser-preparation.mjs';
import { claimEvidenceRoot } from './command-evidence.mjs';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const requiredRows = Object.freeze([
  'first-run',
  'add-page',
  'ssr',
  'hydration',
  'jukebox',
  'dirty-history',
  'error-recovery',
  'reads-search',
  'crud-forms',
  'post-save',
  'auth-transition',
  'react-css-edit',
  'server-shared-config-edit',
  'deployment',
  'long-session',
  'soak',
  'types-authoring',
  'measurements',
  'docs-release',
  'ci-release',
]);
const engines = ['chromium', 'firefox', 'webkit'];
const faults = ['network', 'server-error', 'slow', 'payload', 'import', 'render', 'deploy'];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const requireValue = (condition, message) => {
  if (!condition) throw new TypeError(message);
};
const exampleFilter = ['--filter', '@fluojs/example-react-vite-ssr'];
const faultBrowser = [
  'tests/progressive-forms.spec.ts',
  'tests/background-interactions.spec.ts',
  'tests/session-transition.spec.ts',
  'tests/navigation-guard.spec.ts',
  'tests/revalidation.spec.ts',
  'tests/product-faults.spec.ts',
];

// These titles are Playwright report identifiers, not display-copy assertions.
const commonCaseTitles = {
  'background-interactions.spec.ts': [
    'real held searches complete out of order while an independent widget and shell remain usable',
    'two held row POSTs keep independent outcomes and confirm writes without history navigation',
    'actual page unmount settles its held row without reviving an old route or replaying POST',
    'native GET search and POST 303 GET queue remain usable without JavaScript',
    'a held shell widget survives approved tagged push replace back forward and explicit refresh',
    'two successful row writes acknowledge in reverse order and coalesce one latest page approval',
    'a live shell widget survives page approval while the departing page row does not',
    'logout closes the real shell ports and revokes held background results before late acknowledgements',
  ],
  'navigation-guard.spec.ts': [
    'stay and proceed preserve the actual editing DOM, head and operational shell before HTTP permission',
    'real backward and forward cancellation restore managed entry order without destination reads',
    'two actual POST acknowledgements settle out of order without overriding dirty navigation intent',
    'an open dirty decision cannot postpone explicit logout or actual resource cleanup',
  ],
  'product-acceptance.spec.ts': [
    'authenticated product: negotiated CSRF refusal -> no saved result or persisted CRUD change',
    'authenticated product: native CSRF refusal -> no saved result or persisted CRUD change',
    'authenticated product: enhanced invalid/correct/save/logout/relogin -> confirmed persistence and revocation',
    'authenticated product: js-disabled -> native POST303GET validation CRUD and relogin',
    'authenticated product: bootstrap-blocked -> native POST303GET validation CRUD and relogin',
  ],
  'product-faults.spec.ts': [
    'authenticated product: logout during handler save -> old continuation revoked without rollback claim',
    'authenticated product: logout during commit save -> old continuation revoked without rollback claim',
    'authenticated product: credentialed permission refusal -> forbidden identity and fresh relogin',
  ],
};
const exampleCaseTitles = {
  ...commonCaseTitles,
  'client-delivery.spec.ts': [
    'traces cold private-ordinary delivery and zero redundant initial approval',
    'traces cold public-prefetch delivery and zero redundant initial approval',
    'traces warm private-ordinary delivery and zero redundant initial approval',
    'traces warm public-prefetch delivery and zero redundant initial approval',
    'acknowledges warmed controls while real private approval is deferred',
  ],
  'form-retention.spec.ts': [
    'retains native multiple-select submission values []',
    'retains native multiple-select submission values [""]',
    'retains native multiple-select submission values ["a","b"]',
    'retains native multiple-select submission values ["a","a","b"]',
  ],
  'prefetch-boundaries.spec.ts': [
    'denied prefetch never replaces credentialed navigation',
    'rejects private prefetch and loads a fresh document destination',
    'rejects set-cookie prefetch and loads a fresh document destination',
    'rejects vary-cookie prefetch and loads a fresh document destination',
    'invalidates anonymous entries when the application switches users',
    'rejects anonymous auth prefetch and navigates with the active session',
    'invalidates completed prefetch after an in-document mutation',
    'leaves the default Link without speculative GETs',
    'falls back to a document for redirect rather than caching a denial',
    'falls back to a document for missing rather than caching a denial',
  ],
  'prefetch-limits.spec.ts': [
    'skips a fifth opportunity while four real viewport GETs are pending',
    'evicts the oldest completed entry after 33 distinct public prefetches',
    'cancels a hover request on leave without committing or falling back',
  ],
  'prefetch.spec.ts': [
    'consumes an anonymous hover-prefetched public destination once',
    'refreshes a consumed public entry on revisit and history traversal',
    'expires a completed entry before activation',
    'deduplicates a completed viewport prefetch and a later hover',
    'adopts an in-flight hover request when the anchor is clicked',
  ],
  'deployment-transition.spec.ts': [
    'serves direct HTML, negotiated v2, guarded writes and missing assets through real HTTP',
    'retains A assets and shell on B mismatch, then explicitly updates to B',
    'classifies a missing mapped A chunk as import failure without losing the shell',
  ],
  'navigation-failure.spec.ts': [
    'preserves a functional resource and approved page across network failure and fresh retry',
    'preserves a functional resource and approved page across server-error failure and fresh retry',
    'explicit document exit remains available after a preserved failure',
    'failed back and forward restore the approved history entry and remain traversable',
    'invalidation during back approval restores the approved URL without remounting the shell',
    'default navigation invalidation loads the activated document for an untagged back entry',
    'a rejected replace does not commit URL or params before retry',
    'repeated failures remain actionable without remounting the shell resource',
    'a recoverable chunk import failure keeps the page and offers document recovery',
  ],
  'production-hydration.spec.ts': [
    'hydrates streamed production HTML with generated Vite assets',
    'traverses admin QR and songs with a preserved shell, reset page state and focus',
    'keeps the approved page and head while a later HTTP destination is pending',
    'removes an approved page stylesheet without removing the global stylesheet',
    'ignores a superseded approval without replacing the newer route or head',
    'resets an approved render failure without reloading the document or the shell resource',
    'shows a separate usable view if the application error view throws',
    'applies pathname, query, fragment and traversal focus and scroll defaults',
    'preserves page-local state when a fragment focuses a target inside the approved slot',
    'keeps the shell resource operational after a malformed fragment',
    'keeps the official page slot and navigation controls reachable at mobile width',
    'keeps native new tabs and full-document fallback on server rejection',
    'submits the native mutation form without client JavaScript',
  ],
  'shell-resource-readiness.spec.ts': [
    'shell resource: delayed initial module keeps the button disabled until it can acknowledge clicks',
  ],
  'ssr-delivery.spec.ts': ['built Fastify product route sends a socket shell before the gated descendant'],
  'progressive-forms.spec.ts': [
    'real HTTP JSON compatibility records native submission classification',
    'native production CRUD with disabled',
    'native production CRUD with bootstrap-blocked',
    'enhanced production save keeps unrelated input and recovers a failed read without POST replay',
    'cookie authorization and CSRF reject enhanced mutations without save acknowledgement',
    'actual listener barrier skips click Enter and requestSubmit while another form validates',
    'real transport failure before-drop never repeats a POST',
    'real transport failure before503 never repeats a POST',
    'real transport failure drop-after never repeats a POST',
    'real transport failure after500 never repeats a POST',
    'real transport failure bad-media never repeats a POST',
    'real transport failure bad-schema never repeats a POST',
    'real transport failure bad-version never repeats a POST',
    'real transport failure unsafe never repeats a POST',
    'real transport failure redirect303 never repeats a POST',
    'real transport failure redirect307 never repeats a POST',
    'late response body and cancelled commit cannot overwrite an explicit later save',
    'confirmed save survives incompatible follow-up and GET-only recovery',
    'confirmed save survives import follow-up and GET-only recovery',
    'listener records native and negotiated DTO pipeline identity and actual successful controls',
    'native and enhanced listeners enforce missing expired and tampered credentials identically',
    'unsupported get activation remains exactly native',
    'unsupported multipart activation remains exactly native',
    'unsupported image activation remains exactly native',
    'unsupported target activation remains exactly native',
    'unsupported external activation remains exactly native',
    'constraint-invalid and consumer-prevented submissions never reach the listener',
    'public prefetch and an older streamed read cannot replace fresh saved data or its resource',
    'a late committed acknowledgement cannot outlive cancel intent',
    'a late committed acknowledgement cannot outlive navigate intent',
    'a late committed acknowledgement cannot outlive scope intent',
    'explicit domain form rejection keeps HTTP status and editable input without persistence',
  ],
  'revalidation.spec.ts': [
    'revalidates external changes without replacing page history or the live shell',
    'retains the last value on a failed refresh and retries through fresh HTTP',
    'a second refresh supersedes a held older HTTP approval without losing the shell',
    'refresh during an unapproved back restores the approved page before failure and retry',
  ],
  'session-transition.spec.ts': [
    'legacy plain children leave through a real unauthorized document after revocation',
    'configured POST auth policy refresh performs one fresh GET and never replays POST',
    'configured GET auth refresh dispatches a fresh read then settles signed out',
    'revokes initial and soft protected pages, closes owned ports, and cancels held HTTP before release',
    '403 stays forbidden and a confirmed permissions save is separate from its rejected GET',
    'anonymous 401 keeps approval and external HttpOnly logout is applied only on a fresh credentialed 401',
  ],
  'long-session-cache.spec.ts': [
    'repeated public cache cycles preserve 32 entries single use and the 64 KiB entry ceiling',
    'four live prefetches admit no fifth queue and excess activation uses fresh HTTP',
  ],
  'long-session-ownership.spec.ts': [
    'a correctly framed incompatible build preserves the operational document and recovers by fresh approval',
    'obsolete import completion cannot replace fresh HTTP approval or initiate fallback',
    'obsolete policy completion cannot replace fresh HTTP approval or initiate fallback',
    'a superseded partial HTTP body and invalid payload cannot restore their obsolete authority',
    'saved plus failed follow-up is recovered by GET only without a second POST',
    'invalid current payload uses the native document boundary and explicit reload creates a new resource',
  ],
  'long-session.spec.ts': ['settles at least 1000 seeded jukebox actions in one operational document'],
};
const packedCaseTitles = {
  ...commonCaseTitles,
  'product-authoring.spec.ts': [
    'authored third page: generated props and enhanced saved data -> real HTTP approval without manual wiring',
    'authored third page: disabled JavaScript -> typed native POST303GET roundtrip',
    'authored third page: interrupted HTTP approval -> no partial destination commit',
  ],
  'production-hydration.spec.ts': [
    'opens modified links as native documents without replacing the current page',
    'hydrates two DTO pages and preserves the shell during HTTP-approved navigation',
    'retains the approved page and metadata while an HTTP destination is pending',
    'resets a throwing approved page locally without a second request',
    'refreshes the same page without remounting the generated shell or adding history',
    'keeps native POST, 303 and GET usable without client JavaScript',
    'preserves a generated page on refresh error and retries a fresh approval',
    'preserves the generated shell resource across network and fresh retry',
    'preserves the generated shell resource across server-error and fresh retry',
    'a failed replace commits no unapproved URL or params and explicit document exit remains available',
    'failed back and forward recover the approved entry and remain traversable',
    'repeated transient failures keep one resource and a usable next retry',
    'does not preserve an HTTP 401 refusal in the generated starter',
    'does not preserve an HTTP 403 refusal in the generated starter',
    'does not preserve an HTTP 302 refusal in the generated starter',
    'does not preserve an HTTP 400 refusal in the generated starter',
    'updates a React component and CSS over the app WebSocket without losing eligible state',
    'retains the document and worker through server restart and failed-bootstrap correction',
    'keeps document navigation when JavaScript is disabled',
    'keeps modified links as native new-tab documents',
    'keeps native anchors usable before hydration',
    'falls back to a native document for an unsupported destination',
    'reloads a shared graph only after readiness and aligns SSR with the client',
    'rebuilds the installed dev process on watched env and Vite configuration saves',
    'retains the approved shell after a mapped page import fails until explicit document exit',
  ],
  'session-transition.spec.ts': [
    'packaged session forms revoke initial protected content and recover a distinct session',
    'native session login and logout retain POST 303 GET without JavaScript',
  ],
  'deployment-transition.spec.ts': [
    'keeps an A shell on B navigation and updates only after explicit document choice',
    'reports a real missing mapped asset and preserves the last approved page',
  ],
};
const developmentOnlyCases = [
  'updates a React component and CSS over the app WebSocket without losing eligible state',
  'retains the document and worker through server restart and failed-bootstrap correction',
  'reloads a shared graph only after readiness and aligns SSR with the client',
  'rebuilds the installed dev process on watched env and Vite configuration saves',
];
const productionOnlyCases = [
  'retains the approved shell after a mapped page import fails until explicit document exit',
];
export const browserFiles = {
  'ordinary-browser': [
    'production-hydration.spec.ts',
    'navigation-failure.spec.ts',
    'deployment-transition.spec.ts',
    'ssr-delivery.spec.ts',
    'client-delivery.spec.ts',
    'form-retention.spec.ts',
    'prefetch-boundaries.spec.ts',
    'prefetch-limits.spec.ts',
    'prefetch.spec.ts',
    'shell-resource-readiness.spec.ts',
  ],
  'product-browser': ['product-acceptance.spec.ts'],
  'fault-browser': [
    'background-interactions.spec.ts',
    'navigation-guard.spec.ts',
    'product-faults.spec.ts',
    'progressive-forms.spec.ts',
    'revalidation.spec.ts',
    'session-transition.spec.ts',
  ],
  'reliability-browser': [
    'background-interactions.spec.ts',
    'long-session-cache.spec.ts',
    'long-session-ownership.spec.ts',
    'long-session.spec.ts',
    'product-acceptance.spec.ts',
    'product-faults.spec.ts',
    'session-transition.spec.ts',
  ],
  'packed-dev': [
    'background-interactions.spec.ts',
    'navigation-guard.spec.ts',
    'product-acceptance.spec.ts',
    'product-authoring.spec.ts',
    'product-faults.spec.ts',
    'production-hydration.spec.ts',
    'session-transition.spec.ts',
  ],
  'packed-production': [
    'background-interactions.spec.ts',
    'navigation-guard.spec.ts',
    'product-acceptance.spec.ts',
    'product-authoring.spec.ts',
    'product-faults.spec.ts',
    'production-hydration.spec.ts',
    'session-transition.spec.ts',
  ],
  'packed-deployment': ['deployment-transition.spec.ts'],
  'soak-browser': ['long-session-soak.spec.ts'],
};

function requiredBrowserCases(surface) {
  if (!browserFiles[surface]) return [];
  const packed = surface.startsWith('packed-');
  const titles =
    surface === 'soak-browser'
      ? { 'long-session-soak.spec.ts': ['operates the seeded event-driven jukebox for the declared soak duration'] }
      : packed
        ? packedCaseTitles
        : exampleCaseTitles;
  const projects =
    surface === 'reliability-browser'
      ? engines
      : surface === 'soak-browser'
        ? ['chromium']
        : packed
          ? ['chrome']
          : [''];
  return browserFiles[surface].flatMap((file) =>
    titles[file]
      .filter(
        (title) =>
          !(surface === 'packed-dev' && productionOnlyCases.includes(title)) &&
          !(surface === 'packed-production' && developmentOnlyCases.includes(title)),
      )
      .flatMap((title) => projects.map((project) => JSON.stringify([file, title, project]))),
  );
}

export function productDomainPlan(domain, output) {
  const prepare = {
    id: 'prepare-react-typegen',
    executable: process.execPath,
    args: ['tooling/ci/prepare-react-typegen.mjs'],
    env: {},
  };
  const browserConfig = '../../tooling/ci/browser-playwright.config.mjs';
  const browserEnv = (id, suite) => ({
    FLUO_BROWSER_SUITE: suite,
    FLUO_BROWSER_OUTPUT: resolve(output),
    FLUO_BACKGROUND_EVIDENCE: resolve(output, `${id}-background`),
    FLUO_RELIABILITY_SEED: '3886',
    FLUO_RELIABILITY_ACTIONS: '1000',
    FLUO_RELIABILITY_OUTPUT: resolve(output, id),
    FLUO_RELIABILITY_REPORT: resolve(output, `${id}-report.json`),
  });
  const browser = (id, files, suite = 'ordinary') => ({
    id,
    executable: 'pnpm',
    args: [
      ...exampleFilter,
      'exec',
      'playwright',
      'test',
      ...files,
      '--reporter=json',
      '--config',
      browserConfig,
      `--output=${resolve(output, id)}`,
    ],
    env: { ...browserEnv(id, suite), PLAYWRIGHT_JSON_OUTPUT_NAME: resolve(output, `${id}-report.json`) },
    browserReport: `${id}-report.json`,
  });
  const build = (id, reliability = false) => ({
    id,
    executable: 'pnpm',
    args: [...exampleFilter, reliability ? 'build:reliability' : 'build'],
    env: { REACT_VITE_FORM_TEST_SERVER: '0', REACT_VITE_BUILD_VARIANT: 'A' },
  });
  const formBuild = (id, reliability = false) => ({
    id,
    executable: 'pnpm',
    args: [
      ...exampleFilter,
      'exec',
      'vite',
      'build',
      ...(reliability ? ['--mode', 'reliability'] : []),
      '--config',
      'vite.server.config.ts',
      '--outDir',
      'dist/form-server',
    ],
    env: { REACT_VITE_FORM_TEST_SERVER: '1' },
  });
  if (domain === 'tooling')
    return [
      prepare,
      {
        id: 'source-http',
        executable: 'pnpm',
        args: ['vitest', 'run', 'integration-apps/react-vite-ssr'],
        env: { FLUO_BACKGROUND_EVIDENCE: resolve(output, 'source-http-background') },
      },
      { id: 'example-types', executable: 'pnpm', args: [...exampleFilter, 'typecheck'], env: {} },
      build('ordinary-build'),
      browser(
        'ordinary-browser',
        browserFiles['ordinary-browser'].map((file) => `tests/${file}`),
      ),
      browser('product-browser', ['tests/product-acceptance.spec.ts']),
      formBuild('fault-build'),
      browser('fault-browser', faultBrowser, 'form'),
      build('reliability-build', true),
      formBuild('reliability-form-build', true),
      {
        id: 'reliability-browser',
        executable: 'pnpm',
        args: [...exampleFilter, 'test:reliability', '--config', browserConfig],
        env: browserEnv('reliability-browser', 'reliability'),
        browserReport: 'reliability-browser-report.json',
      },
    ];
  if (domain === 'starters')
    return [
      prepare,
      {
        id: 'packed-cold-dev',
        executable: 'pnpm',
        args: ['--dir', 'packages/cli', 'sandbox:matrix'],
        env: { FLUO_CLI_SANDBOX_PROFILE: 'full', FLUO_CLI_SANDBOX_DEPENDENCIES: 'locked' },
      },
      {
        id: 'typegen-tests',
        executable: 'pnpm',
        args: [
          '--filter',
          '@fluojs/cli',
          'exec',
          'vitest',
          'run',
          '-c',
          'vitest.config.ts',
          'src/commands/typegen-projection.test.ts',
          'src/commands/typegen-watch.test.ts',
          'src/new/react-vite-ssr-scaffold.test.ts',
        ],
        env: {},
      },
      {
        id: 'packed-product',
        executable: process.execPath,
        args: ['integration-apps/react-vite-ssr/tests/verify-background-starter.mjs'],
        env: { FLUO_PRODUCT_ACCEPTANCE: '1', FLUO_BACKGROUND_EVIDENCE: resolve(output, 'packed-product') },
      },
    ];
  if (domain === 'soak')
    return [
      prepare,
      build('reliability-build', true),
      formBuild('reliability-form-build', true),
      {
        id: 'soak-browser',
        executable: 'pnpm',
        args: [...exampleFilter, 'test:reliability', '--config', browserConfig, '--project', 'chromium'],
        env: {
          ...browserEnv('soak-browser', 'soak'),
          FLUO_RELIABILITY_SOAK: '1',
          FLUO_RELIABILITY_SOAK_PROFILE: 'lane-3886-one-hour',
          FLUO_RELIABILITY_SOAK_MS: '3600000',
          FLUO_RELIABILITY_SEED: '3886',
          FLUO_RELIABILITY_ACTIONS: '1000',
          FLUO_RELIABILITY_OUTPUT: resolve(output, 'soak-browser'),
          FLUO_RELIABILITY_REPORT: resolve(output, 'soak-browser-report.json'),
        },
        browserReport: 'soak-browser-report.json',
      },
    ];
  throw new TypeError(`Unknown product evidence domain: ${domain}`);
}

/** Runs the existing domain commands and retains real exits, reports and artifacts, never external proof. */
export async function captureDomain(domain, outputDirectory) {
  const requested = resolve(outputDirectory);
  requireValue(
    isAbsolute(outputDirectory) &&
      (requested.startsWith(`${resolve(sourceRoot, '.omo/verification/issue-3879')}/`) ||
        (process.env.FLUO_PRODUCT_CI === '1' && requested.startsWith('/evidence/react-product/'))),
    'Local product outputs belong to a unique assigned worktree run; CI uses its canonical evidence mount',
  );
  const evidenceRoot = claimEvidenceRoot(outputDirectory);
  const output = evidenceRoot.root;
  const git = (...args) => execFileSync('git', args, { cwd: sourceRoot, encoding: 'utf8' }).trim();
  const source = {
    head: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD^{tree}'),
    clean: git('status', '--porcelain') === '',
  };
  requireValue(source.clean, 'Current runtime capture requires clean committed source');
  const reference = (path) => {
    const bytes = readFileSync(path);
    return { path: relative(output, path), sha256: sha(bytes), bytes: bytes.length };
  };
  const inputPaths = [
    'pnpm-lock.yaml',
    'integration-apps/react-vite-ssr/package.json',
    'integration-apps/react-vite-ssr/vite.client.config.ts',
    'integration-apps/react-vite-ssr/vite.server.config.ts',
    'integration-apps/react-vite-ssr/playwright.config.ts',
    'integration-apps/react-vite-ssr/playwright.reliability.config.ts',
    'tooling/ci/react-product-acceptance.mjs',
  ];
  const inputDigests = Object.fromEntries(
    inputPaths.map((path) => [path, sha(readFileSync(resolve(sourceRoot, path)))]),
  );
  const receipt = {
    version: 1,
    issue: 3879,
    domain,
    head: source.head,
    source,
    inputDigests,
    runtime: {
      node: process.version,
      executable: process.execPath,
      platform: process.platform,
      arch: process.arch,
      pnpm: execFileSync('pnpm', ['--version'], {
        cwd: sourceRoot,
        encoding: 'utf8',
        env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' },
      }).trim(),
    },
    observer: browserObservationPolicy,
    status: 'incomplete',
    commands: [],
    checks: [],
    artifacts: [],
  };
  const receiptFile = resolve(output, `${domain}-receipt.json`);
  const save = () => writeFileSync(receiptFile, `${JSON.stringify(receipt, null, 2)}\n`);
  const inventory = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) inventory(path);
      else if (entry.isFile() && path !== receiptFile) receipt.artifacts.push(reference(path));
    }
  };
  save();
  let cancelled = null;
  let deploymentTouched = false;
  const cancellation = new AbortController();
  const terminate = (signal) => {
    cancelled ??= signal;
    cancellation.abort(signal);
  };
  const onTerm = () => terminate('SIGTERM');
  const onInt = () => terminate('SIGINT');
  process.on('SIGTERM', onTerm);
  process.on('SIGINT', onInt);
  try {
    for (const command of productDomainPlan(domain, output)) {
      requireValue(!cancelled, `Product capture cancelled by ${cancelled}; no command started`);
      const preparation = command.browserReport ? prepareBrowserCommand(sourceRoot, command) : null;
      if (command.id.endsWith('-build')) deploymentTouched = true;
      if (command.id === 'packed-product') mkdirSync(resolve(output, 'packed-product'), { recursive: true });
      const started = performance.now();
      const logPath = resolve(output, `${command.id}.log`);
      // Packed runners own nested command groups. Give their bounded cleanup
      // time to settle before escalating the outer capture group.
      const outcome = await runBrowserOwnedCommand(
        command,
        {
          cwd: sourceRoot,
          env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', ...command.env },
        },
        {
          signal: cancellation.signal,
          evidence: { root: evidenceRoot, label: command.id },
        },
      );
      const { exitCode, signal } = outcome;
      if (signal !== null || exitCode === null) cancelled ??= signal ?? 'unknown termination';
      if (outcome.forced) cancelled ??= 'forced descendant termination';
      const observed = {
        id: command.id,
        head: source.head,
        status: !cancelled && exitCode === 0 ? 'passed' : 'failed',
        exitCode,
        signal,
        elapsedMs: performance.now() - started,
        command: [command.executable, ...command.args].join(' '),
        env: command.env,
        log: reference(logPath),
        close: outcome.closed,
        evidence: outcome.evidence,
        descendantCleanup: 'owned-group-close',
        cancellation: cancelled,
        ...(preparation ? { preparation } : {}),
      };
      receipt.commands.push(observed);
      save();
      requireValue(!cancelled, `Product capture cancelled by ${cancelled}; ${logPath}`);
      requireValue(exitCode === 0, `Product domain command failed: ${command.id} (${exitCode}); ${logPath}`);
      if (command.browserReport) {
        const reportPath = resolve(output, command.browserReport);
        browserReport(JSON.parse(readFileSync(reportPath)), browserFiles[command.id], command.id);
        observed.browserReport = reference(reportPath);
      }
      if (command.id.endsWith('-build')) {
        const identity = {};
        for (const path of ['dist/client/.vite/manifest.json', 'dist/server/main.js']) {
          identity[path] = sha(readFileSync(resolve(sourceRoot, 'integration-apps/react-vite-ssr', path)));
        }
        const identityPath = resolve(output, `${command.id}-identity.json`);
        writeFileSync(
          identityPath,
          `${JSON.stringify(
            { head: source.head, command: observed.command, env: command.env, inputDigests, identity },
            null,
            2,
          )}\n`,
        );
        observed.artifacts = [reference(identityPath)];
      }
      if (command.id === 'packed-product') {
        const directory = resolve(output, 'packed-product');
        const paths = readdirSync(directory).filter((name) => /^pack-release-.*\.json$/u.test(name));
        requireValue(paths.length === 1, 'Missing/duplicate packed source receipt');
        const packedPath = resolve(directory, paths[0]);
        const packed = packedEvidence(output, reference(packedPath), source.head, source.tree);
        observed.packagedReceipt = reference(packedPath);
        receipt.checks.push({ ...observed, id: 'packed-authoring' });
        for (const id of ['packed-dev', 'packed-production', 'packed-deployment']) {
          const entries = packed.commands.filter((entry) => entry.label === id);
          requireValue(
            entries.length === 1 && entries[0].exit === 0 && entries[0].expectedRejection === false,
            `Missing actual packed journey: ${id}`,
          );
          const entry = entries[0];
          browserReport(JSON.parse(readFileSync(entry.browserReport)), browserFiles[id], id);
          receipt.checks.push({
            id,
            head: source.head,
            status: 'passed',
            exitCode: entry.exit,
            elapsedMs: entry.elapsedMs,
            command: entry.command.join(' '),
            env: entry.env,
            log: reference(entry.log),
            browserReport: reference(entry.browserReport),
            packagedReceipt: reference(packedPath),
          });
        }
      }
      receipt.checks.push(observed);
      save();
      requireValue(
        git('rev-parse', 'HEAD') === source.head && git('status', '--porcelain') === '',
        'Source changed during product domain execution',
      );
    }
    requireValue(!cancelled, `Product capture cancelled by ${cancelled}`);
    receipt.status = 'domain-evidence-complete';
  } catch (error) {
    receipt.status = 'failed';
    receipt.failure = { kind: error.kind ?? (cancelled ? 'cancellation' : 'product-execution'), error: error.message };
    throw error;
  } finally {
    if (deploymentTouched) {
      const command = {
        id: 'deployment-restore',
        executable: 'pnpm',
        args: [...exampleFilter, 'build'],
        env: { REACT_VITE_FORM_TEST_SERVER: '0', REACT_VITE_BUILD_VARIANT: 'A' },
      };
      const logPath = resolve(output, 'deployment-restore.log');
      try {
        const restored = await runBrowserOwnedCommand(
          command,
          {
            cwd: sourceRoot,
            env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', ...command.env },
          },
          { evidence: { root: evidenceRoot, label: command.id } },
        );
        receipt.restoration = {
          ...restored,
          command: [command.executable, ...command.args].join(' '),
          env: command.env,
          head: source.head,
        };
        requireValue(restored.status === 'passed', 'Normal deployment restore command failed');
        // A browser preparation pass proves both normal entry and complete manifest.
        const ordinary = productDomainPlan('tooling', output).find((entry) => entry.id === 'ordinary-browser');
        receipt.restoration.preparation = prepareBrowserCommand(sourceRoot, ordinary);
        receipt.restoration.status = 'passed';
      } catch (error) {
        receipt.restoration = { ...receipt.restoration, status: 'failed', error: error.message };
        receipt.status = 'failed';
      } finally {
        receipt.restoration.log = reference(logPath);
      }
    } else {
      receipt.restoration = { status: 'not-needed', reason: 'No deployment build was started' };
    }
    receipt.cancellation = cancelled;
    if (cancelled) {
      receipt.status = 'failed';
      receipt.failure ??= { kind: 'cancellation', error: `Product capture cancelled by ${cancelled}` };
    }
    process.off('SIGTERM', onTerm);
    process.off('SIGINT', onInt);
    inventory(output);
    save();
  }
  requireValue(receipt.restoration.status !== 'failed', `Normal deployment restoration failed; ${receiptFile}`);
  requireValue(!cancelled, `Product capture cancelled by ${cancelled}; ${receiptFile}`);
  try {
    if (domain !== 'soak') domainEvidence(output, receipt, source.head, source.tree);
  } catch (error) {
    receipt.status = 'failed';
    save();
    throw error;
  }
  return receipt;
}

function artifact(root, reference) {
  requireValue(
    reference && typeof reference.path === 'string' && /^[a-f0-9]{64}$/u.test(reference.sha256),
    'Missing authenticated artifact reference',
  );
  const path = realpathSync(resolve(root, reference.path));
  const inside = relative(root, path);
  requireValue(
    inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside),
    'Artifact escaped evidence root',
  );
  requireValue(
    statSync(path).isFile() &&
      (statSync(path).size > 0 || (reference.bytes === 0 && /\.(stdout|stderr)\.raw\.log$/u.test(path))),
    'Missing or empty artifact',
  );
  const bytes = readFileSync(path);
  requireValue(reference.bytes === undefined || bytes.length === reference.bytes, 'Artifact byte count mismatch');
  requireValue(sha(bytes) === reference.sha256, 'Artifact digest mismatch');
  return { path, bytes };
}

function executions(root, entries, head) {
  requireValue(Array.isArray(entries), 'Missing executions');
  const checks = new Map();
  for (const check of entries) {
    requireValue(typeof check.id === 'string' && !checks.has(check.id), 'Duplicate execution identity');
    requireValue(
      check.head === head &&
        check.status === 'passed' &&
        check.exitCode === 0 &&
        (check.signal === undefined || check.signal === null) &&
        typeof check.command === 'string' &&
        check.command.length > 0 &&
        Number.isFinite(check.elapsedMs) &&
        check.elapsedMs >= 0,
      `Unverified execution: ${check.id}`,
    );
    artifact(root, check.log);
    const requiredFiles = browserFiles[check.id];
    requireValue(requiredFiles === undefined || check.browserReport, `Missing actual browser report: ${check.id}`);
    if (check.browserReport)
      browserReport(JSON.parse(artifact(root, check.browserReport).bytes), requiredFiles, check.id);
    for (const reference of check.artifacts ?? []) artifact(root, reference);
    checks.set(check.id, check);
  }
  return checks;
}

function packedEvidence(root, reference, head, tree) {
  const file = artifact(root, reference);
  const packed = JSON.parse(file.bytes);
  requireValue(
    packed.head === head &&
      packed.source?.head === head &&
      packed.source.clean === true &&
      packed.source.tree === tree &&
      packed.status === 'passed' &&
      packed.product === true &&
      packed.target?.projectName === 'starter-react-vite-ssr' &&
      packed.target.starter === 'react-vite-ssr' &&
      typeof packed.directory === 'string' &&
      isAbsolute(packed.directory) &&
      ['snapshotSha256', 'installedLockfileSha256'].every((key) => /^[a-f0-9]{64}$/u.test(packed.lockedGraph?.[key])),
    'Packed product source/lock/target incomplete',
  );
  // Producer paths are absolute at capture time. Relocate their authenticated
  // bytes together, without requiring that original CI mount on the consumer.
  const originalRoot = dirname(packed.authoring?.generatedArtifact ?? '');
  requireValue(isAbsolute(originalRoot), 'Missing packed artifact root');
  const relocate = (path, sha256, bytes) => {
    requireValue(typeof path === 'string' && isAbsolute(path), 'Missing packed artifact path');
    const inside = relative(originalRoot, path);
    requireValue(
      inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside),
      'Packed artifact escaped producer root',
    );
    return artifact(root, {
      path: relative(root, resolve(dirname(file.path), inside)),
      sha256,
      ...(bytes === undefined ? {} : { bytes }),
    });
  };
  for (const [collection, key, required] of [
    [
      'tarballs',
      'name',
      ['core', 'http', 'platform-fastify', 'react', 'runtime', 'validation', 'cli', 'testing', 'vite'].map(
        (name) => `@fluojs/${name}`,
      ),
    ],
    [
      'installedFiles',
      'file',
      [
        'client.js',
        'client.d.ts',
        'client/form.js',
        'client/form.d.ts',
        'client/form-store.js',
        'client/form-transport.js',
        'client/store.js',
      ],
    ],
    [
      'installedTemplates',
      'file',
      [
        'src/catalog.ts',
        'src/page-products.tsx',
        'tests/background-interactions.spec.ts',
        'tests/form-control.ts',
        'tests/product-acceptance.spec.ts',
        'tests/product-faults.spec.ts',
        'tests/product-authoring.spec.ts',
        'src/app.ts',
        'src/react-app.tsx',
        'src/session-controls.tsx',
        'src/page-admin.tsx',
      ],
    ],
  ]) {
    requireValue(
      Array.isArray(packed[collection]) &&
        required.every((id) => packed[collection].filter((entry) => entry[key] === id).length === 1) &&
        new Set(packed[collection].map((entry) => entry[key])).size === packed[collection].length,
      `Missing/duplicate packed ${collection} inventory`,
    );
    for (const entry of packed[collection]) {
      const bytes = relocate(entry.artifact, entry.sha256).bytes;
      if (collection === 'tarballs') requireValue(entry.bytes === bytes.length, 'Packed tarball byte count mismatch');
    }
  }
  const authoring = packed.authoring;
  requireValue(
    isDeepStrictEqual(authoring.authored, ['src/page-acceptance.tsx', 'src/app.ts']) &&
      isDeepStrictEqual(authoring.manualWiring, []) &&
      isDeepStrictEqual(authoring.generated, ['src/generated/react-pages.ts']) &&
      isDeepStrictEqual(authoring.validationFiles, ['src/acceptance-negative.ts']) &&
      authoring.files?.length === 2 &&
      authoring.authored.every((path) => authoring.files.filter((file) => file.path === path).length === 1) &&
      isDeepStrictEqual(authoring.journeys, {
        authenticatedCrud: {
          authored: ['src/catalog.ts', 'src/page-products.tsx', 'src/app.ts'],
          reused: ['src/react-app.tsx', 'src/session-controls.tsx'],
          manualWiring: [],
          generated: ['src/generated/react-pages.ts'],
        },
        jukebox: {
          authored: [],
          reused: ['src/page-admin.tsx', 'src/catalog.ts', 'src/react-app.tsx', 'src/session-controls.tsx'],
          manualWiring: [],
          generated: ['src/generated/react-pages.ts'],
        },
      }),
    'Missing packed authoring file/journey inventory',
  );
  for (const entry of authoring.files) relocate(entry.artifact, entry.sha256);
  relocate(authoring.generatedArtifact, authoring.generatedSha256);
  const server = packed.productionServer;
  requireValue(
    server && typeof server.ready?.url === 'string' && /^http:\/\/127\.0\.0\.1:\d+$/u.test(server.ready.url),
    'Packed production requires owned loopback readiness',
  );
  const productionUrl = new URL(server.ready.url);
  requireValue(
    productionUrl.origin === server.ready.url &&
      Number(productionUrl.port) > 0 &&
      Number(productionUrl.port) <= 65535 &&
      Number.isSafeInteger(server.pid) &&
      server.pid > 0 &&
      server.ready.pid === server.pid &&
      server.active === false &&
      server.close === true &&
      server.stopRequested === true &&
      server.cancelled === false &&
      server.forced === false &&
      ((server.exit === 0 && server.signal === null) || (server.exit === null && server.signal === 'SIGTERM')) &&
      Array.isArray(server.command) &&
      server.command.length === 2 &&
      isAbsolute(server.command[0]) &&
      server.command[1] === 'dist/server/main.js' &&
      server.cwd === packed.directory &&
      isDeepStrictEqual(server.env, {
        PORT: '0',
        FLUO_REACT_TEST_READY: '1',
        FLUO_REACT_FORM_TEST_SERVER: '1',
      }),
    'Packed production requires closed same-owned-child startup identity',
  );
  const productionConfig = resolve(packed.directory, `.fluo-packed-production-${packed.attempt}.config.mjs`);
  requireValue(
    server.config?.path === productionConfig &&
      server.config.artifact === resolve(originalRoot, `packed-production-config-${packed.attempt}.mjs`),
    'Packed production config identity mismatch',
  );
  const configBytes = relocate(server.config.artifact, server.config.sha256).bytes.toString();
  requireValue(
    configBytes ===
      `import config from './playwright.config.ts';\n` +
        `export default { ...config, metadata: { ...config.metadata, ownedProductionURL: ${JSON.stringify(server.ready.url)} }, webServer: undefined, use: { ...config.use, baseURL: ${JSON.stringify(server.ready.url)} } };\n`,
    'Packed production config bytes/origin mismatch',
  );
  const production = packed.commands?.find((entry) => entry.label === 'packed-production');
  requireValue(production, 'Missing packed production validation command');
  for (const entry of [server, production]) {
    requireValue(
      entry.close === true && entry.evidence?.receipt,
      'Packed production requires a closed actual command receipt',
    );
    const execution = JSON.parse(
      relocate(entry.evidence.receipt.path, entry.evidence.receipt.sha256, entry.evidence.receipt.bytes).bytes,
    );
    requireValue(
      execution.version === 1 &&
        execution.complete === true &&
        execution.closed === true &&
        execution.executable === entry.command[0] &&
        isDeepStrictEqual(execution.args, entry.command.slice(1)) &&
        execution.cwd === entry.cwd &&
        isDeepStrictEqual(execution.env, entry.env) &&
        execution.exit_code === entry.exit &&
        execution.signal === entry.signal &&
        execution.cancelled === false &&
        execution.forced === false &&
        execution.error === undefined &&
        Number.isFinite(execution.duration_ms) &&
        execution.duration_ms >= 0,
      'Packed production actual command identity/closure mismatch',
    );
    for (const name of ['stdout', 'stderr', 'log']) {
      const reference = entry.evidence[name];
      requireValue(
        reference && isDeepStrictEqual(reference, execution[name]),
        'Packed production raw stream identity mismatch',
      );
      const raw = relocate(reference.path, reference.sha256, reference.bytes);
      if (name === 'log')
        requireValue(
          entry.log === reference.path && entry.logSha256 === reference.sha256,
          'Packed production log identity mismatch',
        );
      if (entry === server && name === 'stdout') {
        requireValue(
          isDeepStrictEqual(
            raw.bytes
              .toString()
              .split('\n')
              .filter((line) => line.startsWith('FLUO_REACT_READY ')),
            [`FLUO_REACT_READY ${server.ready.url}`],
          ),
          'Packed production readiness/log mismatch',
        );
      }
    }
  }
  const labels = [
    'starter-provision',
    'starter-typegen',
    'starter-types',
    'authoring-missing-module-rejection',
    'authoring-duplicate-route-rejection',
    'authoring-invalid-route-rejection',
    'authoring-negative-types',
    'authoring-positive-types',
    'authoring-positive-compile',
    'packed-dev',
    'starter-tests',
    'starter-build',
    'packed-production',
    'packed-deployment',
  ];
  requireValue(
    packed.commands?.length === labels.length && labels.every((label, index) => packed.commands[index].label === label),
    'Missing/duplicate/out-of-order packed command inventory',
  );
  for (const entry of packed.commands) {
    const kind = Object.keys(authoringRejections).find(
      (kind) =>
        entry.label === `authoring-${kind}-rejection` ||
        (kind === 'negative-types' && entry.label === 'authoring-negative-types'),
    );
    const log = relocate(entry.log, entry.logSha256);
    const browser = browserFiles[entry.label];
    const args =
      entry.label === 'starter-provision'
        ? ['packages/cli/scripts/local-test-env.mjs', 'create', 'starter-react-vite-ssr']
        : entry.label === 'authoring-negative-types'
          ? ['exec', 'tsc', '-p', 'tsconfig.json', '--noEmit']
          : browser
            ? [
                'exec',
                'playwright',
                'test',
                '--config',
                entry.label === 'packed-production' ? productionConfig : 'playwright.config.ts',
                '--workers=1',
                '--reporter=json',
                `--output=${resolve(originalRoot, `${entry.label}-${packed.attempt}`)}`,
                ...(entry.label === 'packed-deployment'
                  ? ['tests/deployment-transition.spec.ts']
                  : [
                      'tests/production-hydration.spec.ts',
                      'tests/background-interactions.spec.ts',
                      'tests/session-transition.spec.ts',
                      'tests/navigation-guard.spec.ts',
                      'tests/product-acceptance.spec.ts',
                      'tests/product-faults.spec.ts',
                      'tests/product-authoring.spec.ts',
                      '--grep-invert',
                      entry.label === 'packed-dev'
                        ? productionOnlyCases[0]
                        : 'updates a React component|retains the document and worker|reloads a shared graph|rebuilds the installed dev process',
                    ]),
              ]
            : [
                entry.label === 'starter-tests'
                  ? 'test'
                  : entry.label === 'starter-build'
                    ? 'build'
                    : ['starter-types', 'authoring-positive-compile'].includes(entry.label)
                      ? 'typecheck'
                      : 'typegen',
              ];
    const env =
      entry.label === 'starter-provision'
        ? {
            FLUO_CLI_SANDBOX_ROOT: packed.directory,
            FLUO_CLI_SANDBOX_STARTER: 'react-vite-ssr',
            FLUO_CLI_SANDBOX_DEPENDENCIES: 'locked',
            FLUO_CLI_SANDBOX_PROFILE: 'smoke',
          }
        : browser
          ? {
              FLUO_PRODUCT_ACCEPTANCE: '1',
              ...(entry.label === 'packed-dev' ? { FLUO_REACT_STARTER_SERVER_COMMAND: 'dev' } : {}),
              FLUO_REACT_STARTER_TEST_PORT: entry.label === 'packed-production' ? productionUrl.port : '0',
              ...(entry.label === 'packed-production' ? { FLUO_REACT_READY_URL: server.ready.url } : {}),
              PLAYWRIGHT_JSON_OUTPUT_NAME: resolve(originalRoot, `${entry.label}-${packed.attempt}.json`),
            }
          : {};
    requireValue(
      entry.signal === null &&
        entry.expectedRejection === Boolean(kind) &&
        entry.exit === (kind ? (kind === 'negative-types' ? 2 : 1) : 0) &&
        Array.isArray(entry.command) &&
        entry.command.length > 1 &&
        entry.command.every((arg) => typeof arg === 'string' && arg.length > 0) &&
        (entry.label === 'starter-provision' ? isAbsolute(entry.command[0]) : entry.command[0] === 'pnpm') &&
        isDeepStrictEqual(entry.command.slice(1), args) &&
        isDeepStrictEqual(entry.env, env) &&
        Number.isFinite(entry.elapsedMs) &&
        entry.elapsedMs >= 0 &&
        (entry.label === 'starter-provision' || entry.cwd === packed.directory) &&
        (!kind || authoringRejections[kind].test(log.bytes.toString())),
      `Unverified packed execution: ${entry.label}`,
    );
    if (kind === 'negative-types') {
      const errors = log.bytes
        .toString()
        .split('\n')
        .filter((line) => /error TS\d+/u.test(line));
      const positions = errors.map((line) => {
        const match = /acceptance-negative\.ts\((\d+),(\d+)\): error TS(\d+):/u.exec(line);
        return match && { line: Number(match[1]), column: Number(match[2]), code: Number(match[3]) };
      });
      requireValue(
        [
          [3, 2322],
          [4, 2322],
          [5, 7053],
          [6, 2322],
          [7, 2322],
          [9, 2322],
        ].every(([line, code]) => positions.some((position) => position?.line === line && position.code === code)) &&
          positions.some((position) => position?.line === 12 && position.column === 17 && position.code === 2345) &&
          !positions.some((position) => position?.line === 10 || position?.line === 11) &&
          errors.every((line) => line.includes('acceptance-negative.ts')),
        'Incomplete packed negative consumer diagnostic inventory',
      );
    }
    if (browser) {
      requireValue(entry.browserReport === env.PLAYWRIGHT_JSON_OUTPUT_NAME, 'Packed report command identity mismatch');
      const report = JSON.parse(relocate(entry.browserReport, entry.browserReportSha256).bytes);
      if (entry.label === 'packed-production') {
        requireValue(
          report.config?.configFile === productionConfig,
          'Packed production report config identity mismatch',
        );
        requireValue(
          report.config.metadata?.ownedProductionURL === server.ready.url,
          'Packed production report owned origin mismatch',
        );
        requireValue(
          Array.isArray(report.config.argv) && isDeepStrictEqual(report.config.argv.slice(2), entry.command.slice(3)),
          'Packed production report argv mismatch',
        );
      }
      browserReport(report, browserFiles[entry.label], entry.label);
    }
  }
  return packed;
}

export function domainEvidence(root, domain, head, tree) {
  requireValue(
    domain.version === 1 &&
      domain.issue === 3879 &&
      domain.head === head &&
      domain.source?.head === head &&
      domain.source.tree === tree &&
      domain.source.clean === true &&
      domain.status === 'domain-evidence-complete' &&
      ['tooling', 'starters'].includes(domain.domain),
    'Unbound or incomplete CI journey receipt',
  );
  requireValue(
    (domain.domain === 'starters' && domain.restoration?.status === 'not-needed') ||
      (domain.restoration?.status === 'passed' &&
        domain.restoration.head === head &&
        domain.restoration.closed === true &&
        domain.restoration.exitCode === 0 &&
        domain.restoration.signal === null &&
        domain.restoration.preparation?.suite === 'ordinary'),
    'Missing successful normal deployment restoration',
  );
  if (domain.restoration?.status === 'passed') artifact(root, domain.restoration.log);
  const inputPaths = [
    'pnpm-lock.yaml',
    'integration-apps/react-vite-ssr/package.json',
    'integration-apps/react-vite-ssr/vite.client.config.ts',
    'integration-apps/react-vite-ssr/vite.server.config.ts',
    'integration-apps/react-vite-ssr/playwright.config.ts',
    'integration-apps/react-vite-ssr/playwright.reliability.config.ts',
    'tooling/ci/react-product-acceptance.mjs',
  ];
  requireValue(
    isDeepStrictEqual(
      domain.inputDigests,
      Object.fromEntries(inputPaths.map((path) => [path, sha(readFileSync(resolve(sourceRoot, path)))])),
    ),
    'CI domain reviewed input digest mismatch',
  );
  const checks = executions(root, domain.checks, head);
  const commands = executions(root, domain.commands, head);
  const plannedReport =
    domain.domain === 'tooling'
      ? commands.get('ordinary-browser')?.env?.PLAYWRIGHT_JSON_OUTPUT_NAME
      : commands.get('packed-product')?.env?.FLUO_BACKGROUND_EVIDENCE;
  requireValue(
    typeof plannedReport === 'string' && isAbsolute(plannedReport),
    'Missing mandatory CI domain command configuration',
  );
  const plan = productDomainPlan(domain.domain, dirname(plannedReport));
  requireValue(
    commands.size === plan.length && checks.size === plan.length + (domain.domain === 'starters' ? 4 : 0),
    'Missing mandatory CI domain execution inventory',
  );
  requireValue(
    typeof domain.runtime?.executable === 'string' && isAbsolute(domain.runtime.executable),
    'Missing CI command runtime identity',
  );
  for (const command of plan) {
    const observed = commands.get(command.id);
    requireValue(
      observed &&
        observed.signal === null &&
        observed.command ===
          [
            ['packed-product', 'prepare-react-typegen'].includes(command.id)
              ? domain.runtime.executable
              : command.executable,
            ...command.args,
          ].join(' ') &&
        isDeepStrictEqual(observed.env, command.env) &&
        resolve(root, observed.log.path) === resolve(root, `${command.id}.log`) &&
        isDeepStrictEqual(observed, checks.get(command.id)),
      `CI domain canonical command/check mismatch: ${command.id}`,
    );
    if (command.browserReport)
      requireValue(
        resolve(root, observed.browserReport.path) === resolve(root, command.browserReport),
        `CI domain browser report identity mismatch: ${command.id}`,
      );
    if (command.id.endsWith('-build')) {
      requireValue(observed.artifacts?.length === 1, 'Missing CI build identity artifact');
      requireValue(
        resolve(root, observed.artifacts[0].path) === resolve(root, `${command.id}-identity.json`),
        'CI build artifact identity mismatch',
      );
      const identity = JSON.parse(artifact(root, observed.artifacts[0]).bytes);
      requireValue(
        identity.head === head &&
          identity.command === observed.command &&
          isDeepStrictEqual(identity.env, command.env) &&
          isDeepStrictEqual(identity.inputDigests, domain.inputDigests) &&
          isDeepStrictEqual(Object.keys(identity.identity ?? {}).sort(), [
            'dist/client/.vite/manifest.json',
            'dist/server/main.js',
          ]) &&
          Object.values(identity.identity).every((digest) => /^[a-f0-9]{64}$/u.test(digest)),
        'CI build source/config/output identity mismatch',
      );
    }
    if (command.id === 'packed-product') {
      const packed = packedEvidence(root, observed.packagedReceipt, head, tree);
      requireValue(
        isDeepStrictEqual(checks.get('packed-authoring'), { ...observed, id: 'packed-authoring' }),
        'Packed authoring check/producer mismatch',
      );
      const packedRoot = dirname(artifact(root, observed.packagedReceipt).path);
      for (const id of ['packed-dev', 'packed-production', 'packed-deployment']) {
        const entry = packed.commands.find((entry) => entry.label === id);
        const check = checks.get(id);
        requireValue(
          check &&
            check.command === entry.command.join(' ') &&
            check.exitCode === entry.exit &&
            check.elapsedMs === entry.elapsedMs &&
            isDeepStrictEqual(check.env, entry.env) &&
            isDeepStrictEqual(check.packagedReceipt, observed.packagedReceipt) &&
            check.log.sha256 === entry.logSha256 &&
            check.browserReport.sha256 === entry.browserReportSha256 &&
            resolve(root, check.log.path) ===
              resolve(packedRoot, relative(dirname(packed.authoring.generatedArtifact), entry.log)) &&
            resolve(root, check.browserReport.path) ===
              resolve(packedRoot, relative(dirname(packed.authoring.generatedArtifact), entry.browserReport)),
          `Packed journey check/producer mismatch: ${id}`,
        );
      }
    }
  }
  requireValue(Array.isArray(domain.artifacts) && domain.artifacts.length > 0, 'Missing CI domain artifact inventory');
  const inventory = new Set();
  for (const reference of domain.artifacts) {
    const file = artifact(root, reference);
    requireValue(!inventory.has(file.path), 'Duplicate CI domain artifact');
    inventory.add(file.path);
  }
  // The capture producer inventories every retained file, not just one log.
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && path !== resolve(root, `${domain.domain}-receipt.json`)) {
        requireValue(inventory.has(path), 'Missing CI domain artifact inventory member');
      }
    }
  };
  visit(root);
}

export function browserReport(value, requiredFiles = [], surface) {
  let tests = 0;
  const files = new Set();
  const cases = new Set();
  const requiredCases = requiredBrowserCases(surface);
  const visit = (suite) => {
    if (typeof suite.file === 'string') files.add(suite.file);
    for (const spec of suite.specs ?? []) {
      if (typeof spec.file === 'string') files.add(spec.file);
      for (const test of spec.tests ?? []) {
        const file = spec.file ?? suite.file;
        const identity = JSON.stringify([file?.split('/').at(-1), spec.title, test.projectName]);
        requireValue(!cases.has(identity), `Duplicate browser case/project: ${identity}`);
        cases.add(identity);
        tests++;
        requireValue(
          test.expectedStatus === 'passed' &&
            test.status === 'expected' &&
            test.results.length === 1 &&
            test.results[0].status === 'passed',
          `Browser case missing, skipped, retried or failed: ${spec.title}`,
        );
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  requireValue(Array.isArray(value.suites) && (value.errors ?? []).length === 0, 'Invalid browser report');
  for (const suite of value.suites) visit(suite);
  requireValue(
    requiredCases.every((identity) => cases.has(identity)),
    `Missing mandatory browser case/project inventory: ${surface}`,
  );
  requireValue(tests > 0, 'Empty browser execution cannot pass');
  requireValue(
    requiredFiles.every((required) => [...files].some((file) => file.endsWith(required))),
    'Missing mandatory browser file inventory',
  );
  return tests;
}

export function validateMeasurementDiagnostics(value) {
  requireValue(
    value?.methodVersion === 'FA-V3' && ['pass', 'fail', 'inconclusive'].includes(value.verdict),
    'Missing original measurement verdict',
  );
  requireValue(Array.isArray(value.checks) && value.checks.length > 0, 'Missing measurement inventory');
  requireValue(
    value.subprocessFailed !== true && value.executionFailure == null,
    'Measurement runtime collection failed',
  );
  for (const check of value.checks) {
    requireValue(['pass', 'fail', 'inconclusive'].includes(check.verdict), 'Unknown measurement verdict');
    const numeric =
      typeof check.metric === 'string' &&
      ['within-budget', 'absolute-budget', 'relative-band', 'decision-boundary'].includes(check.reason);
    requireValue(
      numeric || check.verdict === 'pass',
      'Measurement quality/authentication/correctness failed or inconclusive',
    );
    if (numeric)
      requireValue(
        Array.isArray(check.range) &&
          check.range.length === 2 &&
          check.range.every((number) => Number.isFinite(number) && number >= 0),
        'Missing or invalid observed metric range',
      );
    if (check.metric === 'errorRate' && check.framework === 'fluo') {
      requireValue(
        check.verdict === 'pass' && Array.isArray(check.range) && check.range.every((rate) => rate === 0),
        'Fluo measured/warmup error rate must remain zero',
      );
    }
  }
  return { originalVerdict: value.verdict, numericBlocking: false };
}

export function validateMeasurementInventory(value, rawFiles) {
  const profiles = ['desktop-native', 'desktop-matched-cache', 'tablet-native', 'tablet-matched-cache'];
  const frameworks = ['fluo', 'next', 'react-router', 'tanstack-start'];
  requireValue(
    Array.isArray(value.receipts) && value.receipts.length === profiles.length,
    'Missing original four-profile receipts',
  );
  for (const profile of profiles) {
    const receipts = value.receipts.filter((receipt) => receipt.profile === profile);
    requireValue(receipts.length === 1, 'Missing/duplicate measurement profile');
    const envelope = receipts[0];
    const receipt =
      typeof envelope.path === 'string' && !Array.isArray(envelope.runs)
        ? (() => {
            const file = rawFiles.get(envelope.path);
            requireValue(file, 'Missing original full profile receipt');
            requireValue(envelope.measuredRuns === 20 && envelope.warmups === 8, 'Incomplete server sample inventory');
            const receipt = JSON.parse(file.bytes);
            requireValue(
              receipt.profile === envelope.profile && receipt.methodBinding?.sha256 === envelope.methodBinding?.sha256,
              'Profile receipt binding mismatch',
            );
            requireValue(
              typeof envelope.socketTrace === 'string' &&
                rawFiles.has(resolve(dirname(envelope.path), envelope.socketTrace)),
              'Missing original server socket trace',
            );
            return receipt;
          })()
        : envelope;
    requireValue(
      receipt.methodVersion === 'FA-V3' &&
        receipt.measurementPurpose === 'integrated' &&
        receipt.isolatedRepresentative === true &&
        /^[a-f0-9]{40}$/u.test(receipt.provenance?.commit),
      'Unauthenticated original measurement source/method/environment',
    );
    requireValue(receipt.provenance.commit === value.provenance?.commit, 'Original profile source head mismatch');
    for (const binding of [
      receipt.methodBinding,
      receipt.environmentBinding,
      ...(receipt.developmentMethodBinding
        ? [receipt.developmentMethodBinding, receipt.developmentEnvironmentBinding]
        : []),
    ]) {
      const raw = rawFiles.get(binding?.path);
      requireValue(raw && raw.sha256 === binding.sha256, 'Missing or mismatched original method/environment artifact');
    }
    requireValue(
      Array.isArray(receipt.runs) &&
        receipt.runs.length === 20 &&
        Array.isArray(receipt.warmups) &&
        receipt.warmups.length === 8,
      'Missing measured/warmup inventory',
    );
    for (const framework of frameworks) {
      requireValue(
        receipt.runs.filter((run) => run.framework === framework).length === 5 &&
          receipt.warmups.filter((run) => run.framework === framework).length === 2,
        'Incomplete pinned peer/repetition inventory',
      );
      if (receipt.developmentMethodBinding)
        requireValue(
          Array.isArray(receipt.developmentWarmups) &&
            receipt.developmentWarmups.filter((run) => run.framework === framework).length === 2,
          'Incomplete development warmup inventory',
        );
    }
    for (const phase of [[...receipt.runs, ...receipt.warmups], receipt.developmentWarmups ?? []]) {
      const identities = new Set();
      for (const run of phase) {
        const identity = JSON.stringify([run.framework, run.runId]);
        requireValue(!identities.has(identity), 'Duplicate measurement sample identity');
        identities.add(identity);
      }
    }
    const samples = [...receipt.runs, ...receipt.warmups, ...(receipt.developmentWarmups ?? [])];
    const traceLocators = new Set();
    for (const run of samples) {
      requireValue(!traceLocators.has(run.trace), 'Reused measurement trace locator');
      traceLocators.add(run.trace);
    }
    for (const run of samples) {
      requireValue(
        run.profile === receipt.profile &&
          run.mode === receipt.mode &&
          frameworks.includes(run.framework) &&
          run.correctness === 'pass' &&
          (run.qualityFailures ?? []).length === 0 &&
          run.metrics &&
          Object.keys(run.metrics).length > 0 &&
          Object.values(run.metrics).every((number) => Number.isFinite(number) && number >= 0) &&
          (run.framework !== 'fluo' ||
            run.metrics?.errorRate === 0 ||
            (receipt.developmentWarmups?.includes(run) && run.metrics.errorRate === undefined)),
        'Measurement correctness/quality/zero-error failure',
      );
      const raw = rawFiles.get(run.trace);
      requireValue(raw, 'Missing original raw sample trace');
      const trace = JSON.parse(raw.bytes);
      requireValue(
        trace.profile === run.profile &&
          trace.mode === run.mode &&
          trace.framework === run.framework &&
          trace.runId === run.runId,
        'Raw sample identity mismatch',
      );
      requireValue(
        (trace.qualityFailures ?? []).length === 0 &&
          trace.correctness !== 'fail' &&
          trace.correctness !== 'inconclusive',
        'Raw quality failure or inconclusive correctness',
      );
      if (Array.isArray(trace.sourceTraces))
        requireValue(
          trace.correctness?.production === 'pass' && trace.correctness?.development === 'pass',
          'Raw composite phase correctness failure or inconclusive',
        );
      if (trace.sourceTraces !== undefined) {
        requireValue(
          Array.isArray(trace.sourceTraces) && trace.sourceTraces.length === 2,
          'Composite source phase inventory must contain production and development',
        );
        requireValue(
          trace.methodVersion === receipt.methodVersion &&
            trace.measurementPurpose === 'integrated' &&
            trace.measurementKind === 'production' &&
            trace.isolatedRepresentative === true &&
            isDeepStrictEqual(trace.methodBinding, receipt.methodBinding) &&
            isDeepStrictEqual(trace.environmentBinding, receipt.environmentBinding) &&
            isDeepStrictEqual(trace.environmentPairRelation, receipt.environmentPairRelation) &&
            Array.isArray(trace.sourceMethodBindings) &&
            trace.sourceMethodBindings.length === 2 &&
            Array.isArray(trace.sourceEnvironmentBindings) &&
            trace.sourceEnvironmentBindings.length === 2 &&
            Array.isArray(trace.sourceEnvironmentPairRelations) &&
            trace.sourceEnvironmentPairRelations.length === 2,
          'Composite source phase binding inventory mismatch',
        );
      } else {
        const development = receipt.developmentWarmups?.includes(run) === true;
        const method = development ? receipt.developmentMethodBinding : receipt.methodBinding;
        const environment = development ? receipt.developmentEnvironmentBinding : receipt.environmentBinding;
        const relation = development ? receipt.developmentEnvironmentPairRelation : receipt.environmentPairRelation;
        requireValue(
          method &&
            environment &&
            trace.methodVersion === receipt.methodVersion &&
            trace.measurementPurpose === (development ? 'timing' : 'integrated') &&
            trace.measurementKind === (development ? 'development' : 'production') &&
            trace.isolatedRepresentative === true &&
            isDeepStrictEqual(trace.methodBinding, method) &&
            isDeepStrictEqual(trace.environmentBinding, environment) &&
            isDeepStrictEqual(trace.environmentPairRelation, relation) &&
            method.methodVersion === receipt.methodVersion &&
            method.measurementPurpose === trace.measurementPurpose &&
            method.measurementKind === trace.measurementKind &&
            method.pairId === receipt.methodBinding.pairId &&
            method.pairPhase === receipt.methodBinding.pairPhase &&
            method.productSha256 === receipt.methodBinding.productSha256 &&
            (!development || method.executionId !== receipt.methodBinding.executionId),
          'Direct source phase binding mismatch',
        );
      }
      const sources = Array.isArray(trace.sourceTraces)
        ? trace.sourceTraces.map((path, index) => {
            requireValue(!traceLocators.has(path), 'Reused measurement trace locator');
            traceLocators.add(path);
            const file = rawFiles.get(path);
            requireValue(file, 'Missing original source trace');
            const source = JSON.parse(file.bytes);
            requireValue(
              source.profile === run.profile &&
                source.mode === run.mode &&
                source.framework === run.framework &&
                source.runId === run.runId,
              'Original source trace identity mismatch',
            );
            const method = index === 0 ? receipt.methodBinding : receipt.developmentMethodBinding;
            const environment = index === 0 ? receipt.environmentBinding : receipt.developmentEnvironmentBinding;
            const relation = index === 0 ? receipt.environmentPairRelation : receipt.developmentEnvironmentPairRelation;
            requireValue(
              method &&
                environment &&
                source.methodVersion === receipt.methodVersion &&
                source.measurementPurpose === (index === 0 ? 'integrated' : 'timing') &&
                source.measurementKind === (index === 0 ? 'production' : 'development') &&
                source.isolatedRepresentative === true &&
                isDeepStrictEqual(source.methodBinding, method) &&
                isDeepStrictEqual(trace.sourceMethodBindings[index], method) &&
                isDeepStrictEqual(source.environmentBinding, environment) &&
                isDeepStrictEqual(trace.sourceEnvironmentBindings[index], environment) &&
                isDeepStrictEqual(source.environmentPairRelation, relation) &&
                isDeepStrictEqual(trace.sourceEnvironmentPairRelations[index] ?? undefined, relation) &&
                method.methodVersion === receipt.methodVersion &&
                method.measurementPurpose === source.measurementPurpose &&
                method.measurementKind === source.measurementKind &&
                method.pairId === receipt.methodBinding.pairId &&
                method.pairPhase === receipt.methodBinding.pairPhase &&
                method.productSha256 === receipt.methodBinding.productSha256 &&
                (index === 0 || method.executionId !== receipt.methodBinding.executionId),
              'Composite source phase binding mismatch',
            );
            return source;
          })
        : [trace];
      for (const source of sources)
        requireValue(
          (source.qualityFailures ?? []).length === 0 &&
            (source.correctness === 'pass' ||
              (source.correctness?.pass === true &&
                Array.isArray(source.correctness.steps) &&
                source.correctness.steps.every((step) => step.pass === true))),
          'Original source trace quality/correctness failure or inconclusive',
        );
      requireValue(
        JSON.stringify(Object.assign({}, ...sources.map((source) => source.metrics))) === JSON.stringify(run.metrics),
        'Raw sample metrics do not match immutable receipt',
      );
    }
    // Replay the original producer's content identities and planner synchronously
    // over already authenticated archive bytes; original locators need not exist
    // on this host, and historical provenance must not become the product HEAD.
    const configurations = new Map();
    for (const development of [false, ...(receipt.developmentMethodBinding ? [true] : [])]) {
      const binding = development ? receipt.developmentMethodBinding : receipt.methodBinding;
      const method = JSON.parse(rawFiles.get(binding.path).bytes);
      const config = method.configuration;
      requireValue(config && typeof config === 'object', 'Original method configuration missing');
      try {
        assertMethodConfig(config);
      } catch (error) {
        throw new TypeError(`Original method configuration invalid: ${error.message}`);
      }
      const {
        measurementPurpose,
        nativeLifetime,
        provenance,
        serverPids,
        environmentBinding,
        isolatedRepresentative,
        ...stimuli
      } = config;
      requireValue(
        [
          'methodVersion',
          'measurementPurpose',
          'measurementKind',
          'pairId',
          'pairPhase',
          'executionId',
          'configSha256',
          'stimuliSha256',
          'productSha256',
          'baselineSha256',
          'productionDescriptorSha256',
        ].every((key) => binding[key] === method[key]) &&
          method.methodVersion === config.methodVersion &&
          method.measurementKind === config.measurementKind &&
          method.measurementPurpose === measurementPurpose &&
          method.pairId === config.pairId &&
          method.pairPhase === config.pairPhase &&
          typeof method.executionId === 'string' &&
          method.executionId.length > 0 &&
          method.configSha256 === hashObject(config) &&
          method.stimuliSha256 === hashObject(stimuli) &&
          provenance &&
          method.productSha256 === hashObject(provenance) &&
          /^[a-f0-9]{64}$/u.test(method.baselineSha256) &&
          method.baselineSha256 === provenance.baselineSha256 &&
          method.productionDescriptorSha256 ===
            hashObject({
              journeys: config.journeys,
              interactions: config.interactions,
              throughput: config.throughput,
            }) &&
          config.profile === receipt.profile &&
          config.mode === receipt.mode &&
          config.measurementKind === (development ? 'development' : 'production') &&
          isDeepStrictEqual(provenance, receipt.provenance),
        'Original method configuration/product identity mismatch',
      );
      const environment = development ? receipt.developmentEnvironmentBinding : receipt.environmentBinding;
      const record = JSON.parse(rawFiles.get(environment.path).bytes);
      requireValue(
        record.schemaVersion === 1 &&
          record.method === 'isolated-linux-representative-v1' &&
          record.method === environment.method &&
          record.invocation?.invocationId === environment.invocationId &&
          record.identity &&
          record.identitySha256 === environment.identitySha256 &&
          hashObject(record.identity) === environment.identitySha256 &&
          record.configuration &&
          record.configurationEvidence &&
          record.configSha256 === environment.configSha256 &&
          hashObject(record.configuration) === environment.configSha256 &&
          environmentConfigIdentity({ ...record.configurationEvidence, provenance: record.provenance }) ===
            environment.configSha256 &&
          environmentConfigIdentity(config) === environment.configSha256,
        'Original environment configuration/identity mismatch',
      );
      requireValue(isDeepStrictEqual(record.provenance, provenance), 'Original environment provenance mismatch');
      configurations.set(development ? 'development' : 'production', config);
    }
    const inventoryKeys = ['profile', 'mode', 'framework', 'runId', 'warmup', 'cycle', 'slot'];
    for (const [name, runs, phase, warmup] of [
      ['measured', receipt.runs, 'production', false],
      ['warmup', receipt.warmups, 'production', true],
      ...(receipt.developmentMethodBinding
        ? [['development warmup', receipt.developmentWarmups, 'development', true]]
        : []),
    ]) {
      const config = configurations.get(phase);
      const plan = planMeasurements(config).filter((item) => item.warmup === warmup);
      requireValue(
        runs.length === plan.length &&
          runs.every(
            (run, index) =>
              inventoryKeys.every((key) => run[key] === plan[index][key]) && run.warmupRuns === config.warmupRuns,
          ),
        `Frozen ${name} inventory mismatch`,
      );
      for (const [index, run] of runs.entries()) {
        const trace = JSON.parse(rawFiles.get(run.trace).bytes);
        const records = [{ trace, phase: trace.sourceTraces ? 'production' : phase }];
        if (trace.sourceTraces)
          records.push(
            ...trace.sourceTraces.map((path, index) => ({
              trace: JSON.parse(rawFiles.get(path).bytes),
              phase: index === 0 ? 'production' : 'development',
            })),
          );
        for (const { trace: raw, phase: sourcePhase } of records) {
          const original = configurations.get(sourcePhase);
          const item = planMeasurements(original).find(
            (entry) => entry.runId === plan[index].runId && entry.framework === plan[index].framework,
          );
          requireValue(
            item &&
              inventoryKeys.every((key) => raw[key] === item[key]) &&
              (raw.sourceTraces || (raw.device === item.device && raw.url === item.url)),
            'Frozen raw inventory mismatch',
          );
          requireValue(
            isDeepStrictEqual(raw.provenance, original.provenance),
            'Original raw source provenance mismatch',
          );
        }
      }
    }
  }
}

export async function reliabilityRun(root, reference, head) {
  const file = artifact(root, reference);
  const receipt = JSON.parse(file.bytes);
  requireValue(
    receipt.version === 1 && receipt.issue === 3886 && receipt.head === head,
    'Reliability source/head mismatch',
  );
  requireValue(
    receipt.status === 'passed' &&
      receipt.firstFailure === null &&
      engines.includes(receipt.engine) &&
      receipt.surface === 'official-example-production',
    'Reliability failed, incomplete or wrong surface',
  );
  requireValue(receipt.eventTrace === 'events.jsonl', 'Missing terminal raw trace');
  const trace = artifact(root, reference.trace);
  requireValue(resolve(dirname(file.path), receipt.eventTrace) === trace.path, 'Trace does not belong to receipt');
  const input = createReadStream(trace.path);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let starts = 0;
  let settled = 0;
  let warmupIndex = 0;
  let measuredCheckpoints = 0;
  let terminals = 0;
  let acknowledgements = 0;
  let awaitingAck;
  let resourceId;
  let baseline;
  let last;
  const observedFaults = new Set();
  try {
    for await (const line of lines) {
      const event = JSON.parse(line);
      requireValue(
        event.seed === receipt.seed && Number.isSafeInteger(event.index),
        'Reliability trace seed/index mismatch',
      );
      requireValue(!['first-failure', 'pageerror'].includes(event.phase), 'Failure in passed reliability trace');
      if (event.phase === 'start') {
        starts++;
        requireValue(
          event.detail.head === head && event.detail.engine === receipt.engine,
          'Trace source/head mismatch',
        );
      }
      if (event.phase === 'action-start')
        requireValue(awaitingAck === undefined, 'Missing settled action acknowledgement');
      if (event.phase === 'action-settled') {
        requireValue(awaitingAck === undefined && event.index === settled, 'Incomplete action/ack sequence');
        awaitingAck = ++settled;
      }
      if (event.phase === 'workload-complete') terminals++;
      if (event.phase === 'resource-ack') {
        acknowledgements++;
        resourceId ??= event.detail.id;
        requireValue(
          event.detail.id === resourceId &&
            event.detail.sequence === acknowledgements &&
            event.detail.acknowledgement === `${resourceId}:${acknowledgements}:ack`,
          'Missing actual resource operation/ack identity',
        );
        if (awaitingAck !== undefined) {
          requireValue(event.index === awaitingAck, 'Wrong settled action acknowledgement');
          awaitingAck = undefined;
        }
      }
      if (event.phase === 'fault-schedule') observedFaults.add(event.detail.fault);
      if (event.phase === 'measurement') {
        if (event.detail.warmup === true) warmupIndex = event.index;
        else {
          requireValue(event.detail.warmup === false, 'Missing measurement/warmup classification');
          measuredCheckpoints++;
        }
        const { live, server, harness } = event.detail;
        requireValue(
          live?.actualInstanceRetained === true &&
            live.mounts === 1 &&
            live.cleanups === 0 &&
            live.ports === 2 &&
            live.unhandled === 0 &&
            live.pendingInteractions === 0 &&
            live.harnessObservers === 0 &&
            live.pendingNavigation === false &&
            server?.requestScopes === 0 &&
            server.cleanupSubscriptions === 0 &&
            harness?.activeRequestReferences === 0,
          'Failed quiescent correctness/lifecycle/cleanup checkpoint',
        );
        requireValue(
          ['globalListeners', 'sockets', 'interactionOwners'].every(
            (key) => Number.isSafeInteger(live[key]) && live[key] >= 0,
          ),
          'Missing live owner inventory',
        );
        if (event.detail.warmup === false) {
          baseline ??= live;
          requireValue(
            ['document', 'id', 'globalListeners', 'sockets', 'interactionOwners'].every(
              (key) => live[key] === baseline[key],
            ),
            'Unbounded live resource owners',
          );
        }
      }
      last = event;
    }
  } finally {
    lines.close();
    input.destroy();
  }
  requireValue(
    starts === 1 && terminals === 1 && last?.phase === 'workload-complete' && measuredCheckpoints > 0,
    'Missing start or truncated terminal trace',
  );
  requireValue(
    settled === receipt.actionCount &&
      last.detail.index === receipt.actionCount &&
      receipt.measuredActionCount === settled - warmupIndex &&
      receipt.measuredActionCount >= 1000,
    'Incomplete or inflated measured workload',
  );
  requireValue(
    awaitingAck === undefined && acknowledgements >= settled + 1,
    'Incomplete actual resource acknowledgements',
  );
  requireValue(
    last.detail.elapsedMs === receipt.elapsedMs &&
      Number.isFinite(receipt.elapsedMs) &&
      receipt.elapsedMs > 0 &&
      faults.every((fault) => observedFaults.has(fault)),
    'Duration mismatch or incomplete fault inventory',
  );
  return receipt;
}

export function validateReliabilityInventory(correctness, soak) {
  requireValue(
    Array.isArray(correctness) &&
      correctness.length === 3 &&
      engines.every(
        (engine) => correctness.filter((run) => run.engine === engine && run.kind === 'correctness').length === 1,
      ),
    'Duplicate or missing correctness engine',
  );
  requireValue(
    soak?.kind === 'soak' && soak.engine === 'chromium' && soak.elapsedMs >= 3600000,
    'Fresh one-hour Chromium terminal soak required',
  );
}

const timestamp = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function localCheckBinding(review, acceptedAt) {
  requireValue(review?.verdict === 'pass' && timestamp(acceptedAt), 'local CI requires a recorded passing review');
  return {
    preflightSha256: review.preflight_sha256,
    reviewSha256: contractDigest({ review, acceptedAt }),
    reviewAcceptedAt: acceptedAt,
  };
}

// The product receipt requires an explicit operator assertion, not a substitute for remote CI.
function isValidLocalCiWaiver(fact, { headSha, laneId, issue, contractSha256, binding }) {
  const exactKeys = (value, keys) =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key));
  const digest = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
  if (
    !binding ||
    !exactKeys(fact, ['head', 'accepted_at', 'value']) ||
    typeof fact.head !== 'string' ||
    !/^[0-9a-f]{40}$/u.test(fact.head) ||
    fact.head !== headSha ||
    !timestamp(fact.accepted_at)
  ) {
    return false;
  }
  const value = fact.value;
  if (
    !exactKeys(value, [
      'laneId',
      'issue',
      'status',
      'scope',
      'preflightSha256',
      'reviewSha256',
      'reviewAcceptedAt',
      'authority',
      'evidence',
    ]) ||
    typeof value.laneId !== 'string' ||
    !value.laneId.trim() ||
    value.laneId !== laneId ||
    !Number.isSafeInteger(value.issue) ||
    value.issue < 1 ||
    value.issue !== issue ||
    value.status !== 'waived' ||
    value.scope !== 'full-local-ci' ||
    value.authority !== 'explicit-operator-instruction' ||
    !digest(value.preflightSha256) ||
    value.preflightSha256 !== binding.preflightSha256 ||
    !digest(value.reviewSha256) ||
    value.reviewSha256 !== binding.reviewSha256 ||
    !timestamp(value.reviewAcceptedAt) ||
    value.reviewAcceptedAt !== binding.reviewAcceptedAt
  ) {
    return false;
  }
  const evidence = value.evidence;
  return (
    exactKeys(evidence, ['kind', 'contractSha256', 'criteria']) &&
    evidence.kind === 'accepted-preflight' &&
    digest(evidence.contractSha256) &&
    evidence.contractSha256 === contractSha256 &&
    Array.isArray(evidence.criteria) &&
    evidence.criteria.length > 0 &&
    evidence.criteria.every(
      (criterion) => typeof criterion === 'string' && criterion.trim().length > 0 && criterion === criterion.trim(),
    ) &&
    new Set(evidence.criteria).size === evidence.criteria.length
  );
}

export function externalEvidence(root, receipt, head) {
  requireValue(receipt.external && typeof receipt.external.laneId === 'string', 'Missing lead-owned external proof');
  const policy = JSON.parse(artifact(root, receipt.external.policy).bytes);
  requireValue(
    policy.active_axes?.length === 3 &&
      ['contract', 'code', 'verification'].every((axis) => policy.active_axes.includes(axis)),
    'All three exact-head review axes are required',
  );
  const review = JSON.parse(artifact(root, receipt.external.review).bytes);
  requireValue(review.head === head && typeof review.accepted_at === 'string', 'Missing recorded exact-head review');
  const validated = validateReviewFact(review.value, head, policy);
  requireValue(validated.verdict === 'pass', 'Exact-head independent review did not PASS');
  const waiver = JSON.parse(artifact(root, receipt.external.localCiWaiver).bytes);
  const binding = localCheckBinding(validated, review.accepted_at);
  requireValue(
    isValidLocalCiWaiver(waiver, {
      headSha: head,
      laneId: receipt.external.laneId,
      issue: 3879,
      contractSha256: receipt.preflightSha256,
      binding,
    }),
    'Invalid canonical local-ci-waiver',
  );
  const remote = JSON.parse(artifact(root, receipt.external.remoteCi).bytes);
  requireValue(
    remote.run?.head_sha === head &&
      remote.run.status === 'completed' &&
      remote.run.path === '.github/workflows/ci.yml' &&
      remote.run.conclusion === 'success' &&
      Array.isArray(remote.jobs?.jobs) &&
      remote.jobs.jobs.length > 0 &&
      remote.jobs.jobs.every((job) => job.status === 'completed' && ['success', 'skipped'].includes(job.conclusion)),
    'Missing or failed exact-head full GitHub CI',
  );
  requireValue(
    [
      'Verify',
      'Primary build / build',
      'Verify task (react-product) / react-product',
      'Verify task (starters) / starters',
    ].every((name) => remote.jobs.jobs.some((job) => job.name === name && job.conclusion === 'success')),
    'Full canonical CI and product domain jobs are required',
  );
  requireValue(
    Array.isArray(receipt.external.ciDomains) && receipt.external.ciDomains.length === 2,
    'Missing actual CI product receipt artifacts',
  );
  const domains = receipt.external.ciDomains.map((reference) => {
    const file = artifact(root, reference);
    const domain = JSON.parse(file.bytes);
    domainEvidence(dirname(file.path), domain, head, receipt.source.tree);
    return domain.domain;
  });
  requireValue(
    ['tooling', 'starters'].every((name) => domains.filter((domain) => domain === name).length === 1),
    'Duplicate or missing CI evidence domain',
  );
}

/** Consumes local proofs without asserting lead-owned reviews or remote CI have run. */
export async function consumeProduct(matrix, receipt, outputRoot, expectedHead, expectedTree) {
  const root = realpathSync(outputRoot);
  requireValue(matrix?.version === 1 && matrix.issue === 3879 && Array.isArray(matrix.rows), 'Invalid product matrix');
  requireValue(
    matrix.rows.length === requiredRows.length &&
      requiredRows.every((id) => matrix.rows.filter((row) => row.id === id).length === 1),
    'Missing/duplicate/unknown mandatory row',
  );
  requireValue(
    matrix.numericPolicy === 'disclosed-nonblocking-numeric-diagnostics' &&
      matrix.soakProfile === 'lane-3886-one-hour' &&
      matrix.scheduledSoakMs === 7200000 &&
      matrix.physicalDevices === 'deferred-to-3906',
    'Product policy mismatch',
  );
  const canonical = JSON.parse(
    readFileSync(resolve(sourceRoot, 'integration-apps/react-vite-ssr/tests/product-acceptance-matrix.json')),
  );
  const configuration = (value) =>
    value.rows.map((row) =>
      Object.fromEntries(
        ['id', 'implementation', 'source', 'tests', 'prerequisites', 'surfaces', 'checks', 'receipt']
          .filter((key) => row[key] !== undefined)
          .map((key) => [key, row[key]]),
      ),
    );
  requireValue(
    isDeepStrictEqual(configuration(matrix), configuration(canonical)),
    'Product canonical matrix configuration mismatch',
  );
  requireValue(
    receipt?.version === 1 &&
      receipt.issue === 3879 &&
      receipt.head === expectedHead &&
      /^[a-f0-9]{40}$/u.test(expectedHead) &&
      receipt.source?.head === expectedHead &&
      receipt.source.clean === true &&
      /^[a-f0-9]{40}$/u.test(expectedTree) &&
      receipt.source.tree === expectedTree &&
      /^[a-f0-9]{64}$/u.test(receipt.preflightSha256),
    'Wrong current clean source/head binding',
  );
  requireValue(['local', 'final'].includes(receipt.stage), 'Unknown evidence stage');
  if (receipt.stage === 'final') externalEvidence(root, receipt, expectedHead);
  requireValue(
    receipt.matrixSha256 === sha(Buffer.from(`${JSON.stringify(matrix, null, 2)}\n`)),
    'Matrix identity mismatch',
  );
  requireValue(Array.isArray(receipt.rows), 'Missing executions/rows');
  const checks = executions(root, receipt.checks, expectedHead);
  const rows = [];
  for (const row of matrix.rows) {
    requireValue(
      [
        'shipped-composition',
        'product-fixture',
        'shipped-harness',
        'shipped-projection',
        'historical-authenticated-diagnostics',
        'product-documentation',
        'lead-owned-final-gate',
      ].includes(row.implementation),
      `Unimplemented mandatory row: ${row.id}`,
    );
    requireValue(
      ['owner', 'success', 'failure', 'cancellation'].every(
        (key) => typeof row[key] === 'string' && row[key].length > 0,
      ) &&
        ['source', 'tests', 'prerequisites', 'surfaces', 'checks'].every(
          (key) => Array.isArray(row[key]) && row[key].length > 0,
        ),
      `Incomplete matrix ownership/surface contract: ${row.id}`,
    );
    const result = receipt.rows.filter((item) => item.id === row.id);
    requireValue(result.length === 1, `Missing/duplicate executed row: ${row.id}`);
    if (row.receipt === 'external' && receipt.stage === 'local') {
      requireValue(result[0].verdict === 'lead-owned-pending', 'Missing external proof cannot PASS');
      rows.push({ id: row.id, implementation: row.implementation, executionVerdict: 'lead-owned-pending' });
      continue;
    }
    requireValue(
      result[0].verdict === 'passed' && row.checks.every((id) => checks.has(id)),
      `Missing/skip/failed row: ${row.id}`,
    );
    rows.push({ id: row.id, implementation: row.implementation, executionVerdict: 'passed' });
  }
  requireValue(receipt.rows.length === matrix.rows.length, 'Unknown executed row');
  requireValue(
    Array.isArray(receipt.reliability?.correctness) && receipt.reliability.correctness.length === 3,
    'Missing correctness engine inventory',
  );
  const correctness = await Promise.all(
    receipt.reliability.correctness.map((ref) => reliabilityRun(root, ref, expectedHead)),
  );
  const soak = await reliabilityRun(root, receipt.reliability.soak, expectedHead);
  validateReliabilityInventory(correctness, soak);
  requireValue(
    ['client', 'server'].every(
      (domain) =>
        receipt.measurements?.originalHeads?.[domain] !== expectedHead &&
        /^[a-f0-9]{40}$/u.test(receipt.measurements?.originalHeads?.[domain]),
    ) &&
      Array.isArray(receipt.measurements.references) &&
      receipt.measurements.references.length > 0 &&
      receipt.measurements.currentProductMeasurement === false &&
      typeof receipt.measurements.limits === 'string' &&
      receipt.measurements.limits.length > 0,
    'Unauthenticated or relabeled historical measurements',
  );
  const measurementKinds = new Set();
  const diagnostics = [];
  const rawFiles = new Map();
  const originalVerdicts = [];
  for (const reference of receipt.measurements.references) {
    const file = artifact(root, reference);
    measurementKinds.add(reference.kind);
    if (reference.originalPath) {
      requireValue(!rawFiles.has(reference.originalPath), 'Duplicate historical raw locator');
      rawFiles.set(reference.originalPath, { ...file, sha256: reference.sha256 });
    }
    if (reference.kind === 'before-verdict' || reference.kind === 'after-verdict') {
      const verdict = JSON.parse(file.bytes);
      requireValue(['client', 'server'].includes(reference.domain), 'Missing measurement domain');
      requireValue(
        verdict.pairPhase === (reference.kind === 'before-verdict' ? 'before' : 'after') &&
          verdict.provenance?.commit !== expectedHead &&
          (reference.kind !== 'after-verdict' ||
            verdict.provenance.commit === receipt.measurements.originalHeads[reference.domain]),
        'Relabeled original measurement head/phase',
      );
      originalVerdicts.push(verdict);
      diagnostics.push({ kind: reference.kind, domain: reference.domain, ...validateMeasurementDiagnostics(verdict) });
    }
  }
  requireValue(
    [
      'before-verdict',
      'after-verdict',
      'raw-inventory',
      'method',
      'baseline',
      'lockfile',
      'source',
      'quality-authentication',
    ].every((kind) => measurementKinds.has(kind)) &&
      ['client', 'server'].every((domain) =>
        ['before-verdict', 'after-verdict'].every(
          (kind) => diagnostics.filter((item) => item.domain === domain && item.kind === kind).length === 1,
        ),
      ),
    'Incomplete original measurement inventory',
  );
  for (const verdict of originalVerdicts) validateMeasurementInventory(verdict, rawFiles);
  requireValue(
    Array.isArray(receipt.measurements.seams) && receipt.measurements.seams.length > 0,
    'Missing historical source seam equivalence and limits',
  );
  for (const seam of receipt.measurements.seams) {
    requireValue(
      typeof seam.path === 'string' &&
        ['tooling/benchmarks/react-app-comparison/', 'packages/react/src/', 'packages/http/src/'].some((prefix) =>
          seam.path.startsWith(prefix),
        ) &&
        !seam.path.split('/').includes('..'),
      'Unknown historical seam source',
    );
    const old = artifact(root, seam.original);
    const current = sha(readFileSync(resolve(sourceRoot, seam.path)));
    requireValue(
      current === seam.currentSha256 && /^[a-f0-9]{40}$/u.test(seam.originalHead) && seam.originalHead !== expectedHead,
      'Historical seam source/head mismatch',
    );
    requireValue(
      seam.relation === (sha(old.bytes) === current ? 'unchanged' : 'changed') &&
        typeof seam.limits === 'string' &&
        seam.limits.length > 0,
      'Unproven or undisclosed historical seam equivalence',
    );
  }
  requireValue(
    receipt.measurements.quality === 'passed' &&
      receipt.measurements.authentication === 'passed' &&
      receipt.measurements.correctness === 'passed' &&
      receipt.measurements.cleanup === 'passed',
    'Measurement authentication/quality/correctness/cleanup is blocking',
  );
  return {
    version: 1,
    issue: 3879,
    head: expectedHead,
    status: receipt.stage === 'local' ? 'local-evidence-complete' : 'product-evidence-complete',
    rows,
    diagnostics,
    physicalDevices: 'deferred-to-3906',
    scheduledSoakMs: 7200000,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [matrixPath, receiptPath, outputRoot] = process.argv.slice(2);
  if (matrixPath === 'capture') {
    requireValue(
      receiptPath && outputRoot,
      'Usage: node tooling/ci/react-product-acceptance.mjs capture <tooling|starters|soak> <artifact-root>',
    );
    const result = await captureDomain(receiptPath, outputRoot);
    console.log(JSON.stringify({ domain: result.domain, head: result.head, status: result.status }));
  } else {
    requireValue(
      matrixPath && receiptPath && outputRoot,
      'Usage: node tooling/ci/react-product-acceptance.mjs <matrix.json> <receipt.json> <artifact-root>',
    );
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8' }).trim();
    requireValue(
      execFileSync('git', ['status', '--porcelain'], { cwd: sourceRoot, encoding: 'utf8' }).trim() === '',
      'Product receipt consumption requires clean committed source',
    );
    const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: sourceRoot, encoding: 'utf8' }).trim();
    const result = await consumeProduct(
      JSON.parse(readFileSync(matrixPath)),
      JSON.parse(readFileSync(receiptPath)),
      outputRoot,
      head,
      tree,
    );
    console.log(JSON.stringify(result, null, 2));
  }
}
