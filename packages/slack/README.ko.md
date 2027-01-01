# @fluojs/slack

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 webhook-first, transport-agnostic Slack 전달 코어 패키지입니다. Nest-like 모듈 API, standalone 사용을 위한 주입 가능한 `SlackService`, 그리고 Node 전용 SDK를 가정하지 않는 `@fluojs/notifications` 연동용 1st-party `SlackChannel`을 제공합니다.

<a id="사용-시점"></a>

## 개요

- Slack 메시지를 직접 보내는 기능과 `@fluojs/notifications` 채널 연동을 한 패키지에서 처리하고 싶을 때.
- transport 선택을 Node, Bun, Cloudflare 호환 애플리케이션 경계 전반에서 명시적이고 이식 가능하게 유지해야 할 때. 기존 Deno 조립은 deprecated 이전 경로이며 새 배포 선택지가 아닙니다. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 따르세요.
- incoming webhook을 기본 경로로 선호하되, 더 풍부한 API 연동은 커스텀 transport 계약으로 열어 두고 싶을 때.
- 설정을 패키지 내부 `process.env` 접근이 아니라 DI 또는 명시적인 옵션으로 주입하고 싶을 때.

## 설치

```bash
npm install @fluojs/slack @fluojs/notifications
```

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. Bun과 Cloudflare-compatible host에서도 명시적인 fetch-compatible 경계를 사용하므로 manifest는 `engines.node`를 생략해 해당 consumer에 Node 설치 제약을 부과하지 않습니다. 아래의 provider 및 host 지원 계약을 확장하는 변경은 아닙니다.

## 빠른 시작

기존 앱에 넣는 모듈/서비스 fragment입니다. 예제 URL을 실제 Slack incoming webhook으로 교체하고 `DeployNotifier`를 앱 module의 `providers`에 등록하세요. 앱 bootstrap과 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따릅니다.

### 모듈 등록

```typescript
import { Module } from '@fluojs/core';
import { SlackModule, createSlackWebhookTransport } from '@fluojs/slack';

@Module({
  imports: [
    SlackModule.forRoot({
      defaultChannel: '#ops',
      transport: createSlackWebhookTransport({
        fetch: globalThis.fetch.bind(globalThis),
        webhookUrl: 'https://hooks.slack.com/services/T000/B000/XXXX',
      }),
    }),
  ],
})
export class AppModule {}
```

### 직접 Slack 메시지 보내기

```typescript
import { Inject } from '@fluojs/core';
import { SlackService } from '@fluojs/slack';

@Inject(SlackService)
export class DeployNotifier {
  constructor(private readonly slack: SlackService) {}

  async announce(version: string) {
    await this.slack.send({
      text: `Deploy ${version} finished successfully.`,
    });
  }
}
```

## 핵심 API

`SlackModule.forRoot` · `SlackService` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

기본 등록 범위는 전역입니다. 노출 범위를 제한하려면 `global: false`를 지정하세요.

## 호환되는 서비스 사본

`SlackService`와 `SlackChannel`은 호환 사본 class injection을 지원합니다.

공개 `SLACK_CHANNEL` 토큰은 `Symbol.for('fluo.slack.channel')`을 사용하므로 같은 symbol registry를 사용하는 호환 패키지 사본은 하나의 DI key를 공유합니다. 같은 조회 범위에서는 어느 사본에서 토큰을 가져오는지로 등록된 채널을 선택할 수 없습니다. 이 key 공유가 별도 애플리케이션 컨테이너의 채널 인스턴스까지 공유한다는 뜻은 아닙니다.

`global: false`는 토큰 identity가 아니라 module 가시성을 바꿉니다. 여러 Slack client가 필요하면 [모듈 visibility와 migration boundary](./docs/guides/registration.ko.md#모듈-visibility와-migration-boundary)의 안내에 따라 서로 다른 `SlackTransport` 인스턴스를 감싸는 앱 소유 module/provider를 조합하세요. 런타임 동작은 바뀌지 않으며 마이그레이션은 필요하지 않습니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="일반적인-패턴"></a><a id="모듈-visibility와-migration-boundary"></a>[모듈 visibility와 migration boundary](./docs/guides/registration.ko.md)
- <a id="slackservice를-이용한-standalone-전달"></a><a id="verifyonmoduleinit을-이용한-bootstrap-검증"></a>[`SlackService`를 이용한 standalone 전달](./docs/guides/delivery.ko.md)
- <a id="fluojsnotifications와의-통합"></a><a id="template-rendering과-merge-precedence"></a>[`@fluojs/notifications`와의 통합](./docs/guides/notifications.ko.md)
- <a id="명시적-fetch-주입을-사용하는-webhook-first-전달"></a>[명시적 fetch 주입을 사용하는 webhook-first 전달](./docs/guides/webhooks.ko.md)
- <a id="의도적인-제한-사항"></a>[의도적인 제한 사항](./docs/reference/limitations.ko.md)
- <a id="공개-api-개요"></a><a id="핵심"></a><a id="service와-result-계약"></a><a id="계약과-헬퍼"></a><a id="상태-및-에러"></a>[공개 API](./docs/reference/api.ko.md)

## 관련 패키지

- `@fluojs/notifications`: `SLACK_CHANNEL`을 소비하는 공통 오케스트레이션 계층입니다.
- `@fluojs/config`: 환경 직접 접근 없이 webhook URL이나 토큰을 해석하려는 경우 권장됩니다.
- `@fluojs/event-bus`: Slack 알림이 여러 이벤트 기반 부작용 중 하나일 때 유용합니다.

<a id="예제-소스"></a>

## 예제

- `packages/slack/src/module.test.ts`: 모듈 등록, async wiring, webhook transport, notifications integration 예제.
- `packages/slack/src/lifecycle-regression.test.ts`: Bootstrap verification과 shutdown 순서의 regression coverage.
- `packages/slack/src/public-surface.test.ts`: 공개 export와 TypeScript 계약 검증 예제.
- `packages/slack/src/status.test.ts`: health/readiness 계약 예제.
