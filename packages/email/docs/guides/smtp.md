# Node-only SMTP with `@fluojs/email/node`

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./smtp.ko.md)

Use the dedicated Node subpath when you want first-party Nodemailer/SMTP delivery without weakening the runtime-portable root package contract.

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

Behavioral contract notes:

- `NodemailerEmailTransport.createFactory(...)` is Node-only and is exported exclusively from `@fluojs/email/node`.
- The factory owns the Nodemailer transporter it creates, so `EmailService` can verify it on bootstrap and close it during shutdown.
- `NodemailerEmailTransport.create(...)` wraps an existing Nodemailer transporter without transferring resource ownership.
- Nodemailer display-name addresses are forwarded as structured address objects and reject newline characters before provider handoff.
- SMTP credentials still enter through explicit options or DI. Neither the root package nor the Node subpath reads `process.env` directly.
