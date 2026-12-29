# Template renderer 설정

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./templates.md)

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

`EmailService.sendNotification(...)`을 호출할 때 template key를 전달하고 renderer 전용 값은 `payload.templateData` 아래에 둡니다. [알림 가이드](./notifications.ko.md)에서 설명한 대로 `EMAIL_CHANNEL`을 등록한 뒤에는 같은 request shape를 `NotificationsService.dispatch(...)`에서도 사용할 수 있습니다.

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
