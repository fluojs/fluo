import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

function requireFile(condition, path) {
  if (!condition) throw new TypeError(`product artifact ownership: ${path}`);
}

// The recursive upload inventory describes retained bytes, not permission
// to add another execution. Derive each role from the validated command plan.
export function checkProductFiles(receipt, planned, { root, output, packed }) {
  const remaining = new Map(receipt.artifacts.map((file) => [file.path, file.sha256]));
  const json = (path) => JSON.parse(readFileSync(join(root, path)));
  const claim = (path) => {
    const digest = remaining.get(path);
    requireFile(remaining.delete(path), path);
    return digest;
  };
  const command = (label) => {
    for (const suffix of ['command-receipt.json', 'stdout.raw.log', 'stderr.raw.log', 'log'])
      claim(`${label}.${suffix}`);
  };
  const browser = (directory, path) => {
    claim(path);
    const status = `${directory}/.last-run.json`;
    if (remaining.has(status)) {
      claim(status);
      const last = json(status);
      requireFile(last.status === 'passed' && last.failedTests?.length === 0, status);
    }
    for (const name of remaining.keys()) {
      if (name.startsWith(`${directory}/`) && name.endsWith('.png')) claim(name);
    }
    if (directory === 'reliability-browser')
      reliability(json(path), { claim, remaining, root, output, head: receipt.head });
  };
  for (const { id, browserReport } of planned) {
    command(id);
    if (browserReport) browser(id, browserReport);
    if (id.endsWith('-build')) claim(`${id}-identity.json`);
  }
  if (packed) {
    const { attempt, authoring } = packed;
    const prefix = 'packed-product/';
    claim(`${prefix}pack-release-${attempt}.json`);
    command(`${prefix}packed-production-server-${attempt}`);
    claim(`${prefix}packed-production-config-${attempt}.mjs`);
    for (const entry of packed.commands) {
      const label = `${prefix}${entry.label}-${attempt}`;
      command(label);
      if (entry.env.PLAYWRIGHT_JSON_OUTPUT_NAME) browser(label, `${label}.json`);
      else requireFile(!entry.browserReport, label);
    }
    const asset = (name, path) => {
      requireFile(path === join(output, prefix, name), name);
      claim(prefix + name);
    };
    asset(`authored-projection-${attempt}.ts`, authoring.generatedArtifact);
    for (const [files, key, role, suffix] of [
      [packed.tarballs, 'name', '', '.tgz'],
      [packed.installedFiles, 'file', 'installed-', ''],
      [packed.installedTemplates, 'file', 'template-', ''],
      [authoring.files, 'path', 'authored-', ''],
    ]) {
      for (const file of files) asset(`${role}${file[key].replaceAll('/', '-')}-${attempt}${suffix}`, file.artifact);
    }
  }
  for (const path of packed
    ? ['.evidence-owner.json', 'packed-product/.evidence-owner.json']
    : ['.evidence-owner.json']) {
    if (!remaining.has(path)) continue;
    claim(path);
    const owner = json(path);
    requireFile(Object.keys(owner).length === 1 && /^[\da-f-]{36}$/u.test(owner.owner), path);
  }
  requireFile(!remaining.size, remaining.keys().next().value);
}

// A reliability run retains both the original pair and Playwright's copy.
// Match each engine to its own report instead of permitting arbitrary JSON
// under an output directory.
function reliability(report, { claim, remaining, root, output, head }) {
  const visit = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests) {
        const attachments = test.results[0].attachments ?? [];
        const copies = attachments.filter((item) => ['reliability-events', 'reliability-receipt'].includes(item.name));
        if (!copies.length) continue;
        const copy = (name) => {
          const matches = copies.filter((item) => item.name === name);
          requireFile(matches.length === 1, name);
          const path = relative(output, matches[0].path);
          requireFile(path.startsWith('reliability-browser/') && dirname(path).endsWith('/attachments'), path);
          return path;
        };
        const receipt = copy('reliability-receipt');
        const events = copy('reliability-events');
        const directory = dirname(dirname(receipt));
        const originals = [...remaining.keys()].filter(
          (path) => path.startsWith(`${directory}/reliability-`) && path.endsWith('/receipt.json'),
        );
        requireFile(originals.length === 1 && dirname(events) === dirname(receipt), receipt);
        requireFile(
          claim(receipt) === claim(originals[0]) &&
            claim(events) === claim(join(dirname(originals[0]), 'events.jsonl')),
          events,
        );
        const result = JSON.parse(readFileSync(join(root, receipt)));
        const first = JSON.parse(readFileSync(join(root, events), 'utf8').split('\n', 1)[0]);
        requireFile(
          result.head === head &&
            result.engine === test.projectName &&
            result.status === 'passed' &&
            result.firstFailure === null &&
            first.phase === 'start' &&
            first.detail.head === head &&
            first.detail.engine === result.engine,
          receipt,
        );
      }
    for (const child of suite.suites ?? []) visit(child);
  };
  visit(report);
}
