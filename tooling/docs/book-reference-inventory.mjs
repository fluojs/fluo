import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Migration audit, not a network dependency of normal framework verification.
const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const original = '984140aec8e1cab4d6c84da27bc2c8fa75a33d51';
const revision = git('rev-parse', '--verify', `${process.argv[2] ?? 'HEAD'}^{tree}`).trim();
const originalTree = git('rev-parse', `${original}^{tree}`).trim();
const manuscriptPaths = new Set(git('ls-tree', '-rz', '--name-only', original, '--', 'book/').split('\0').filter(Boolean));

function classify(file, line) {
  if (file === 'metrics.txt' || file === 'pr.diff') return 'historical-record';
  if (file.includes('book-reference-inventory') || file.includes('book-repository-migration')) return 'migration-evidence';
  if (file.startsWith('book/')) return 'preserved-manuscript';
  if (file.startsWith('.agents/')) return 'agent-guidance';
  if (file.startsWith('tooling/ci/') || file === 'tooling/governance/package-production-inputs.json') return 'ci-selection';
  if (file.includes('verify-book-series') || file.includes('docs-navigation-changes') ||
      file.includes('verify-docs-knowledge.test')) return 'manuscript-or-path-fixture';
  if (/\.(?:mjs|ts|json)$/u.test(file)) return 'framework-guard-or-regression';
  if (/^packages\/[^/]+\/README(?:\.ko)?\.md$/u.test(file)) return 'shipped-readme';
  if (/\]\([^)]*book\/|href=["'][^"']*book\//u.test(line)) return 'reader-link';
  return 'reader-or-evidence-path';
}

function inventory(tree) {
  const lines = git('grep', '-I', '-n', '-F', 'book/', tree, '--').trimEnd().split('\n');
  return lines.map((entry) => {
    const match = /^[0-9a-f]+:(.+?):(\d+):(.*)$/u.exec(entry);
    if (!match) throw new Error(`Unrecognized git grep record: ${entry}`);
    const [, file, lineNumber, text] = match;
    const paths = [...new Set([...text.matchAll(/\bbook\/[\w./-]+\.(?:md|json)(?:#[^\s)`"'>]+)?/gu)].map(([path]) => path))];
    return {
      file, line: Number(lineNumber), kind: classify(file, text),
      syntax: /href=["']/u.test(text) ? 'html' : /\]\(/u.test(text) ? 'markdown-link'
        : /readFileSync|readText\(|\bread\(/u.test(text) ? 'direct-read' : 'literal-or-pattern',
      oldMainUrl: text.includes('https://github.com/fluojs/fluo/blob/main/book/'), mentionsMainBook: text.includes('main/book/'),
      paths, canonicalBookUrls: paths.filter((path) => manuscriptPaths.has(path.split('#')[0]))
        .map((path) => `https://github.com/fluojs/fluo-books/blob/main/${path}`),
    };
  });
}

const baseline = inventory(originalTree);
const observed = revision === originalTree ? baseline : inventory(revision);
const counts = (rows) => ({
  matchingLines: rows.length,
  mainBookLines: rows.filter((row) => row.mentionsMainBook).length,
  oldMainUrls: rows.filter((row) => row.oldMainUrl).length,
  byKind: Object.fromEntries([...new Set(rows.map((row) => row.kind))].sort()
    .map((kind) => [kind, rows.filter((row) => row.kind === kind).length])),
});
console.log(JSON.stringify({
  source: original, sourceTree: originalTree, observedTree: revision, sourceFiles: manuscriptPaths.size,
  baseline: counts(baseline), observed: counts(observed), baselineRows: baseline, observedRows: observed,
}, null, 2));
