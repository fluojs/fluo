# 모듈 visibility와 migration boundary

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registration.md)

<a id="일반적인-패턴"></a>

`SlackModule.forRoot(...)`와 `SlackModule.forRootAsync(...)`는 기본적으로 global module을 반환합니다. 이 module은 `SlackService`, `SlackChannel`, `SLACK_CHANNEL`을 export하며, migrated code에서 해당 provider를 반환된 module을 명시적으로 import한 module에만 보이게 해야 할 때만 `global: false`를 전달합니다. 옵션 이름은 NestJS `isGlobal`이 아니라 `global?: boolean`입니다.

Async registration은 injected factory 형태인 `SlackModule.forRootAsync({ inject, useFactory, global? })`만 지원합니다. `inject`와 `useFactory`만 소비하며 NestJS `imports`, `useClass`, `useExisting`은 소비하지 않습니다. 필요한 의존성은 application module graph에 먼저 등록하고 token을 `inject`에 나열한 뒤, `useFactory`에서 최종 Slack option을 반환하세요.

패키지 수준 registration surface는 의도적으로 singleton 중심입니다. `SLACK_CHANNEL`은 하나의 설정된 notifications channel을 나타내며, 애플리케이션 코드는 직접 provider 전달을 위해 `SlackService`를 주입합니다. 여러 Slack client가 필요한 애플리케이션은 package-level multi-client registry를 기대하지 말고 서로 다른 `SlackTransport` 인스턴스를 감싸는 자체 module/provider를 조합해야 합니다.
