import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, matchesGlob, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Compare reports to committed discovery inputs, not to one another alone.
export function auditInventory(root, head, { paths, en, ko }) {
  if (!/^[0-9a-f]{40}$/u.test(head) || !Array.isArray(paths) || !paths.length || new Set(paths).size !== paths.length) {
    throw new TypeError('Expected a pinned commit and unique suite paths');
  }
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], { cwd: root, encoding: 'utf8' });
  if (git('rev-parse', '--verify', `${head}^{commit}`).trim() !== head) throw new Error('Expected commit identity');
  const files = new Set(git('ls-tree', '-rz', '--name-only', head).split('\0').filter(Boolean));
  const json = path => JSON.parse(git('show', `${head}:${path}`));
  const { testProjects } = json('tooling/ci/local-verification-manifest.json');
  const manifests = new Map();
  const inventory = paths.map(path => {
    if (!files.has(path)) throw new Error(`Suite not present at pinned commit: ${path}`);
    let owner = dirname(path);
    while (owner !== '.' && !files.has(`${owner}/package.json`)) owner = dirname(owner);
    if (!manifests.has(owner)) manifests.set(owner, json(owner === '.' ? 'package.json' : `${owner}/package.json`));
    const manifest = manifests.get(owner);
    const projects = Object.entries(testProjects).filter(([, project]) =>
      project.include.some(pattern => matchesGlob(path, pattern)) && !project.exclude.some(pattern => matchesGlob(path, pattern)))
      .map(([name]) => name).sort();
    return { path, owner, package: manifest.name, testScript: manifest.scripts?.test ?? null, projects };
  });
  const differences = [];
  for (const [locale, rows] of [['en', en], ['ko', ko]]) {
    if (en === undefined && ko === undefined) break;
    if (!Array.isArray(rows)) throw new TypeError(`Missing ${locale} audit rows`);
    const reported = new Map(rows.map(row => [row.path, row]));
    if (reported.size !== rows.length) throw new TypeError(`Duplicate ${locale} suite`);
    for (const item of inventory) {
      const row = reported.get(item.path);
      if (!row || row.owner !== item.owner || row.status !== 'reviewed' || !Array.isArray(row.projects)
        || JSON.stringify([...row.projects].sort()) !== JSON.stringify(item.projects)) differences.push({ locale, path: item.path });
      reported.delete(item.path);
    }
    for (const path of reported.keys()) differences.push({ locale, path });
  }
  return { head, inventory, differences, mode: en || ko ? 'comparison' : 'inventory-only' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = auditInventory(process.cwd(), process.argv[2], JSON.parse(readFileSync(0, 'utf8')));
  console.log(JSON.stringify(result));
  if (result.differences.length) process.exitCode = 1;
}
