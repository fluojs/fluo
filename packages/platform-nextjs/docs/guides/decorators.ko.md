# Decorator compiler 연결

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./decorators.md)

`withFluoNextBackend()`는 adapter에 포함된 loader를 server-side Turbopack
application `*.ts` rule에 추가하며 browser와 dependency 파일은 제외합니다.
Loader는 `@fluojs/vite`와 동일한 Babel TC39
decorators `2023-11` transform을 적용하고 JavaScript를 Turbopack에
반환합니다.
제거된 `allowDeclareFields` preset 옵션은 전달하지 않으며, declaration-only
field와 decorated field는 Babel 8에서 기존 처리를 유지합니다.
배포되는 Next adapter는 Babel 8 의존성을 선언합니다
(`@babel/core ^8.0.6`, `@babel/plugin-proposal-decorators ^8.0.2`,
`@babel/preset-typescript ^8.0.1`).

Packaged compiler integration은 Turbopack만 지원하며 webpack은 지원하지
않습니다. Decorated backend 선언은 `.ts` 파일에 두세요. Helper는 `.tsx`
rule을 추가하지 않습니다.
[Compiler tooling 표](../../../../docs/reference/toolchain-contract-matrix.ko.md#빌드-구성)를 참조하세요.

Vite와 Turbopack의 plugin contract가 다르므로 Vite plugin 자체를 Next.js에
넣을 수는 없습니다. 재사용하는 부분은 compiler recipe이고, adapter는
Next 전용 loader와 config object를 제공합니다.

기존 `turbopack` options, aliases, rules는 보존됩니다. Application에
`*.ts` rule이 이미 있다면 Fluo decorator rule을 뒤에 추가합니다. Helper는
새 configuration object를 반환하며 input을 변경하지 않습니다.

Backend와 client store가 함께 있는 앱에서는 두 번째 인자로 적용 범위와
출력 경로 보존을 명시할 수 있습니다. 다음 예제는 decorated 선언과 DTO를
`src/backend/` 안에 두는 앱을 위한 설정입니다.

```typescript
import {
  type FluoNextBackendOptions,
  withFluoNextBackend,
} from '@fluojs/platform-nextjs/next-config';

const backend = {
  include: 'src/backend/**',
  exclude: '**/*.test.ts',
  preserveModulePaths: true,
} satisfies FluoNextBackendOptions;

export default withFluoNextBackend({}, backend);
```

| 옵션 | 기본값 | 계약 |
| --- | --- | --- |
| `include` | 생략 | Turbopack path glob 또는 `RegExp`로 대상 경로를 제한합니다. |
| `exclude` | 생략 | Turbopack path glob 또는 `RegExp`로 대상 경로를 제외합니다. `include`와 모두 적용됩니다. |
| `preserveModulePaths` | `false` | `true`이면 `as: '*.js'`를 생략하여 원래 `.ts` 모듈 경로를 보존합니다. |

Path 조건은 Turbopack이 `turbopack.root` 기준의 project-relative 경로에
적용합니다(기본 root는 Next 프로젝트). Helper는 pattern을 직접 실행하지
않습니다. `include`/`exclude`는 기존 server/application/content 조건에
추가되며 browser와 foreign dependency를 다시 포함하지 않습니다.
기존 content 조건은 `@` 뒤에 word character가 있는 source에 반응하므로
decorator가 아닌 import나 주석도 일치할 수 있습니다. Client module의 SSR
처리는 browser가 아니므로 `include` 또는 `exclude`로 별도 경계를 선언하세요.
기존 사용자 rule의 변환 범위는 helper가 변경하지 않습니다.

옵션을 생략하면 기존의 넓은 `*.ts` 선택과 `as: '*.js'` 출력 규칙을
그대로 유지합니다. 경로 보존을 선택하면 같은 Babel JavaScript 결과를 원래
TypeScript filename으로 파싱하며, 버전별 `type: 'ecmascript'` 옵션을
강제하지 않습니다. Scope 밖의 decorated backend는 별도 compiler 구성이
없으면 동작하지 않을 수 있으므로 모든 backend 선언과 DTO 경로를 포함하세요.
Compiler 오류는 Next dev/build에 그대로 전달됩니다.

실제 Next 16.3.4 fixture에서 기존 헬퍼는 client store SSR import를
`./store.ts.js`로 해석하여 dev의 GET `/`와 production build가 실패했습니다.
Scope 제한과 경로 보존은 독립적인 opt-in이며, 재현 절차와 지원 범위 내
버전별 검증 명령은 [실제 Next fixture](../../e2e/README.ko.md)에 있습니다.
