import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

// Both locales reference one set of excerpts. The hashes are independent
// fixtures from the preserved import, not expectations computed from HEAD.
export function verifiedSourceFixture(
  owner: string,
  fixture: 'runtime' | 'shutdown' | 'disposal',
  readText = read,
): string {
  const path = `tooling/governance/fixtures/source-ranges/${fixture}.txt`;
  const document = readText(owner);
  if (!document.includes(`](../../${path})`)) throw new Error(`Missing ${path} in ${owner}`);
  const blocks = readText(path)
    .trimEnd()
    .split('\n')
    .map((line) => {
      const match = /^(packages\/(?:[\w-]+\/)+[\w.-]+):(\d+)-(\d+) (typescript|json) (\d+) ([a-f0-9]{64})$/u.exec(line);
      if (!match) throw new Error(`Invalid source range in ${path}: ${line}`);
      const [, sourcePath, start, end, language, dedent, digest] = match;
      const source = readText(sourcePath)
        .split('\n')
        .slice(Number(start) - 1, Number(end))
        .map((sourceLine) => sourceLine.slice(Number(dedent)))
        .join('\n');
      if (createHash('sha256').update(source).digest('hex') !== digest) {
        throw new Error(`Source excerpt drift: ${sourcePath}:${start}-${end}`);
      }
      return `\`path:${sourcePath}:${start}-${end}\`\n\`\`\`${language}\n${source}\n\`\`\``;
    });
  return `${document}\n${blocks.join('\n\n')}`;
}
