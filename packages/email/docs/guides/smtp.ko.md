# `@fluojs/email/node`를 이용한 Node 전용 SMTP

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./smtp.md)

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
