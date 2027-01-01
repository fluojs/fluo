# fluo 문서 허브

작업에 맞는 API·지원 범위·동작 계약을 찾는 문서 지도입니다. 처음 앱을 실행하려면 [빠른 시작](../README.ko.md#빠른-시작)에서 시작하세요. 웹사이트 문서는 영문으로 제공하고, 저장소 문서는 EN/KO를 함께 유지합니다.

## 읽기 경로 선택

| 목적 | 시작할 문서 | 제공하는 내용 |
| --- | --- | --- |
| AI로 코드 작성·검토하기 | [AI 컨텍스트](./CONTEXT.ko.md) | 제약 확인 → [계약 참조 색인](./knowledge-index.json)과 아래 원본 책임 표·패키지 선택기 → 담당 계약 → 구현·테스트·실행 근거. |
| 첫 HTTP 기능을 짧게 확인하기 | [FluoBlog 실습](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/index.mdx) | 초기 라우트·DI·검증 경로의 실행 가능한 보조 과정. |
| 기존 앱에 기능 추가하기 | [작업별 가이드](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/guides/index.mdx) | 특정 작업의 방법과 기능 선택 기준이며 별도의 입문 과정은 아닙니다. |
| API나 지원 동작 확인하기 | [패키지 선택기](./reference/package-chooser.ko.md) | 패키지 README와 연결된 주제 문서, 공통 동작 계약. |
| 실행하거나 내 코드와 비교하기 | [예제](../integration-apps/README.ko.md) | 튜토리얼 단계별 코드를 포함한 실행 가능한 애플리케이션. |

색인은 문서 권위·부트스트랩·라이프사이클의 담당 EN/KO 문서와 소스·테스트 경로를 연결하는 작은 pilot 참조 색인입니다. 계약 본문을 대체하지 않으며 43개 패키지 전체 coverage나 문서 의미·동작 정확성의 증명이 아닙니다. 아직 색인에 없는 계약은 아래 원본 책임 표와 패키지 선택기로 찾으세요.

Deno 지원은 제거되었습니다(공개된 `@fluojs/platform-deno` 버전 전체가 deprecated이며 최종 릴리스는 `2.0.2`). 기존 Deno 앱은 [Deno 이전 가이드](./getting-started/migrate-from-deno.ko.md)로 옮기고, 새 앱의 호스트는 [런타임 지원 표](./reference/package-surface.ko.md)에서 선택하세요.

## 원본 책임

이 디렉터리는 fluo의 거버넌스 적용 저장소 문서를 담고 있습니다. 영문 전용 웹사이트 소스는 [fluo-docs](https://github.com/fluojs/fluo-docs)에 있습니다.

Docs는 AI가 사용하는 프레임워크의 규범적 계약 계층입니다. [문서 권위 정책](./contracts/documentation-authority.ko.md)은 원본 책임, 간결한 Markdown 계약 필드, 충돌 처리와 변경 순서를 정의합니다. 패키지 README에서 설치·공개 import·빠른 시작·핵심 API·필수 기본값과 제약을 먼저 확인하세요. `./docs/README.ko.md` 링크가 있으면 이 색인에서 세부 내용을 담당하는 주제 문서로 이동하세요.

| 주제 | 관리하는 원본 | 다른 문서의 역할 |
| --- | --- | --- |
| 초기 HTTP 실습 지침 | [튜토리얼 소스](https://github.com/fluojs/fluo-docs/tree/main/apps/docs/content/docs/tutorial) | 첫 라우트·DI·검증을 직접 확인하는 실습입니다. |
| 튜토리얼 단계별 동작 | `integration-apps/fluo-blog/` 소스와 테스트 | 같은 파일과 관찰 가능한 결과를 EN/KO 실습에서 설명합니다. |
| 패키지 API와 패키지별 제약 | `packages/*/docs/`의 해당 주제 문서 또는 분리하지 않은 계약의 `packages/*/README.md`와 각각의 한국어 문서 | 색인과 요약은 계약을 복제하지 않고 원본으로 연결합니다. |
| Persistence 커밋 후 작업 | [트랜잭션 문맥 계약](./architecture/transactions.ko.md#커밋-후-작업); API는 [Prisma](../packages/prisma/docs/guides/after-commit.ko.md), [Drizzle](../packages/drizzle/docs/guides/after-commit.ko.md), [Mongoose](../packages/mongoose/docs/guides/after-commit.ko.md) | 웹사이트는 cache invalidation과 실패 복구를 설명합니다. Redis commit tracking·DB+Redis 원자성·durable delivery를 추가 보장하지 않습니다. |
| 패키지를 아우르는 런타임·아키텍처 약속 | 해당 `docs/contracts/` 또는 `docs/architecture/` 문서 쌍 | 패키지 README는 적용 방법을 설명하며 계약을 다시 정의하지 않습니다. |
| 런타임 범위와 도구 지원 | `docs/reference/package-surface.ko.md`와 `toolchain-contract-matrix.ko.md` | 별도 목록을 관리하지 않고 기준 표로 연결합니다. |
| AI 문서 탐색 | `docs/CONTEXT.md`와 한국어 문서 | 담당 문서로 가는 안내이며 두 번째 튜토리얼이 아닙니다. |

설명이 충돌하면 담당 구현, 테스트, 관리 중인 계약을 함께 확인하세요. 원본 문서에서 불일치를 해소한 다음 요약을 갱신하며, 문장 재구성을 이유로 동작 약속을 조용히 바꾸지 않습니다.

구현과 다르다는 이유만으로 문서의 보장을 낮추지 말고 문서 오류인지 구현 회귀인지 판정하세요. 공개 동작 변경은 문서 정리와 분리해 승인받습니다. 통화·게시글·주문 상태 같은 앱 정책은 프레임워크 보장이 아닙니다. 이 권위 규칙은 기존 계약·링크·검사 의존성을 보존하며 전체 이전 완료를 뜻하지 않습니다.

## 공식 웹사이트 소스

- 웹사이트 콘텐츠·탐색·검색·standalone 빌드는 [fluo-docs](https://github.com/fluojs/fluo-docs)가 담당합니다. 해당 저장소에서 `pnpm verify`로 패키지별 가이드 누락 여부, MDX 경로와 탐색 구조를 검사합니다.
- 이 저장소에서 `pnpm verify:docs`로 문서 색인, 내부 문서 링크와 각 공개 패키지의 소스·테스트 근거를 검사합니다. 웹사이트를 내려받을 필요는 없습니다.

## 정식 저장소 문서

- AI 컨텍스트: [`CONTEXT.ko.md`](./CONTEXT.ko.md)
- Pilot 계약 참조 색인: [`knowledge-index.json`](./knowledge-index.json)
- 문서 권위와 작성 형식: [`contracts/documentation-authority.ko.md`](./contracts/documentation-authority.ko.md)
- [패키지 README·색인·주제 문서 작성 템플릿](./reference/package-documentation.ko.md)
- 패키지 표면: [`reference/package-surface.ko.md`](./reference/package-surface.ko.md)
- 패키지 선택기: [`reference/package-chooser.ko.md`](./reference/package-chooser.ko.md)
- Behavioral contract: [`contracts/behavioral-contract-policy.ko.md`](./contracts/behavioral-contract-policy.ko.md)
- HTTP error representation decision: [`architecture/http-error-representations.ko.md`](./architecture/http-error-representations.ko.md)
- React render policy decision: [`architecture/react-render-policy-decorators.ko.md`](./architecture/react-render-policy-decorators.ko.md)
- React page metadata/error/not-found policy decision: [`architecture/react-page-render-policies.ko.md`](./architecture/react-page-render-policies.ko.md)
- React RSC graduation policy: [`contracts/react-rsc-graduation.ko.md`](./contracts/react-rsc-graduation.ko.md)
- 테스트 가이드: [`contracts/testing-guide.ko.md`](./contracts/testing-guide.ko.md)
- Testing 패키지: [README](../packages/testing/README.ko.md) · [API와 가이드](../packages/testing/docs/README.ko.md)
- Testing 학습 경로: [FluoBlog 요청 테스트](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/testing.mdx)

웹사이트는 거버넌스가 적용되는 패키지나 런타임 사실을 요약할 때 source of truth를 중복하지 말고 이 정식 파일로 연결해야 합니다.

## 문서 기여하기

로컬 설정, 검증 명령, PR 프로세스는 root의 [`CONTRIBUTING.ko.md`](../CONTRIBUTING.ko.md)에서 시작하세요. 문서 변경은 다음 저장소별 체크도 함께 따라야 합니다.

- 저장소 문서의 영어와 한국어 버전을 동기화하세요. 웹사이트는 영문 전용이며 기존 언어별 URL은 `/docs`로 이동합니다.
- 루트 문서와 검증 근거를 변경하면 `pnpm verify:docs`를 실행하세요. 번역된 웹 파일은 웹사이트 저장소에서 검사합니다. 두 검사 모두 양언어 의미 검토를 대신하지 않습니다.
- 튜토리얼 변경 시 단계별 테스트를 실행하고, 변경한 장을 그 장의 출발 상태에서 따라가세요. 최종 예제만 통과한다고 중간 실습 지침까지 검증되지는 않습니다.
- EN/KO의 명령, 파일 경로, 기본값, 제약, 기대 응답을 함께 검토하세요. 별도 platform governance 검사는 지정된 계약의 구조를 확인하며, 두 구조 검사 모두 이 검토를 대체하지 않습니다.
- 패키지 동작을 설명할 때는 해당 README와 주제 문서, [`contracts/behavioral-contract-policy.ko.md`](./contracts/behavioral-contract-policy.ko.md)를 함께 확인하세요.
- 공개 패키지 동작 또는 API 변경에 release note가 필요하다면 생성된 changelog artifact를 손으로 수정하지 말고 `.changeset/*.md` 파일로 release intent를 기록하세요.
- 범위가 명확한 문서 PR에는 사전 이슈가 있으면 도움이 되지만 필수는 아닙니다. 이슈가 없다면 PR summary에 문제, 출처 컨텍스트, 의도한 결과를 설명하세요.
