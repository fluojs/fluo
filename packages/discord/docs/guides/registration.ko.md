# 모듈 visibility와 migration 경계

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registration.md)

<a id="일반적인-패턴"></a>

`DiscordModule.forRoot(...)`와 `DiscordModule.forRootAsync(...)`는 기본적으로 global module을 반환합니다. 이 모듈은 `DiscordService`, `DiscordChannel`, `DISCORD_CHANNEL`을 export합니다. 반환된 모듈을 명시적으로 import한 모듈에서만 이 provider들을 보이게 해야 하는 migrated code가 있을 때만 `global: false`를 전달하세요. 이 옵션은 NestJS `isGlobal`이 아니라 `global?: boolean`입니다.

패키지 수준 registration surface는 의도적으로 singleton 중심입니다. `DISCORD_CHANNEL`은 하나의 구성된 notifications channel을 나타내며, 애플리케이션 코드는 직접 provider 전달을 위해 `DiscordService`를 주입합니다. 여러 Discord client가 필요한 애플리케이션은 private provider helper를 import하지 말고 서로 다른 `DiscordTransport` 인스턴스를 감싼 app-owned module/provider를 구성해야 합니다.
