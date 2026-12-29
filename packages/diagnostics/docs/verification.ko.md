# Diagnostics 검증

[전체 주제](./README.ko.md)

<p><a href="./verification.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

[패키지 README](../README.ko.md)가 공개 API와 호환성 계약을 소유합니다. [선택적 import 마이그레이션](../../../docs/getting-started/migrate-diagnostics.ko.md)도 참조하세요.

## 실행 근거

실행 근거: [`src/contracts.test.ts`](../src/contracts.test.ts), [`src/portable-boundary.test.ts`](../src/portable-boundary.test.ts), [`../runtime/src/diagnostics-conformance.test.ts`](../../runtime/src/diagnostics-conformance.test.ts), [`../studio/src/contracts.test.ts`](../../studio/src/contracts.test.ts), [`../cli/src/cli.test.ts`](../../cli/src/cli.test.ts) 및 기능별 `src/status.test.ts`. Built dist를 설치한 isolated consumer 테스트는 diagnostics만으로 public import와 declaration을 확인합니다.

[CONTRIBUTING.ko.md](../../../CONTRIBUTING.ko.md)에 따라 workspace를 준비한 후 저장소 root에서 기존 검증 명령을 실행하세요.

```bash
pnpm --filter @fluojs/diagnostics build
pnpm exec vitest run packages/diagnostics/src packages/runtime/src/diagnostics-conformance.test.ts packages/studio/src/contracts.test.ts --maxWorkers=1
```

이 경로와 명령은 기존 근거를 가리키며 새로운 테스트 실행 결과를 나타내지 않습니다.
