# Vite+ Pack 평가: 기본 빌드는 Babel과 `tsc` 유지

<p><a href="./vite-plus-pack.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

## 결정

현행 패키지 빌드를 유지한다. `@fluojs/email@4.0.0`의 검증 범위에서는 **Babel 변환 후** `vp pack`으로 JavaScript를 번들링하고 별도의 `tsc` CLI 호출 없이 소비 가능한 선언을 생성할 수 있었다. 선언 생성에는 여전히 workspace의 TypeScript 컴파일러를 사용하므로 TypeScript 없는 빌드를 검증한 것은 아니다. 같은 Pack 설정에서 Babel을 빼면 JavaScript에 데코레이터 문법이 남는다. Pack 빌드, tarball 설치, 엄격한 타입 검사가 모두 성공해도 Node는 데코레이터가 실행되기 전에 설치된 패키지를 거부한다.

이 문서는 #4802의 로컬 빌드 평가다. [애플리케이션 툴체인 계약](./toolchain-contract-matrix.ko.md)이나 [#4799의 도구 결정](./vite-plus-evaluation.ko.md)을 바꾸지 않는다. workspace 빌드를 전환하거나 Vite+를 workspace 의존성에 추가하거나 이 tarball을 발행하지 않는다.

## 결과

2026년 12월 30일, `336aab5938fb6a4731764a33f026ce0de6a50e2d`에서 실행했다. 환경은 Linux x64, Node `24.21.0`, pnpm `10.4.1`, npm `11.19.0`, Babel core `8.0.6`(CLI `8.1.4`, decorators `8.0.2`), TypeScript `6.0.2`, 격리 설치한 `vite-plus@1.12.0`이다. Vite+ 버전 출력은 tsdown `0.23.11`과 Rolldown `1.5.1`을 표시했다.

| 검사                                                                  | 현행 Babel + `tsc`                                                                                           | `vp pack` + Babel 유지       | `vp pack` + Babel 제거                                                                          |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------- |
| 빌드, `pnpm pack`, 두 소비자 설치                                     | 통과                                                                                                         | 통과                         | 통과                                                                                            |
| 패키징된 `.js` / `.d.ts` / `.d.ts.map` 수                             | 14 / 14 / 14                                                                                                 | 5 / 5 / 5                    | 5 / 5 / 5                                                                                       |
| exports 및 대상, `main`, `types`, `typesVersions`, 의존성과 peer 범위 | 기준                                                                                                         | 일치                         | 일치                                                                                            |
| Node ESM: peer 없는 루트, peer 있는 루트·`/node`·`/queue`             | 둘 다 통과                                                                                                   | 둘 다 통과, export 이름 동일 | 둘 다 루트 로딩 중 `@FrameworkService`에서 `SyntaxError: Invalid or unexpected token`, 종료 `1` |
| 엄격한 TypeScript, `NodeNext`, `skipLibCheck: false`                  | 둘 다 통과                                                                                                   | 둘 다 통과                   | 둘 다 통과                                                                                      |
| Core metadata preload 및 클래스 데코레이터 메타데이터                 | preload가 `Symbol.metadata` 설치, `EmailService` 식별자는 `{ id: '@fluojs/email/EmailService', version: 1 }` | 동일                         | preload 성공 후 패키지 파싱 실패. 클래스 메타데이터에 도달하지 못함                             |
| 별도 2023-11 필드 실험(tarball에는 미포함)                            | `seed!`, 이벤트 `init:seed`, `extra:seed!`, `next:seed!`, 메타데이터 `label`                                 | 동일                         | `@decorate`에서 종료 `1`, 필드 미초기화                                                         |

세 tarball의 export 조건은 `.js`와 `.d.ts` 확장자로 `dist/index`, `dist/node`, `dist/queue-entry`를 가리킨다. `@fluojs/queue: ^3.0.3`, `nodemailer: ^10.0.9`, `@types/nodemailer: ^8.0.0`의 peer 범위와 세 `optional` 플래그가 보존됐다. tarball manifest에서 `workspace:^`를 치환하는 명령은 `vp pack`이 아니라 `pnpm pack`이다. 설치한 Fluo 의존성은 로컬 tarball에서 가져왔으며 후보에 번들링되지 않았다.

Babel 유지 후보는 바이트나 파일 배치까지 현행과 같지는 않다. 진입점 간 청크를 공유하고 선언과 선언 맵을 통합한다. Pack을 도입하려면 이번에 실행한 import 범위를 넘어 선언 API와 맵의 충실도를 확인하고, 다른 유형의 패키지에서 부수 효과와 외부 의존성을 확인한 뒤 지원 런타임과 릴리스 게이트를 검증해야 한다. 이번 실행은 그 범위를 보장하지 않으며 SMTP 전송, 실제 queue, CJS 또는 다른 Node 버전도 검증하지 않았다. 타입 검사 통과를 런타임 호환의 증거로 보거나 2023-11 변환을 레거시 데코레이터 변환으로 대체하지 않는다.

## 재현

[기여 환경 설정](../../CONTRIBUTING.ko.md#로컬-개발-환경-설정)을 따라 위 소스 리비전에서 frozen install과 패키지 빌드 결과를 준비한다. Git에서 무시되는 scratch 경로에서 작업한다. 로컬 증거 묶음이 있으면 `bash .omo/issue-4802/run.sh`를 실행한다. 실행마다 `.omo/issue-4802` 아래에 새 `run-*` 디렉터리가 생긴다. `summary.jsonl`에 절대 경로가 포함된 정확한 명령, 종료 상태, 원본 출력, tarball, 소비자 lockfile이 연결된다. 실행 스크립트와 증거는 로컬용이며 저장소 입력이 아니다.

증거 묶음 없이 재현하는 절차:

1. 자체 private `package.json`이 있는 도구 전용 prefix에서 `npm install --prefix "$tool" --no-audit --no-fund --save-exact vite-plus@1.12.0`을 실행하고 `"$tool/node_modules/.bin/vp"`를 사용한다. 일회용 workspace의 `packages/` 아래에 `packages/email` 소스, manifest, README, tsconfig를 세 벌 복사한다. 루트 workspace manifest, `workspace:^`를 치환하는 데 필요한 패키지 manifest, 원래 Babel 설정·`clean-dist.mjs`·기본 tsconfig의 경로를 보존한다. frozen install의 `node_modules` 링크는 **빌드에만** 재사용하고 Email의 `dist`는 복사하지 않는다.
2. 기준 복사본에서 `pnpm run build`를 실행하고 `pnpm pack --out "$tarballs/baseline.tgz"`로 묶는다. 두 후보 복사본의 `vite.config.mjs`에 아래 Pack 설정을 넣는다. Babel 유지 후보는 `PACK_BABEL=1 "$vp" pack`, 제거 후보는 `PACK_BABEL=0 "$vp" pack`을 실행한다. 각각 `pnpm pack --out "$tarballs/babel-retained.tgz"`와 `pnpm pack --out "$tarballs/babel-removed.tgz"`로 묶는다. `package.json`은 수정하지 않고 export 자동 생성도 활성화하지 않는다.
3. `tar -tzf`로 파일을 확인하고 `tar -xOzf "$archive" package/package.json`으로 export 대상, 진입점, 범위, optional 플래그를 비교한다. workspace 모듈 해석이 닿지 않는 새 디렉터리마다 Email tarball과 준비한 checkout의 `auth`, `core`, `di`, `diagnostics`, `http`, `notifications`, `persistence`, `runtime`, `validation` 로컬 `file:` tarball을 설치한다. 모든 진입점을 검증할 소비자에는 로컬 `queue`, `redis` tarball, `nodemailer@10.1.4`, frozen `@types/nodemailer`, `ioredis@5.10.0`도 설치한다. `npm install --prefix "$consumer" --ignore-scripts --no-audit --no-fund`를 사용한다. lockfile에서 Fluo 패키지의 `resolved` 값을 확인하고 루트 전용 소비자에서 세 선택적 peer가 해석되지 않는지 검사한다.
4. `NODE_PATH`와 `NODE_OPTIONS`를 비우고 매번 새 Node 프로세스에서 `Symbol.metadata`를 제거한다. `@fluojs/core`를 import해도 해당 심볼이 생성되지 않는지 확인한다. Email 진입점을 동적 import하기 **전에** `@fluojs/core/metadata-preload`를 import한다. 각 namespace의 `Object.keys()`와 실제 로딩 경로를 비교한다. `Object.hasOwn(EmailService, Symbol.metadata)`를 검증하고 `@fluojs/core/internal`의 `getFrameworkServiceIdentity`로 식별자를 읽는다. 이 내부 import는 검증용이며 애플리케이션 API가 아니다.
5. 각 소비자에 TypeScript `6.0.2`와 `@types/node@22.19.15`를 설치한다. `root.mts`에서 `EmailService`, `EmailTransport`, Core preload를 import한다. peer가 있는 소비자의 `subpaths.mts`에서 `/queue`의 `EmailNotificationQueueJob`과 `EmailNotificationsQueueWorker`를 import하고, 실제 `nodemailer.createTransport(...)` 결과를 `NodemailerTransporter`로 `/node`의 `NodemailerEmailTransport.create`에 넘긴다. `node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck false --module NodeNext --types node --listFiles --pretty false root.mts`로 검사한다(peer가 있으면 `subpaths.mts`도 추가). 모든 선언이 소비자 내부에서 해석됐는지, Email export 선언 파일을 실제로 읽었는지 확인한다.

아래는 측정에 사용한 Pack 설정이다. `PACK_ROOT`에는 frozen Babel과 설정이 있는 준비된 checkout의 절대 경로를 지정한다.

```js
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.PACK_ROOT;
const babel = process.env.PACK_BABEL === '1'
  ? await import(pathToFileURL(join(root, 'node_modules/@babel/core/lib/index.js')).href)
  : undefined;

export default {
  pack: {
    entry: { index: 'src/index.ts', 'queue-entry': 'src/queue-entry.ts', node: 'src/node.ts' },
    format: 'esm',
    target: 'es2022',
    fixedExtension: false,
    deps: { neverBundle: true },
    sourcemap: false,
    dts: true,
    plugins: babel ? [{
      name: 'fluo-babel-2023-11',
      transform: {
        order: 'pre',
        filter: { id: /\/src\/(?!.*\.d\.ts$).*\.ts$/u },
        async handler(code, id) {
          const result = await babel.transformAsync(code, {
            filename: id,
            configFile: join(root, 'tooling/babel/babel.config.cjs'),
            babelrc: false,
            sourceMaps: true,
          });
          if (result?.code == null || !result.map) throw new Error(`No Babel output for ${id}`);
          return { code: result.code, map: result.map, moduleType: 'js' };
        },
      },
    }] : [],
  },
};
```

필드 실험은 tarball을 만든 다음 따로 실행한다. 기준에서는 같은 Babel 설정으로 아래 파일을 컴파일한다. 두 후보에서는 Pack의 `entry`를 `{ field: 'src/field.ts' }`, `dts`를 `false`, `outDir`을 `'probe-dist'`로만 바꾼다. 루트 소비자에서 preload를 먼저 적용하고 생성된 `field.js`를 import한 후 `FieldProbe`를 인스턴스화한다. 필드값과 이벤트 순서, `FieldProbe[Symbol.metadata].packProbe`를 비교한다. 음성 대조군에서는 preload 없이도 Babel이 `Symbol.for('Symbol.metadata')` fallback에 기록할 수 있지만, 이 키는 Core preload가 쓰는 `Symbol.for('fluo.symbol.metadata')`와 다르다.

```ts
export const events: string[] = [];

function decorate(_value: undefined, context: ClassFieldDecoratorContext<FieldProbe, string>) {
  if (!context.metadata) throw new Error('Missing decorator metadata');
  context.metadata.packProbe = context.name;
  context.addInitializer(function () {
    events.push(`extra:${this.label}`);
  });
  return (value: string) => {
    events.push(`init:${value}`);
    return `${value}!`;
  };
}

export class FieldProbe {
  @decorate label = 'seed';
  next = events.push(`next:${this.label}`);
}
```

기존 회귀 테스트는 `packages/vite`에서 패키지 로컬 설정으로 실행한다. workspace Vitest `4.1.12`와 Vite `8.2.4`에서 두 파일의 테스트 다섯 개가 모두 통과했다.

```sh
pnpm exec vitest run -c vitest.config.ts --maxWorkers=1 \
  src/vite8-rolldown.test.ts src/declaration-boundary.test.ts
```
