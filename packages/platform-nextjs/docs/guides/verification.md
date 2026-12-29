# Development Verification

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./verification.ko.md)

From the repository root:

```bash
pnpm --filter '@fluojs/platform-nextjs...' build
pnpm --filter @fluojs/platform-nextjs typecheck
pnpm --filter @fluojs/platform-nextjs test
pnpm --filter @fluojs/platform-nextjs test:e2e
```

The unit suite includes shared Web portability checks and native Pages transport
regressions. The E2E suite stages package distribution files, builds a real
Next.js application through dev/build/start, and verifies both routers and client
store SSR over HTTP without source aliases. See the [fixture guide](../../e2e/README.md).
