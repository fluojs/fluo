# 이메일 전송 방식과 소유권

[English](./email-delivery.md)

## 부트스트랩에서 transport 선택하기

<!-- fluo-email-nestjs-learning-path: registration=injected-factory;transport-ownership=explicit;delivery=direct-and-template -->

transport가 앱 provider에 의존하면 먼저 의존성을 등록한 뒤 `EmailModule.forRootAsync({ inject, useFactory })`를 사용하세요. NestJS dynamic-module 자동 탐색은 아닙니다. Portable transport는 앱이, Node factory로 생성한 transport는 이메일 모듈이 소유합니다. 기존 Nodemailer transporter는 호출자가 소유합니다.

이미 렌더링한 메시지는 `EmailService.send(...)`로, 템플릿 기반 알림은 `sendNotification(...)`으로 보냅니다. 명시한 알림 제목은 렌더링된 제목보다 우선하고 payload의 text와 HTML은 렌더링 결과보다 우선합니다. 수신처를 명시하면 알림 수신자보다 우선합니다. 모듈 등록은 실제 SMTP 서버로의 배달을 검증하지 않습니다.

## 알림 일괄 전송

애플리케이션 소유 `NotificationChannel` 인스턴스를 `NotificationsModule.forRoot(...)`의 `channels`로 전달하거나 `forRootAsync`에서 해석합니다. provider metadata를 자동 탐색하지 않습니다. 모듈 안으로 가시성을 제한하려면 `global: false`를 지정하세요. `dispatchMany(...)`는 `NotificationDispatchBatchResult`를 반환하며 이벤트 대상에는 별도의 immutable event snapshot을 전달합니다. Queue를 구성하지 않고 큐 작업을 호출하면 `NotificationQueueNotConfiguredError`가 발생합니다. `NotificationsService.createPlatformStatusSnapshot()` 또는 `createNotificationsPlatformStatusSnapshot(...)`으로 queue 및 event-bus 연결 상태를 확인하되 실제 전송 성공으로 해석하지 마세요.

[Email README](../../packages/email/README.ko.md)에서 시작하세요. 상세 가이드: [등록](../../packages/email/docs/guides/registration.ko.md) · [렌더러 예제](../../packages/email/docs/guides/templates.ko.md).
