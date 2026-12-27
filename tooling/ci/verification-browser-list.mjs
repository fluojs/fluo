import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

// Playwright applies project grep and focus before notifying the run reporter.
// Collect independently, without loading the run config, starting its servers,
// or inheriting its CLI selectors. --list preserves siblings of focused tests.
export function listBrowserCases(root, projects, files) {
  if (!Array.isArray(files) || !files.length) return null;
  const directory = mkdtempSync(join(tmpdir(), 'fluo-list-'));
  try {
    const config = join(directory, 'playwright.config.cjs');
    const output = join(directory, 'selection.json');
    const options = {
      testDir: join(process.cwd(), 'tests'),
      projects: projects.map(name => ({ name })),
      reporter: [[import.meta.filename, { output, root }]],
    };
    const paths = files.map(file => `^${RegExp.escape(join(root, file))}$`);
    writeFileSync(config, `module.exports = ${JSON.stringify(options)};
      module.exports.testMatch = ${JSON.stringify(paths)}.map(pattern => new RegExp(pattern));`);
    const child = spawnSync(process.execPath, [process.argv[1], 'test', '--list', '--forbid-only', '--config', config], {
      env: { ...process.env, NODE_OPTIONS: undefined, PW_TEST_REPORTER: undefined, FLUO_TEST_OBSERVER: undefined },
      encoding: 'utf8', timeout: 30_000,
    });
    if (child.error || child.status !== 0 || child.signal) {
      process.stderr.write(`Playwright selection failed: ${child.error?.message ?? child.signal ?? child.stderr + child.stdout}\n`);
      return null;
    }
    return JSON.parse(readFileSync(output, 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export default class BrowserListReporter {
  constructor({ output, root }) {
    this.output = output;
    this.root = root;
  }

  onBegin(_config, suite) {
    const cases = suite.allTests().map(test => [
      relative(this.root, test.location.file), `:${test.id}`, test.title, test.parent.project().name,
    ]);
    writeFileSync(this.output, JSON.stringify(cases), { flag: 'wx' });
  }

  onError(error) {
    process.stderr.write(`${error.message}\n`);
  }
}
