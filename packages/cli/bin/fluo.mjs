#!/usr/bin/env node

// Report the CLI requirement before importing the compiler, even after a non-strict install.
const version = process.versions.node;
const match = /^(24|26)\.(0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u.exec(version);
if (!match || (match[1] === '24' && Number(match[2]) < 11)) {
  process.stderr.write(
    `fluo requires Node.js ^24.11.0 || ^26.0.0; found ${version}. Use Node.js 26.10.0 for development.\n`,
  );
  process.exitCode = 1;
} else {
  const { runCli } = await import('../dist/cli.js');
  process.exitCode = await runCli(process.argv.slice(2));
}
