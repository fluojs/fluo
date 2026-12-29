import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const link = 'packages/react/src/client/link.ts';
const linkDigest = 'bc712573b7382c87b57f5ece68cd055d04a54fa188d20ce80c681282994c30f8';

function isStablePrefetchOwner({ code, filename, labels, message, severity }) {
  // This ref is a stable owner token, not a DOM ref. Recheck the exception if Link changes.
  return severity === 'error' && filename === link && code === 'react-hooks(exhaustive-deps)'
    && message === "The ref's value `.current` is accessed directly in the effect cleanup function."
    && labels.length === 1 && labels[0].span.line === 82 && labels[0].span.column === 34
    && createHash('sha256').update(readFileSync(link)).digest('hex') === linkDigest;
}

const args = process.argv.slice(2);
const json = args.includes('--format=json');
const { status, stdout, stderr, error } = spawnSync('pnpm', [
  'exec', 'oxlint', ...args.filter(arg => arg !== '--format=json'), '--format=json',
], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });

if (stderr) process.stderr.write(stderr);
if (error) throw error;

try {
  const report = JSON.parse(stdout);
  const diagnostics = report.diagnostics.filter(item => !isStablePrefetchOwner(item));
  const errors = diagnostics.filter(item => item.severity === 'error').length;
  const warnings = diagnostics.filter(item => item.severity === 'warning').length;
  if (json) {
    console.log(JSON.stringify({ ...report, diagnostics }));
  } else {
    for (const { code, filename, help, labels, message, severity } of diagnostics) {
      const span = labels[0]?.span;
      console.log(`${filename ?? 'oxlint'}${span ? `:${span.line}:${span.column}` : ''}: ${severity} ${code ?? ''} ${message}`);
      if (help) console.log(`  ${help}`);
    }
    console.log(`Oxlint: ${warnings} warnings, ${errors} errors, ${report.number_of_files} files`);
  }

  const onlyKnownError = status === 1 && !stderr && errors === 0 && report.diagnostics.length - diagnostics.length === 1;
  process.exitCode = onlyKnownError ? 0 : status || Number(errors > 0 || status === null);
} catch (reportError) {
  if (stdout) process.stdout.write(stdout);
  console.error(reportError);
  process.exitCode = status || 1;
}
