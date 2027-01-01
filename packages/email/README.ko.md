# @fluojs/email

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

전송 방식을 선택하고 종료 시 누가 자원을 정리해야 하는지 확인하려면 [이메일 전송 방식과 소유권](../../docs/guides/email-delivery.ko.md)을 참고하세요.

fluo를 위한 transport-agnostic 이메일 코어 패키지입니다. Nest-like 모듈 API, standalone 사용을 위한 주입 가능한 `EmailService`, 그리고 특정 런타임 transport를 내장하지 않는 `@fluojs/notifications` 연동용 1st-party channel/queue adapter를 제공합니다.

종료된 Deno adapter를 사용하는 애플리케이션은 [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)에 따라 application host를 이전하세요. 대체 host를 고를 때 [전송 방식별 런타임 요구 사항](./docs/reference/api.ko.md)도 확인하세요.

<a id="사용-시점"></a>

## 개요

- 이메일을 직접 보내는 기능과 `@fluojs/notifications` 채널 연동을 한 패키지에서 처리하고 싶을 때.
- transport 선택을 Node, Bun, Cloudflare 호환 애플리케이션 경계 전반에서 명시적이고 이식 가능하게 유지해야 할 때. 기존 Deno 조립은 deprecated 이전 경로이며 새 배포 선택지가 아닙니다. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 따르세요.
- 이메일 transport 리소스가 애플리케이션 bootstrap/shutdown 수명 주기에 참여해야 하지만 코어 패키지가 특정 런타임을 가정하면 안 될 때.
- 대량 알림 이메일을 요청 경로에서 직접 보내지 않고 `@fluojs/queue`로 넘기고 싶을 때.

## 설치

Node.js에서 [지원하는 범위](../../docs/reference/node-support.ko.md)는 `^24.11.0 || ^26.0.0`입니다. 패키지 전체에 `engines.node` 설치 제한을 두지 않습니다.

```bash
npm install @fluojs/email
```

내장 notifications 채널과 queue worker 연동이 필요할 때만 `@fluojs/notifications`, `@fluojs/queue`를 함께 설치하면 됩니다.

```bash
npm install @fluojs/notifications @fluojs/queue
```

명시적인 `@fluojs/email/node` 서브패스로 Node 전용 SMTP 전달을 사용할 때만 `nodemailer`를 설치하면 됩니다. Nodemailer 10은 선언 타입을 내장하며, 기존 `@types/nodemailer` peer는 optional로 유지됩니다.

```bash
npm install @fluojs/email nodemailer@^10.0.9
```

Node 전용 SMTP 전달은 명시적인 `@fluojs/email/node` 서브패스에서 사용할 수 있습니다. queue 기반 notifications 통합은 `@fluojs/email/queue` 서브패스에 있으며, 이 서브패스용 `@fluojs/queue`는 루트 설치 필수가 아닌 optional peer로 선언됩니다. 루트 `@fluojs/email` 엔트리포인트는 계속 transport-agnostic 상태를 유지하므로 Bun, Deno, Cloudflare, 커스텀 HTTP transport가 Node 전용 또는 queue 전용 동작을 함께 끌어오지 않습니다.

Migration: `@fluojs/email/node`는 이제 Nodemailer `^10.0.9`를 요구합니다. `@fluojs/email` 3.0.3의 Nodemailer 9.x 지원은 담당 보안 advisory의 취약 범위에 남아 있어 제거됩니다. 이 major release를 적용하기 전에 peer를 업그레이드하고 lockfile을 갱신하세요. Nodemailer 10은 Node.js 20 이상을 요구하며 ESM/CommonJS 빌드와 내장 선언 타입을 제공합니다. fluo의 `create(...)` / `createFactory(...)` API, 명시적 SMTP option, receipt field, transporter 소유권은 유지됩니다. provider별 SMTP option이 Nodemailer 10과 호환되는지 확인하고, 기존 caller-owned transporter도 지원 peer를 사용하세요. transport-agnostic 루트 consumer는 Nodemailer를 설치할 필요가 없습니다.

TypeScript Node consumer에는 `@types/node`가 필요합니다(`npm install -D @types/node`). TypeScript 6을 포함해 ambient type 자동 포함이 비활성화된 설정에서는 `compilerOptions`에 `"types": ["node"]`를 명시하세요. `strict: true`와 `skipLibCheck: false`를 유지하세요. Nodemailer 10의 내장 선언 타입은 Node platform 선언을 대체하지 않습니다.

## 빠른 시작

기존 앱에 넣는 모듈/서비스 fragment입니다. `ExampleTransport`는 결과 shape만 보여 주며 실제 메일을 보내지 않습니다. 운영에서는 실제 transport로 교체하고 `WelcomeService`를 앱 module의 `providers`에 등록하세요. 앱 bootstrap과 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따릅니다.

### 모듈 등록

```typescript
import { Module } from '@fluojs/core';
import { EmailModule, type EmailTransport } from '@fluojs/email';

class ExampleTransport implements EmailTransport {
  async send(message) {
    return {
      accepted: message.to.map((entry) => entry.address),
      messageId: crypto.randomUUID(),
      pending: [],
      rejected: [],
    };
  }
}

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'example-http-transport',
        create: async () => new ExampleTransport(),
      },
    }),
  ],
})
export class AppModule {}
```

### 직접 이메일 보내기

```typescript
import { Inject } from '@fluojs/core';
import { EmailService } from '@fluojs/email';

@Inject(EmailService)
export class WelcomeService {
  constructor(private readonly email: EmailService) {}

  async sendWelcome(address: string) {
    await this.email.send({
      to: [address],
      subject: 'fluo에 오신 것을 환영합니다',
      text: '계정 준비가 완료되었습니다.',
    });
  }
}
```

루트 `@fluojs/email` 공개 표면은 의도적으로 module-first입니다. 이메일 등록은 `EmailModule.forRoot(...)` 또는 `EmailModule.forRootAsync(...)`를 통해 수행해야 합니다.

## 핵심 API

`EmailModule.forRoot` · `EmailModule.forRootAsync` · `EmailService.sendMany` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

기본 등록 범위는 전역입니다. 가져오는 모듈에만 노출하려면 `global: false`를 지정하세요.

## 호환되는 서비스 사본

`EmailService`와 `EmailChannel`은 호환 사본 class injection을 지원하며 email channel token은 격리된 상태를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="일반적인-패턴"></a><a id="등록-범위와-async-factory"></a>[등록 범위와 async factory](./docs/guides/registration.ko.md)
- <a id="nestjs-mailer-마이그레이션"></a>[NestJS mailer 마이그레이션](./docs/guides/nestjs-migration.ko.md)
- <a id="fluojsemailnode를-이용한-node-전용-smtp"></a>[`@fluojs/email/node`를 이용한 Node 전용 SMTP](./docs/guides/smtp.ko.md)
- <a id="emailservice를-이용한-standalone-전달"></a>[`EmailService`를 이용한 standalone 전달](./docs/guides/delivery.ko.md)
- <a id="fluojsnotifications와의-통합"></a>[`@fluojs/notifications`와의 통합](./docs/guides/notifications.ko.md)
- <a id="template-renderer-설정"></a>[Template renderer 설정](./docs/guides/templates.ko.md)
- <a id="큐-기반-대량-전달"></a>[큐 기반 대량 전달](./docs/guides/bulk-delivery.ko.md)
- <a id="의도적인-제한-사항"></a>[의도적인 제한 사항](./docs/reference/limitations.ko.md)
- <a id="공개-api-개요"></a><a id="핵심"></a><a id="계약과-헬퍼"></a><a id="통합-서브패스"></a><a id="상태-및-에러"></a><a id="node-전용-서브패스"></a><a id="런타임-전용-및-통합-서브패스"></a>[공개 API](./docs/reference/api.ko.md)
- [큐 첨부](./docs/queue-attachments.ko.md)

## 관련 패키지

- `@fluojs/notifications`: `EMAIL_CHANNEL`을 소비하는 공통 오케스트레이션 계층입니다.
- `@fluojs/queue`: 대량 이메일 전달을 백그라운드에서 처리하려는 경우 권장됩니다.
- `@fluojs/config`: 환경 직접 접근 없이 transport 자격 증명과 sender 기본값을 해석하려는 경우 권장됩니다.
- `nodemailer`와 `@types/nodemailer`: `@fluojs/email/node`가 소비하는 Node 전용 SMTP 구현체와 선언입니다.

<a id="예제-소스"></a>

## 예제

- `packages/email/src/module.test.ts`: 모듈 등록, 옵션 정규화, async wiring, lifecycle, queue-backed notifications 예제.
- `packages/email/src/public-surface.test.ts`: 공개 export와 TypeScript 계약 검증 예제.
- `packages/email/src/node/node.test.ts`: Node 전용 Nodemailer adapter 매핑과 lifecycle 예제.
- `packages/email/src/status.test.ts`: health/readiness 계약 예제.
