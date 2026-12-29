# Babel 설정 및 진단

[전체 주제](./README.ko.md)

<p><a href="./babel-configuration.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

[패키지 README](../README.ko.md#데코레이터-변환-경계)가 공개 transform 계약, 선행 조건 및 제한을 소유합니다. 이 가이드는 명시적인 Babel 설정이 필요한 workspace를 위해 `babelConfigFile` 사용법을 상세히 설명합니다.

## 설정 선택

기본값 `false`는 Babel 설정 탐색을 비활성화합니다. 기존 root 설정을 선택하려면 filesystem path 또는 `file://` URL 문자열을 전달하세요. 예를 들어 `vite.config.ts` 설정 fragment에서:

```ts
import { fluoDecoratorsPlugin } from '@fluojs/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    fluoDecoratorsPlugin({
      babelConfigFile: new URL('./babel.config.cjs', import.meta.url).href,
    }),
  ],
});
```

참조하는 Babel 설정은 별도로 작성하세요. Workspace에서 모듈마다 설정을 선택해야 한다면 `(filePath) => string` callback을 전달할 수도 있습니다. Callback은 Vite query suffix를 제거한 source path를 받아 eligible source module마다 실행되며 filesystem path 또는 `file://` URL 문자열을 반환할 수 있습니다. URL 문자열은 Babel이 설정을 로드하기 전에 filesystem path로 변환됩니다.

Custom 설정은 내장 Babel preset을 대체하며, 임의의 설정 내용에 대한 보증을 제공하지 않습니다. README의 표준 데코레이터 transform 및 지원 경계는 그대로 적용됩니다.

## Transform 진단

- Filesystem path로 변환할 수 없는 잘못된 `file://` URL은 원래 URL과 source path를 표시하며 변환 오류를 `cause`로 보존합니다.
- 선택한 설정이 누락되면 `babelConfigFile not found`, 설정 로드 실패 시 `Failed to load babelConfigFile` 진단을 표시합니다. 이 진단은 설정과 source를 식별하고 원래 오류를 `cause`로 보존하며, Babel peer 재설치를 권하지 않습니다.
- 실제 Babel peer 누락은 `@babel/core`, `@babel/plugin-proposal-decorators`, `@babel/preset-typescript`의 transform-time 설치 안내를 유지합니다.

설정 선택 및 진단 경계는 [transform 구현](../src/decorators-plugin.ts)을 참고하세요.
