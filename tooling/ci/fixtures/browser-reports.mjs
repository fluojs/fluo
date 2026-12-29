import { exampleCaseTitles, packedCaseTitles } from './browser-titles.mjs';
import { browserTime } from './clock.mjs';

const developmentOnlyCases = [
  'updates a React component and CSS over the app WebSocket without losing eligible state',
  'retains the document and worker through server restart and failed-bootstrap correction',
  'reloads a shared graph only after readiness and aligns SSR with the client',
  'rebuilds the installed dev process on watched env and Vite configuration saves',
];
export const productionOnlyCases = [
  'retains the approved shell after a mapped page import fails until explicit document exit',
];
export const browserFiles = {
  'ordinary-browser': [
    'client-delivery.spec.ts',
    'form-retention.spec.ts',
    'prefetch-boundaries.spec.ts',
    'prefetch-limits.spec.ts',
    'prefetch.spec.ts',
    'deployment-transition.spec.ts',
    'navigation-failure.spec.ts',
    'production-hydration.spec.ts',
    'shell-resource-readiness.spec.ts',
    'ssr-delivery.spec.ts',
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

export function reportFixture(id) {
  const timing = browserTime(id);
  const packed = id.startsWith('packed-');
  const titles =
    id === 'soak-browser'
      ? { 'long-session-soak.spec.ts': ['operates the seeded event-driven jukebox for the declared soak duration'] }
      : packed
        ? packedCaseTitles
        : exampleCaseTitles;
  const projects =
    id === 'reliability-browser'
      ? ['chromium', 'firefox', 'webkit']
      : id === 'soak-browser'
        ? ['chromium']
        : packed
          ? ['chrome']
          : [''];
  const report = {
    errors: [],
    suites: [
      {
        suites: browserFiles[id].map((file) => ({
          file,
          specs: titles[file]
            .filter(
              (title) =>
                !(id === 'packed-dev' && productionOnlyCases.includes(title)) &&
                !(id === 'packed-production' && developmentOnlyCases.includes(title)),
            )
            .map((title) => ({
              file,
              title,
              ok: true,
              id: JSON.stringify([file, title, projects[0]]),
              tests: projects.map((projectName) => ({
                projectId: projectName,
                projectName,
                expectedStatus: 'passed',
                status: 'expected',
                results: [{ status: 'passed', retry: 0, ...timing, duration: 0 }],
              })),
            })),
        })),
      },
    ],
  };
  const expected = report.suites[0].suites
    .flatMap((suite) => suite.specs)
    .reduce((count, spec) => count + spec.tests.length, 0);
  return { ...report, stats: { ...timing, expected, skipped: 0, unexpected: 0, flaky: 0 } };
}
