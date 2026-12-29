# 개발 검증

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./verification.md)

저장소 root에서 실행합니다.

```bash
pnpm --filter '@fluojs/platform-nextjs...' build
pnpm --filter @fluojs/platform-nextjs typecheck
pnpm --filter @fluojs/platform-nextjs test
pnpm --filter @fluojs/platform-nextjs test:e2e
```

Unit suite에는 공통 Web portability 검사와 native Pages transport 회귀
테스트가 포함됩니다. E2E suite는 package 배포 파일로 실제 Next.js application을
dev/build/start를 거쳐 source alias 없이 두 router와 client store SSR을
HTTP로 검증합니다. [Fixture 실행 안내](../../e2e/README.ko.md)를 참조하세요.
