# HTTP binder composition

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./binders.md)

**범위와 입력:** `BootstrapApplicationOptions`, `CreateApplicationOptions`는
`binder?: (defaultBinder: Binder) => Binder`를 받습니다. Bootstrap API는
`@fluojs/runtime`, `Binder` 계약과 `StandardSchemaBinder`는 `@fluojs/http`에서
import합니다. 생략하면 기존 default HTTP binding pipeline을 유지합니다.
`CreateApplicationContextOptions`는 `binder`를 제외합니다. 순수 DI context는
HTTP dispatcher를 생성하지 않습니다.

동기 factory는 request마다가 아니라 runtime이 dispatcher를 조립할 때 HTTP
application bootstrap마다 한 번 실행됩니다. Global `converters`가 이미
설정된 default binder를 받습니다. 별개의 default를 만들어 설정을 잃지 말고
일반 DTO를 제공받은 binder로 위임하세요. 반환한 binder는 application의
dispatcher가 재사용합니다.

다음 bootstrap fragment는 controller가 등록된 기존 `AppModule`을 전제로 합니다.
[완전한 schema route 예제](../../../http/docs/guides/input-policies.ko.md#standard-schema-output-binding)도
참고하세요.

```typescript
import { StandardSchemaBinder } from '@fluojs/http';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.js';

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ host: '127.0.0.1', port: 3000 }),
  binder: (defaultBinder) => new StandardSchemaBinder(defaultBinder),
});
await app.listen();
```

`FluoFactory.create(AppModule, options)`도 같은 factory를
받습니다. 기존 `converters`는 `binder`와 함께 지정할 수 있고 일반 DTO의
fallback을 통해 계속 실행됩니다. Schema token은 대신 schema의
conversion/default rule을 사용합니다. 이 callback 자리에 binder instance나
async factory를 전달하지 마세요.

**실패와 소유권:** 호출 가능한 `bind` method가 없는 결과는 bootstrap을
`TypeError`로 reject합니다. Factory 예외는 기존 bootstrap-failure cleanup을
거쳐 전파됩니다. Runtime은 binder를 연결하지만 binder disposal hook을 추가하지
않습니다. Application-owned 외부 resource에는 기존 lifecycle 등록이 필요합니다.
종료는 host가 소유하고 `app.close()`를 호출합니다. 위 fragment는 process
signal을 등록하지 않습니다. 이 option은 native body parsing이나 HEAD 동작을
바꾸지 않습니다. Projection, validation error, request 순서는 HTTP가 소유합니다.
HTTP의 [입력 정책 계약](../../../http/docs/guides/input-policies.ko.md#명시적-입력-정책)을 참고하세요.

**근거:** [`src/types.ts`](../../src/types.ts), [`src/bootstrap.ts`](../../src/bootstrap.ts),
[`packages/testing/src/input-materialization.e2e.test.ts`](../../../testing/src/input-materialization.e2e.test.ts)는 option, composition,
application boundary 회귀의 확인 위치입니다.
