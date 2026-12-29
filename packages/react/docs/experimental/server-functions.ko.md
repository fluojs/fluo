# Experimental Server Functions

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./server-functions.md)

`createReactServerFunctionRegistry(...)`는 server-only action을 정의하고 HMAC-SHA-256 reference를 발급하며
호출을 검증합니다. Router를 직접 만들지는 않습니다. 명시적인 일반 fluo `@Post(...)` route에
`registry.invoke(context)`를 mount해야 module middleware, route/controller guard, interceptor,
request-scoped provider, request observer, error envelope, adapter response writing이 기존 HTTP lifecycle에
남습니다.

```ts
import {
  BadRequestException,
  Controller,
  Post,
  type RequestContext,
  UnauthorizedException,
} from '@fluojs/http';
import { createReactServerFunctionRegistry } from '@fluojs/react/experimental/rsc';

const actions = createReactServerFunctionRegistry({
  actions: {
    updateProfile(args, context) {
      const subject = context.principal?.subject;
      if (subject === undefined) {
        throw new UnauthorizedException();
      }
      const name = args[0];
      if (typeof name !== 'string') {
        throw new BadRequestException('Profile name must be a string.');
      }
      return { name, subject, updated: true };
    },
  },
  allowedOrigins: ['https://app.example.com'],
  crypto: globalThis.crypto,
  secret: serverFunctionSecret,
  maxBodyBytes: 64 * 1024,
});

export const updateProfileReference = await actions.createReference('updateProfile');

@Controller('/_fluo')
class ReactActionController {
  @Post('/actions')
  invoke(_input: undefined, context: RequestContext) {
    return actions.invoke(context);
  }
}
```

Server action module을 client bundle에서 import하지 말고 발급한 reference를 신뢰할 수 있는 client
bootstrap data로 전달하세요. 그다음 명시적인 endpoint와 application-owned fetch implementation으로
callable을 만듭니다.

```ts
import { createReactServerFunctionClient } from '@fluojs/react/experimental/rsc';

const updateProfile = createReactServerFunctionClient({
  endpoint: '/_fluo/actions',
  fetch: globalThis.fetch,
  reference: bootstrap.serverFunctions.updateProfile,
});

await updateProfile('Ada');
```

모든 argument를 신뢰할 수 없는 값으로 취급하세요. Authorization은 각 action 내부 또는 명시적인 endpoint를
감싸는 guard에서 수행해야 하며, 유효한 reference 자체는 authorization이 아닙니다. Action handler는 활성
`RequestContext`를 받으므로 `context.container`에서 request-scoped provider를 resolve하고 request-local
state를 격리할 수 있습니다. Server Functions는 mutation 지향 integration point이며 query loader, client
data cache, DTO validation/guard/middleware/interceptor/request scope/observability 우회 수단이 아닙니다.

Transport security contract는 의도적으로 명시적입니다.

- Action id는 `[A-Za-z0-9_-]{1,128}`과 일치합니다. Reference는 id를 노출하지만 최소 32 byte의
  application-owned secret을 사용한 HMAC-SHA-256으로 무결성을 보호합니다. Secret rotation은 기존
  reference를 무효화하며 action name을 암호화하지는 않습니다.
- Request는 `application/json`, `x-fluo-react-action: 1`, `allowedOrigins`에 포함된 정확한 HTTP(S)
  `Origin`을 사용해야 합니다. Custom header는 browser cross-origin 호출을 non-simple request로 만들고,
  origin allowlist가 CSRF policy를 제공합니다.
- `maxBodyBytes` 기본값은 64 KiB입니다. Adapter가 `rawBody`를 노출하면 정확한 byte를 사용하고, 그렇지 않으면
  normalized body를 측정합니다. Network body가 JSON parsing 전에 거부되도록 platform adapter의 pre-parse
  body limit을 같거나 더 작은 값으로 설정하세요.
- Argument와 result는 `null`, boolean, finite number, string, dense array, plain object만 허용합니다.
  Circular value, sparse array, symbol/non-enumerable property, prototype-sensitive key, class instance,
  `undefined`, `bigint`, non-finite number는 거부합니다. Nesting 기본값은 32이고 128보다 크게 설정할 수 없습니다.
- Result serialized limit 기본값은 1 MiB이며 client response도 기본 1 MiB로 제한합니다.

예상 가능한 실패는 기존 fluo HTTP error envelope와 stable code를 사용합니다.

| Condition | Status | Code |
| --- | ---: | --- |
| malformed request shape | 400 | `REACT_SERVER_FUNCTION_INVALID_REQUEST` |
| unsafe arguments | 400 | `REACT_SERVER_FUNCTION_ARGUMENT_SERIALIZATION_FAILED` |
| missing/invalid request marker | 403 | `REACT_SERVER_FUNCTION_CSRF_REJECTED` |
| missing/unapproved origin | 403 | `REACT_SERVER_FUNCTION_ORIGIN_REJECTED` |
| invalid, tampered, retired action reference | 404 | `REACT_SERVER_FUNCTION_ACTION_NOT_FOUND` |
| oversized request | 413 | `REACT_SERVER_FUNCTION_PAYLOAD_TOO_LARGE` |
| non-JSON content type | 415 | `REACT_SERVER_FUNCTION_UNSUPPORTED_MEDIA_TYPE` |
| unsafe action result | 500 | `REACT_SERVER_FUNCTION_RESULT_SERIALIZATION_FAILED` |
| oversized action result | 500 | `REACT_SERVER_FUNCTION_RESULT_TOO_LARGE` |

이 prototype은 `"use server"` scan, module transform, export discovery, reference 자동 생성, action id 암호화,
database mutation convention을 제공하지 않습니다. Stable root와 `@fluojs/react/client`는 모든 Server
Function code에서 계속 격리됩니다.
