# @fluojs/email

프레임워크가 관리하는 [이메일 전송 방식과 소유권](../../docs/guides/email-delivery.ko.md)은 저장소 Docs를 참고하세요.

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 transport-agnostic 이메일 코어 패키지입니다. Nest-like 모듈 API, standalone 사용을 위한 주입 가능한 `EmailService`, 그리고 특정 런타임 transport를 내장하지 않는 `@fluojs/notifications` 연동용 1st-party channel/queue adapter를 제공합니다.

종료된 Deno adapter를 사용하는 애플리케이션은 [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)에 따라 application host를 이전하세요. 대체 host를 고를 때 아래 transport별 runtime 요구 사항도 확인하세요.

## 목차

- [설치](#설치)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [일반적인 패턴](#일반적인-패턴)
  - [등록 범위와 async factory](#등록-범위와-async-factory)
  - [NestJS mailer 마이그레이션](#nestjs-mailer-마이그레이션)
  - [`@fluojs/email/node`를 이용한 Node 전용 SMTP](#fluojs-email-node를-이용한-node-전용-smtp)
  - [`EmailService`를 이용한 standalone 전달](#emailservice를-이용한-standalone-전달)
  - [`@fluojs/notifications`와의 통합](#fluojs-notifications와의-통합)
  - [Template renderer 설정](#template-renderer-설정)
  - [큐 기반 대량 전달](#큐-기반-대량-전달)
  - [의도적인 제한 사항](#의도적인-제한-사항)
- [공개 API 개요](#공개-api-개요)
- [런타임 전용 및 통합 서브패스](#런타임-전용-및-통합-서브패스)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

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

## 사용 시점

- 이메일을 직접 보내는 기능과 `@fluojs/notifications` 채널 연동을 한 패키지에서 처리하고 싶을 때.
- transport 선택을 Node, Bun, Cloudflare 호환 애플리케이션 경계 전반에서 명시적이고 이식 가능하게 유지해야 할 때. 기존 Deno 조립은 deprecated 이전 경로이며 새 배포 선택지가 아닙니다. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 따르세요.
- 이메일 transport 리소스가 애플리케이션 bootstrap/shutdown 수명 주기에 참여해야 하지만 코어 패키지가 특정 런타임을 가정하면 안 될 때.
- 대량 알림 이메일을 요청 경로에서 직접 보내지 않고 `@fluojs/queue`로 넘기고 싶을 때.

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

## 일반적인 패턴

### 등록 범위와 async factory

`EmailModule.forRoot(...)`와 `EmailModule.forRootAsync(...)`는 기본적으로 global module을 반환합니다. 한 번 import하면 export된 `EmailService`, `EmailChannel`, `EMAIL_CHANNEL` provider가 애플리케이션 module graph에 표시됩니다. 이메일 provider를 반환된 module을 명시적으로 import한 module에만 보이게 해야 할 때만 `global: false`를 전달합니다.

Async 등록은 의도적으로 fluo의 명시적 factory 형태를 사용합니다:

```typescript
EmailModule.forRootAsync({
  global: false,
  inject: [ConfigService],
  useFactory: (config) => ({
    defaultFrom: config.mail.from,
    transport: {
      kind: config.mail.transportKind,
      create: () => config.mail.transport,
      ownsResources: false,
    },
  }),
});
```

`global`은 factory result가 아니라 `forRootAsync(...)` options object의 최상위에 둡니다. 지원되는 async 등록 형태는 `inject`와 `useFactory`뿐입니다. NestJS dynamic-module 형태인 `imports`, `useClass`, `useExisting`는 `@fluojs/email` 계약에 포함되지 않습니다. 필요한 의존성은 주변 애플리케이션 module graph에 먼저 등록한 뒤, factory가 필요로 하는 token을 `inject`에 나열하세요.

### NestJS mailer 마이그레이션

<!-- fluo-email-nestjs-migration: async=injected-factory->supported;async-negative=imports->unsupported,useClass->unsupported,useExisting->unsupported;ownership=portable->application,node-factory->email-module,nodemailer->caller;delivery=direct->pre-rendered,template->rendered;precedence=notification.subject->rendered.subject,payload.text->rendered.text,payload.html->rendered.html,payload.to->notification.recipients;api=EmailModule.forRootAsync,inject,useFactory,global: false,EmailTransport,NodemailerEmailTransport.createFactory(...),NodemailerEmailTransport.create(...),EmailService.send(...),EmailService.sendNotification(...),payload.templateData -->

완전한 NestJS 마이그레이션 경로는 [마이그레이션 맵](../../docs/getting-started/migrate-from-nestjs.ko.md#이메일-transport-ownership-delivery-마이그레이션)에서 시작하세요. 명시적인 transport 경계 하나를 선택합니다. 애플리케이션이 소유한 이식 가능한 `EmailTransport` / `EmailTransportFactory`, `NodemailerEmailTransport.createFactory(...)`로 만든 factory 소유 Node SMTP transport, 또는 기존 호출자 소유 Nodemailer transporter를 감싼 `NodemailerEmailTransport.create(...)` (예: `NodemailerEmailTransport.create({ transporter })`)입니다. 기존 transporter wrapper는 shutdown ownership을 `EmailService`로 넘기지 않습니다.

Pre-rendered `MailerService.sendMail(...)` 호출은 `EmailService.send(...)`로 대체합니다. 이때 `EmailMessage`에는 delivery field만 넣고 template field는 넣지 않습니다. Template-backed delivery에는 template key와 renderer 전용 `payload.templateData`를 포함한 `EmailService.sendNotification(...)`을 호출하세요. Template과 module renderer가 모두 있을 때만 renderer가 실행되며, 결과는 fallback content이므로 notification `subject`와 payload `text` / `html`이 계속 우선합니다.

NestJS `imports`, `useClass`, `useExisting`, `MailerService` 호환, implicit transport discovery를 옮기지 마세요. 애플리케이션 module graph에서 의존성을 해석한 다음 module-local visibility가 필요할 때 `EmailModule.forRootAsync({ inject, useFactory, global: false })`를 사용하세요.

### `@fluojs/email/node`를 이용한 Node 전용 SMTP

런타임 이식 가능한 루트 패키지 계약을 약화시키지 않으면서 1st-party Nodemailer/SMTP 전달이 필요하다면 전용 Node 서브패스를 사용합니다.

```typescript
import { Module } from '@fluojs/core';
import { EmailModule } from '@fluojs/email';
import { NodemailerEmailTransport } from '@fluojs/email/node';

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: NodemailerEmailTransport.createFactory({
        smtp: {
          auth: {
            pass: 'smtp-password',
            user: 'smtp-user',
          },
          host: 'smtp.example.com',
          port: 587,
          secure: false,
        },
      }),
      verifyOnModuleInit: true,
    }),
  ],
})
export class AppModule {}
```

Behavioral contract 메모:

- `NodemailerEmailTransport.createFactory(...)`는 Node 전용이며 `@fluojs/email/node`에서만 export됩니다.
- 이 factory는 자신이 생성한 Nodemailer transporter 리소스를 소유하므로 `EmailService`가 bootstrap 시 검증하고 shutdown 시 닫을 수 있습니다.
- `NodemailerEmailTransport.create(...)`는 이미 존재하는 Nodemailer transporter를 감싸지만 리소스 소유권은 호출자에게 남깁니다.
- Nodemailer display-name 주소는 구조화된 address object로 전달되며, newline 문자가 포함되면 provider handoff 전에 거부됩니다.
- SMTP 자격 증명은 여전히 명시적인 옵션 또는 DI를 통해 들어와야 합니다. 루트 패키지와 Node 서브패스 모두 `process.env`를 직접 읽지 않습니다.

### `EmailService`를 이용한 standalone 전달

notifications foundation을 거치지 않고 직접 이메일 전달을 하고 싶다면 `EmailService`를 사용합니다.

```typescript
EmailModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config) => ({
    defaultFrom: config.mail.from,
    transport: {
      kind: config.mail.transportKind,
      create: () => config.mail.transport,
      ownsResources: false,
    },
  }),
});
```

Behavioral contract 메모:

- `EmailService.send(...)`는 전달 전에 `defaultFrom`과 `defaultReplyTo`를 해석합니다.
- `EmailService.send(...)`는 빈 `to` 수신자를 transport handoff 전에 거부하므로 transport가 빈 전달 대상을 받지 않습니다.
- `EmailService.send(...)`는 lazy transport를 획득하기 전에 메시지를 normalize하고 검증하므로, 잘못된 입력이 transport 리소스를 초기화하지 않습니다.
- `EmailService.send(...)`와 `EmailService.sendNotification(...)`은 이미 abort된 `AbortSignal`을 템플릿 렌더링 또는 transport handoff 전에 반영합니다.
- `EmailService.send(...)`는 `accepted`, `pending`, `rejected` 수신자를 분리해 보존하므로 provider의 부분 실패가 호출자에게 그대로 보입니다.
- `EmailService.sendMany(...)`는 기본적으로 fail-fast입니다. 실패를 batch result에 수집하려면 `continueOnError: true`를 전달합니다.
- `EmailService.createPlatformStatusSnapshot()`은 diagnostics를 위해 lifecycle, readiness, health, transport ownership details를 노출합니다.
- 서비스는 모듈 bootstrap 시 transport를 초기화하며, `verifyOnModuleInit: true`인 경우 bootstrap 검증이 성공적으로 끝날 때까지 delivery가 transport handoff로 진행되지 않습니다.
- 거부된 `forRootAsync(...)` 옵션 factory 결과는 영구 memoize되지 않으며, 다음 provider resolution에서 configuration lookup을 다시 시도할 수 있습니다.
- shutdown이 시작된 뒤에는 `EmailService.send(...)`와 `EmailService.sendNotification(...)`이 transport를 재사용하거나 lazy 생성하지 않고 `EmailLifecycleError`로 실패합니다. 진행 중인 factory 소유 transport 생성은 shutdown이 기다리고, 활성 transport `verify()` / `send()` 호출을 drain한 뒤 소유 transport를 닫습니다. 동시에 또는 반복해서 shutdown을 호출하면 동일한 완료 Promise를 공유하므로 소유 transport는 최대 한 번만 닫힙니다.
- transport `verify()`와 `close()`에서 발생한 provider error는 diagnostics를 위해 lifecycle failure의 `cause`로 보존됩니다.
- 모듈 옵션은 provider wiring 전에 trim 및 normalize됩니다. 여기에는 sender 기본값, notification channel 이름, transport factory 소유권이 포함됩니다.
- `EmailModule.forRoot(...)`와 `EmailModule.forRootAsync(...)`는 기본적으로 global입니다. module-local visibility가 필요할 때만 `global: false`를 사용합니다.
- `EmailModule.forRootAsync(...)`는 `inject`와 `useFactory`만 지원합니다. NestJS `imports`, `useClass`, `useExisting` 등록 형태는 factory 호출 전에 애플리케이션 module boundary에서 해석해야 합니다.
- 이 패키지는 절대로 `process.env`를 직접 읽지 않습니다. 모든 설정은 명시적인 옵션 또는 DI를 통해 들어와야 합니다.

### `@fluojs/notifications`와의 통합

`EMAIL_CHANNEL`을 `NotificationsModule.forRootAsync(...)`에 주입하여, 이메일 전용 payload 필드와 template rendering 규칙이 모두 `@fluojs/email` 안에만 남도록 구성합니다.

```typescript
import { Module } from '@fluojs/core';
import { EmailModule, EMAIL_CHANNEL } from '@fluojs/email';
import { NotificationsModule } from '@fluojs/notifications';

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'transactional-http',
        create: () => transactionalTransport,
        ownsResources: false,
      },
    }),
    NotificationsModule.forRootAsync({
      inject: [EMAIL_CHANNEL],
      useFactory: (channel) => ({
        channels: [channel],
      }),
    }),
  ],
})
export class AppModule {}
```

지원하는 notification payload 필드:

- `to`, `cc`, `bcc`, `from`, `replyTo`
- `text`, `html`, `attachments`, `headers`, `metadata`
- 모듈에 renderer가 구성된 경우 `templateData`

Behavioral contract 메모:

- `EmailChannel`은 수락된 수신자가 0명인 경우(`accepted.length === 0`) 또는 `pending`/`rejected` 수신자가 하나라도 있으면 전달을 성공으로 보고하지 않고 notification dispatch를 실패로 처리합니다.
- `EmailService.sendNotification(...)`은 렌더링된 template output을 payload 및 notification metadata와 병합합니다. payload 필드는 notification fallback보다 우선합니다.
- Template rendering에는 notification `payload`, `metadata`, `locale`, `subject`, `template`이 전달되며, payload `text`, `html`과 notification `subject`가 렌더링된 fallback보다 우선합니다.

### Template renderer 설정

`EmailModule`을 등록할 때 필수 transport와 함께 `EmailTemplateRenderer`를 전달합니다. 아래의 완전한 Node.js 예제는 1st-party SMTP factory를 사용합니다. 다른 런타임에서는 renderer를 그대로 두고 `transport`만 애플리케이션이 소유한 `EmailTransport` 또는 `EmailTransportFactory`로 교체하세요.

```typescript
import { Module } from '@fluojs/core';
import { EmailModule, type EmailTemplateRenderer } from '@fluojs/email';
import { NodemailerEmailTransport } from '@fluojs/email/node';

const renderer: EmailTemplateRenderer = {
  render({ payload, template }) {
    const name = payload.templateData?.name;
    const displayName = typeof name === 'string' ? name : 'customer';

    return {
      html: '<h1>Welcome</h1>',
      subject: template === 'welcome' ? `Welcome, ${displayName}` : template,
      text: `Hello, ${displayName}`,
    };
  },
};

@Module({
  imports: [
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      renderer,
      transport: NodemailerEmailTransport.createFactory({
        smtp: {
          auth: {
            pass: 'smtp-password',
            user: 'smtp-user',
          },
          host: 'smtp.example.com',
          port: 587,
          secure: false,
        },
      }),
      verifyOnModuleInit: true,
    }),
  ],
})
export class AppModule {}
```

`EmailService.sendNotification(...)`을 호출할 때 template key를 전달하고 renderer 전용 값은 `payload.templateData` 아래에 둡니다. 위에서 설명한 대로 `EMAIL_CHANNEL`을 등록한 뒤에는 같은 request shape를 `NotificationsService.dispatch(...)`에서도 사용할 수 있습니다.

```typescript
import { Inject } from '@fluojs/core';
import { EmailService } from '@fluojs/email';

@Inject(EmailService)
export class WelcomeEmailService {
  constructor(private readonly email: EmailService) {}

  async sendRenderedWelcome(address: string, name: string) {
    await this.email.sendNotification({
      channel: 'email',
      recipients: [address],
      template: 'welcome',
      payload: {
        templateData: { name },
      },
    });
  }

  async sendWelcomeWithOverrides(address: string, name: string) {
    await this.email.sendNotification({
      channel: 'email',
      recipients: [address],
      subject: 'Your account is ready',
      template: 'welcome',
      payload: {
        html: '<p>Your account is ready.</p>',
        templateData: { name },
        text: 'Use this exact welcome message.',
      },
    });
  }
}
```

`template`과 `renderer`가 모두 있을 때만 renderer가 실행됩니다. Renderer가 반환하는 `subject`, `text`, `html`은 fallback입니다. 명시적인 notification `subject`는 렌더링된 subject보다 우선하고, 명시적인 `payload.text`와 `payload.html`은 렌더링된 body보다 우선합니다. `payload.to`도 notification `recipients` fallback보다 우선합니다. `templateData`는 opaque payload 안에 그대로 남아 renderer에서 `payload.templateData`로 사용할 수 있으며, email 패키지는 내부 key를 해석하지 않습니다.

### 큐 기반 대량 전달

`@fluojs/notifications`가 대량 이메일 전달을 백그라운드로 넘겨야 한다면 `QueueModule`을 import하고, `getQueueToken()`으로 `Queue` facade를 주입해 `createEmailNotificationsQueueAdapter(queue)`를 만든 뒤, `EmailNotificationsQueueWorker`를 애플리케이션 provider로 등록합니다. 루트 `EmailModule`은 worker를 자동 등록하지 않으므로 `@fluojs/email/queue`를 import하지 않는 애플리케이션은 런타임에서 `@fluojs/queue`를 필요로 하지 않습니다.

이 예제를 사용하려면 부트스트랩 시 `QueueModule.forRoot()`에서 이름 없는 기본 Redis 클라이언트에 접근할 수 있어야 하며, Redis 서버에도 연결할 수 있어야 합니다. 앱에 이름 없는 기본 `RedisModule.forRoot(...)` 등록이 이미 있다면 그 등록을 재사용합니다. `global: false`처럼 등록 범위가 제한되어 Queue에서 보이지 않는다면, 모듈의 `imports`와 `exports`를 통해 같은 등록에 접근할 수 있게 합니다. 앱에 이름 없는 기본 Redis 등록이 없을 때만 [Queue 빠른 시작](../queue/README.ko.md#빠른-시작)에 따라 새로 등록합니다.

```typescript
import { Module } from '@fluojs/core';
import {
  EmailModule,
  EMAIL_CHANNEL,
} from '@fluojs/email';
import { createEmailNotificationsQueueAdapter, EmailNotificationsQueueWorker } from '@fluojs/email/queue';
import { NotificationsModule } from '@fluojs/notifications';
import { getQueueToken, QueueModule } from '@fluojs/queue';

@Module({
  imports: [
    QueueModule.forRoot(),
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'bulk-email-api',
        create: () => bulkEmailTransport,
        ownsResources: false,
      },
    }),
    NotificationsModule.forRootAsync({
      inject: [EMAIL_CHANNEL, getQueueToken()],
      useFactory: (channel, queue) => ({
        channels: [channel],
        queue: {
          adapter: createEmailNotificationsQueueAdapter(queue),
          bulkThreshold: 25,
        },
      }),
    }),
  ],
  providers: [EmailNotificationsQueueWorker],
})
export class AppModule {}
```

내장 queue worker 계약의 기본값은 다음과 같습니다:

- `attempts: 3`
- `backoff: { type: 'exponential', delayMs: 1000 }`
- `concurrency: 5`
- `rateLimiter: { max: 50, duration: 1000 }`
- `jobName: 'fluo.email.notification'`

이 기본값은 `@fluojs/email/queue`에서 `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS`로 export되므로, 호출 측에서 커스텀 queue adapter/worker를 만들 때 동일한 계약을 문서화하거나 반영할 수 있습니다.

Behavioral contract 메모:

- Queue 지원은 opt-in입니다. 루트 `@fluojs/email` 엔트리포인트와 `EmailModule`은 `@fluojs/queue`를 import하거나 `EmailNotificationsQueueWorker`를 등록하거나 queue peer 설치를 요구하지 않습니다.
- `EmailNotificationsQueueWorker`는 `@fluojs/email/queue`에서 export되며, queue 기반 전달을 활성화하는 애플리케이션이 직접 등록해야 합니다.
- 내장 adapter는 결정적인 `NotificationsQueueJob.id`를 queued email payload에 보존하고 Queue의 `deduplicationKey`로 전달합니다. Queue가 이를 BullMQ에 유효한 job id로 매핑하므로 BullMQ가 반복 notification dispatch 시도를 deduplicate할 수 있습니다.
- Notification bulk adapter는 parallel single-job enqueue 대신 Queue의 atomic `enqueueMany(...)` seam에 위임하고, 각 notification ID를 해당 entry의 `deduplicationKey`로 유지합니다.
- 단건 및 일괄 enqueue는 바이너리 첨부의 실제 `Uint8Array` 뷰 범위만 JSON 표현으로 저장하며, worker가 transport handoff 전에 동일한 길이와 바이트의 `Uint8Array`로 복원합니다. 빈 바이너리 첨부, 문자열 content, filename, contentType 및 첨부 순서를 보존하며 호출자 입력을 변경하지 않습니다. 공개 첨부 입력은 계속 `string | Uint8Array`이고 사전 인코딩은 필요하지 않습니다. 기존 문자열 첨부 job과 첨부 없는 job도 계속 처리합니다.
- 두 producer는 원래 notification, payload, 첨부 배열 및 개별 첨부의 JSON projection을 따른 뒤 선택된 첨부 content의 인코딩 여부를 결정합니다. 버린 첨부를 미리 순회하지 않으며, 원본 입력에 문자열 content만 있어도 projection이 선택한 native content를 인코딩합니다. 각 `toJSON`은 발생 위치마다 원래 receiver와 JSON key로 한 번 호출됩니다. 기존 문자열 및 무첨부 JSON 동작을 보존하며 opaque metadata와 template data는 원래 JSON 경로를 유지합니다.
- 선택된 첨부에 남은 native content만 인코딩합니다. 기본 native 첨부는 getter를 포함한 공개 `filename`과 `contentType` 값을 유지하고, 사용자 projection이 생략한 필드는 원본에서 복구하지 않습니다. Native `Uint8Array`는 realm과 관계없이 내부 typed-array brand와 길이로 판별하며 재정의된 `byteLength`/`length`, 사용자 iterator 및 위조 symbol tag를 기준으로 삼지 않습니다. Projection 결과도 전달 가능한 email envelope와 지원 첨부 값이어야 하며 잘못된 형태를 보정하지 않고 projection 오류를 전파합니다. 내부 wire 형식은 계속 `{ bytes: number[] }`입니다.
- 배포 전에 기존 producer를 정지하고 이미 저장된 구형 바이너리 job의 존재와 처리 방침을 확인하세요. 운영자는 원본 첨부에서 복구하여 재등록하는 등의 방법으로 해당 job을 처리해야 합니다. 이번 수정은 과거에 일반 객체로 저장된 바이너리 payload를 자동 복원하거나 저장된 큐를 자동 마이그레이션하지 않습니다.
- worker는 지원하지 않는 구형 숫자 키 content와 잘못된 wire payload를 transport 호출 전에 `EmailMessageValidationError`로 거부합니다. 내부 wire content에는 0부터 255까지의 정수로 구성된 `bytes` 배열만 있어야 하며, `{ bytes: [] }`는 유효한 빈 첨부로 처리합니다. Native `Uint8Array` content는 사용자 정의 `bytes` 속성보다 우선합니다. 공개 job 타입에 JSON 메서드를 요구하지 않고 직접 `worker.handle({ notification, queuedAt })`를 호출할 수 있습니다. 복원할 wire 바이트가 없으면 worker는 원본 notification과 native/문자열 첨부 객체를 변경 없이 channel에 전달하여 상속된 getter를 보존합니다.
- worker는 transport handoff 전에 queued notification channel이 구성된 `EmailChannel.channel`과 정확히 일치하는지 확인합니다. 일치하지 않으면 `EmailMessageValidationError`로 실패하므로 non-email 작업이 email transport에 도달하지 않습니다.
- worker는 `EmailChannel` 전달 semantics를 재사용하므로 transport가 수락된 수신자 0명 또는 `pending`/`rejected` 수신자를 보고하면 queued job이 실패합니다. 따라서 incomplete delivery는 성공한 job으로 승인되지 않고 `@fluojs/queue`의 retry/dead-letter 흐름으로 넘어갑니다.

### 의도적인 제한 사항

email 패키지는 의도적으로 다음을 **포함하지 않습니다**:

- `process.env`에서 transport 자격 증명을 직접 읽는 동작
- 공유 루트 패키지에 내장된 SMTP 또는 Nodemailer transport 제공
- `QueueModule` 설정 또는 queue worker 자동 등록
- provider 전용 옵션 타입을 `@fluojs/notifications`에 누출하는 것

이 제한 사항은 transport 선택, 템플릿 전략, 큐 도입 여부가 애플리케이션 경계에서 명시적으로 결정되도록 하기 위한 package contract의 일부입니다.

## 공개 API 개요

### 핵심

- `EmailModule.forRoot(options)` / `EmailModule.forRootAsync(options)`
- `EmailService`
- `EmailService.sendMany(messages, options)`
- `EmailService.sendNotification(notification, options)`
- `EmailService.createPlatformStatusSnapshot()`
- `EmailChannel`
- `EMAIL_CHANNEL`

### 계약과 헬퍼

- `EmailAddress` / `EmailAddressLike`: `EmailService`가 정규화하기 전에 허용하는 구조화 또는 축약 recipient 값입니다.
- `EmailAttachment`: `EmailMessage.attachments`에서 허용되고 설정된 transport로 전달되는 file attachment payload입니다. `filename`, `content`, 선택적 `contentType` 필드를 포함합니다.
- `EmailModuleOptions` / `EmailAsyncModuleOptions`: sender 기본값, renderer, lifecycle 검증, transport factory wiring, 최상위 `global` visibility control, async `inject` + `useFactory` 형태를 포함하는 동기/비동기 모듈 등록 계약입니다.
- `EmailMessage`
- `EmailNotificationDispatchRequest` / `EmailNotificationPayload`: `EmailChannel`이 소비하는 notification channel payload 계약입니다.
- `EmailSendOptions` / `EmailSendManyOptions`: abort signal과 batch failure 수집 같은 per-send 제어 옵션입니다.
- `EmailSendResult` / `EmailSendBatchResult` / `EmailSendFailure`: accepted, pending, rejected, failed message를 보존하는 직접/배치 전달 결과 계약입니다.
- `EmailTransportReceipt`: `EmailSendResult`에 보존되는 transport-level provider receipt입니다.
- `EmailTransport`
- `EmailTransportContext`
- `EmailTransportFactory`
- `EmailTemplateRenderInput`
- `EmailTemplateRenderer`
- `EmailTemplateRenderResult`
- `NormalizedEmailAddressList` / `NormalizedEmailMessage`: typed integration과 테스트를 위해 노출되는 내부 정규화 message shape입니다.

### 통합 서브패스

- `@fluojs/email/queue`: `createEmailNotificationsQueueAdapter(queue)`, `EmailNotificationQueueJob`, `EmailNotificationsQueueWorker`, `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS`

### 상태 및 에러

- `createEmailPlatformStatusSnapshot(...)`
- `EmailLifecycleState`
- `EmailPlatformStatusSnapshot`
- `EmailStatusAdapterInput`
- `EmailConfigurationError`
- `EmailLifecycleError`: lifecycle로 차단된 전달, transport 초기화 또는 검증, 소유 리소스 shutdown 실패에서 발생합니다. 애플리케이션 teardown과 전송이 경합할 수 있다면 이 에러를 catch하세요.
- `EmailMessageValidationError`

### Node 전용 서브패스

- `NodemailerEmailTransport.create(...)`
- `NodemailerEmailTransport.createFactory(...)`
- `NodemailerEmailTransport`
- `NodemailerTransporter`
- `NodemailerEmailTransportOptions`
- `NodemailerEmailTransportFactoryOptions`

## 런타임 전용 및 통합 서브패스

| 런타임 | 서브패스 | export |
| --- | --- | --- |
| Node.js | `@fluojs/email/node` | `NodemailerEmailTransport.create(...)`, `NodemailerEmailTransport.createFactory(...)`, `NodemailerEmailTransport`, `NodemailerTransporter`, `NodemailerEmailTransportOptions`, `NodemailerEmailTransportFactoryOptions` |

| 관심사 | 서브패스 | export |
| --- | --- | --- |
| queue 기반 notifications 통합 | `@fluojs/email/queue` | `createEmailNotificationsQueueAdapter(queue)`, `EmailNotificationQueueJob`, `EmailNotificationsQueueWorker`, `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS` |

## 관련 패키지

- `@fluojs/notifications`: `EMAIL_CHANNEL`을 소비하는 공통 오케스트레이션 계층입니다.
- `@fluojs/queue`: 대량 이메일 전달을 백그라운드에서 처리하려는 경우 권장됩니다.
- `@fluojs/config`: 환경 직접 접근 없이 transport 자격 증명과 sender 기본값을 해석하려는 경우 권장됩니다.
- `nodemailer`와 `@types/nodemailer`: `@fluojs/email/node`가 소비하는 Node 전용 SMTP 구현체와 선언입니다.

## 예제 소스

- `packages/email/src/module.test.ts`: 모듈 등록, 옵션 정규화, async wiring, lifecycle, queue-backed notifications 예제.
- `packages/email/src/public-surface.test.ts`: 공개 export와 TypeScript 계약 검증 예제.
- `packages/email/src/node/node.test.ts`: Node 전용 Nodemailer adapter 매핑과 lifecycle 예제.
- `packages/email/src/status.test.ts`: health/readiness 계약 예제.
## 호환되는 서비스 사본

`EmailService`와 `EmailChannel`은 호환 사본 class injection을 지원하며 email channel token은 격리된 상태를 유지합니다.
