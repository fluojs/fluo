# 코어 번역

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./translation.md)

`I18nService`는 결정론적인 번역 조회를 제공합니다.

```ts
import { I18nService } from '@fluojs/i18n';

const i18n = I18nService.create({
  defaultLocale: 'en',
  supportedLocales: ['en', 'ko'],
  fallbackLocales: { ko: ['en'] },
  catalogs: {
    en: { app: { title: 'Hello {{ name }}' } },
    ko: { app: { title: '안녕하세요 {{ name }}' } },
  },
});

// 보간법을 사용한 번역
const title = i18n.translate('app.title', {
  locale: 'ko',
  values: { name: 'fluo' },
});
```

### 폴백 동작

두 조회 단계 모두 요청 로케일, 구성된 `fallbackLocales`(로케일별 맵 또는 전역 배열), `defaultLocale` 순서로 중복 없이 확인합니다.

1. 먼저 각 로케일에서 루트 객체의 전체 키를 직접 찾습니다. 해당 키가 루트에 없으면 점(`.`)으로 나눈 중첩 경로를 조회합니다. 루트의 전체 키가 객체라면 해당 로케일의 이 단계는 실패로 처리합니다.
2. 모든 로케일에서 첫 단계가 실패하면 같은 로케일 순서로 다시 조회합니다. 중첩 경로를 따라가며 각 하위 객체에서 남은 점 포함 문자열을 단일 키로 찾습니다. 예를 들어 `{ common: { 'action.save': 'Save' } }`는 `common.action.save` 또는 `namespace: 'common'`을 지정한 `action.save`로 조회할 수 있습니다. 요청 로케일에 이런 리터럴이 있어도 기존 방식으로 찾은 폴백 메시지가 우선합니다.
3. 두 단계 모두 실패하면 호출별 `defaultValue`, 그다음 `missingMessage` 훅을 사용합니다.

객체 자체나 상속된 속성은 메시지가 아닙니다. 객체가 직접 소유한 문자열이면 빈 문자열도 조회 성공으로 처리합니다.

메시지를 찾을 수 없으면 `I18N_MISSING_MESSAGE` 코드와 함께 `I18nError`가 발생합니다.
