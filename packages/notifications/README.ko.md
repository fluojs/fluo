# @fluojs/notifications

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 공통 런타임 패키지는 Bun/Workers consumer에 Node 설치 제약을 전파하지 않도록 `engines.node`를 생략합니다. 기능별 지원과 Node 버전 범위는 [런타임 정책](../../docs/reference/node-support.ko.md#portable-package-boundaries)을 따릅니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

fluo를 위한 채널 중립(notification channel-agnostic) 알림 오케스트레이션 패키지입니다. 알림 채널의 공통 계약을 고정하고, 친숙한 dynamic-module 사용감을 가진 명시적 모듈 등록 API를 제공하며, 선택적인 큐 기반 전달 심(seam)과 라이프사이클 이벤트 발행 심을 노출합니다.

<a id="사용-시점"></a>

## 개요

- 여러 알림 채널에 대해 하나의 공통 dispatch 계약을 두고, sibling 패키지끼리 직접 결합되지 않게 하고 싶을 때.
- 애플리케이션 코드가 provider SDK나 전송 구현 세부사항 대신 `NotificationsService`에 의존해야 할 때.
- 대량 전달은 큐로 넘길 수 있어야 하지만, 기본 경로는 여전히 인프로세스 직접 전달이어야 할 때.
- 알림 라이프사이클 이벤트(requested, queued, delivered, failed)를 별도의 이벤트 발행 심으로 관찰하고 싶을 때.

## 설치

```bash
npm install @fluojs/notifications
```

## 빠른 시작

기존 앱에 넣는 channel/module/service fragment입니다. 예제 `emailChannel`은 console 출력만 수행하고 실제 메일을 보내지 않습니다. 실제 channel로 교체하고 `WelcomeService`를 앱 module의 `providers`에 등록하세요. 앱 bootstrap과 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따릅니다.

### 1. foundation 모듈 등록

알림 모듈 등록은 `channels`에 명시적인 `NotificationChannel` 값을 전달하는 `NotificationsModule.forRoot(...)` 또는 `NotificationsModule.forRootAsync(...)`로 구성합니다.

```typescript
import { Module } from '@fluojs/core';
import {
  NotificationsModule,
  type NotificationChannel,
} from '@fluojs/notifications';

const emailChannel: NotificationChannel = {
  channel: 'email',
  async send(notification) {
    console.log('email 전송', notification.subject, notification.payload);

    return {
      externalId: 'email-123',
      metadata: { provider: 'demo-email' },
    };
  },
};

@Module({
  imports: [
    NotificationsModule.forRoot({
      channels: [emailChannel],
    }),
  ],
})
export class AppModule {}
```

### 2. `NotificationsService` 주입

```typescript
import { Inject } from '@fluojs/core';
import { NotificationsService } from '@fluojs/notifications';

@Inject(NotificationsService)
export class WelcomeService {
  constructor(private readonly notifications: NotificationsService) {}

  async sendWelcomeEmail(userId: string, email: string) {
    await this.notifications.dispatch({
      channel: 'email',
      recipients: [email],
      subject: 'fluo에 오신 것을 환영합니다',
      payload: {
        template: 'welcome-email',
        userId,
      },
    });
  }
}
```

`NotificationsModule.forRoot(...)`와 `NotificationsModule.forRootAsync(...)`는 기본적으로 `NotificationsService`를 global provider로 export합니다. 이 service가 notifications module을 import한 module 안에서만 보이도록 유지하려면 `global: false`를 설정합니다. 애플리케이션 서비스는 fluo의 class-level `@Inject(...)` decorator로 `NotificationsService`를 주입하고 `dispatch(...)` 또는 `dispatchMany(...)`를 호출합니다.

Migration boundary: channel registration은 metadata 기반이 아니라 value 기반입니다. NestJS provider discovery, `@Injectable()` metadata, `emitDecoratorMetadata`에 기대어 channel이 등록된다고 가정하지 마세요. 애플리케이션 코드에서 `NotificationChannel` object를 만들거나 `NotificationsModule.forRootAsync({ inject, useFactory, global? })`에서 반환한 뒤, `channels` option으로 전달합니다.

## 핵심 API

`NotificationsModule.forRoot` · `NotificationsService` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

서비스의 기본 범위는 전역입니다. 모듈 단위로 제한하려면 `global: false`를 지정하세요.

## 호환되는 서비스 사본

`NotificationsService`는 호환 사본 class injection을 지원하며 channel과 option은 격리된 registration을 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="일반적인-패턴"></a><a id="큐-기반-대량-전달"></a>[큐 기반 대량 전달](./docs/guides/bulk-delivery.ko.md)
- <a id="의도적인-제한-사항"></a>[의도적인 제한 사항](./docs/reference/limitations.ko.md)
- <a id="공개-api-개요"></a><a id="핵심"></a><a id="계약contracts"></a><a id="상태-및-에러"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="이벤트-발행자를-통한-라이프사이클-발행"></a><a id="lifecycle-내장-표현"></a>[이벤트 발행자를 통한 라이프사이클 발행](./docs/concepts/lifecycle.ko.md)
- [생명주기 스냅샷](./docs/lifecycle-snapshots.ko.md)

## 관련 패키지

- `@fluojs/queue`: 대량 알림 전달을 백그라운드에서 처리하려는 경우 권장됩니다.
- `@fluojs/event-bus`: 알림 라이프사이클 이벤트를 애플리케이션 전반에 발행하려는 경우 권장됩니다.
- `@fluojs/config`: 환경 직접 접근 없이 `forRootAsync()`로 provider 설정을 전달하려는 경우 권장됩니다.

<a id="예제-소스"></a>

## 예제

- `packages/notifications/src/module.test.ts`: 모듈 등록, async wiring, queue seam, tolerant bulk dispatch 예제.
- `packages/notifications/src/public-surface.test.ts`: 루트 export와 TypeScript-only 타입에 대한 공개 계약 검증 예제.
- `packages/notifications/src/status.test.ts`: health/readiness 계약 예제.
