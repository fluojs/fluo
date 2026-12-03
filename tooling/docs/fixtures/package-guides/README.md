# Package guide evidence

Each `evidence.json` maps public package names to their guide and the framework
evidence behind it. `page` is relative to [fluo-docs](https://github.com/fluojs/fluo-docs);
`sources` and `tests` are relative to this repository. Run `pnpm docs:coverage-check`
here to validate package inventory, guide identity and evidence paths. The website
repository verifies the actual MDX frontmatter, guide coverage and navigation
against its pinned framework revision. Recorded commands describe the original
verification; they are not receipts for the current head.

The composition example's framework fixtures remain here. The test that reads
`src/main.ts` from `guides/package-composition.mdx` runs with the page in
`fluo-docs`: it compiles the actual snippet and expects TS2353 when
`shutdownRegistration` is changed to `registerShutdownSignals`.
[Migration CI run 46878746272](https://github.com/fluojs/fluo-docs/actions/runs/46878746272)
verified destination commit `3c4a7307f8dce433ab11ec2968dde67aa625d4ff`
against framework revision `984140aec8e1cab4d6c84da27bc2c8fa75a33d51`.
This is source and standalone-artifact evidence, not a public deployment.
