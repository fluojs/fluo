# Template renderer setup

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./templates.ko.md)

Pass an `EmailTemplateRenderer` together with the required transport when registering `EmailModule`. This complete Node.js example uses the first-party SMTP factory; on another runtime, keep the renderer and replace only `transport` with an application-owned `EmailTransport` or `EmailTransportFactory`.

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

Call `EmailService.sendNotification(...)` with a template key and put renderer-specific values under `payload.templateData`. The same request shape works through `NotificationsService.dispatch(...)` after registering `EMAIL_CHANNEL` as in the [notifications guide](./notifications.md).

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

The renderer runs only when both `template` and `renderer` are present. Its `subject`, `text`, and `html` are fallbacks: an explicit notification `subject` overrides the rendered subject, while explicit `payload.text` and `payload.html` override rendered bodies. `payload.to` also overrides the notification `recipients` fallback. `templateData` remains inside the opaque payload and is available to the renderer as `payload.templateData`; the email package does not interpret its keys.
