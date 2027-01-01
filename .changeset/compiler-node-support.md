---
"@fluojs/cli": major
"@fluojs/platform-nextjs": major
"@fluojs/vite": major
---

Use `^24.11.0 || ^26.0.0` for the CLI, compiler tools, Next.js host, generated Node apps and local Workers tools. The CLI now diagnoses unsupported Node releases before loading commands.

Migration: Node.js 25 support is removed. Use Node.js ^24.11.0 || ^26.0.0.

Select 26.10.0 for development. Stable 24.x starting at 24.11.0 and stable 26.x starting at 26.0.0 are supported. Before installing, change local and CI pins and both build and deployment images. Update existing projects manually, refresh the lockfile, reinstall dependencies, rebuild and test before deploying. Keep `node24` output and Node 24 typings. Upgrade the Next.js adapter to 3.x with Runtime 4.x and compatible direct Fluo dependencies after publication. Native Bun and Workers deployments do not require Node.
