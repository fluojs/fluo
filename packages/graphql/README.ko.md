# @fluojs/graphql

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 데코레이터 기반 GraphQL 통합 패키지입니다. **GraphQL Yoga**를 기반으로 설계되었으며, 깊은 DI 통합과 퍼스트 파티 DataLoader 지원을 통해 고성능의 명세 준수 GraphQL 실행 파이프라인을 제공합니다.

<a id="사용-시점"></a>

## 개요

- TypeScript 데코레이터를 사용하여 타입 안전한 GraphQL API를 구축할 때 (**Code-first**).
- 기존의 executable `GraphQLSchema` 객체를 fluo 애플리케이션에 통합할 때.
- GraphQL resolver 내에서 request-scoped provider를 포함한 원활한 의존성 주입이 필요할 때.
- GraphQL operation 범위 **DataLoader** 패턴을 사용하여 효율적인 데이터 페칭을 수행할 때.

## 설치

```bash
pnpm add @fluojs/graphql graphql graphql-yoga
```

`@fluojs/graphql`은 선택적 GraphQL-over-WebSocket subscription을 위해 `ws@^8.21.0`을 포함합니다. 업그레이드할 때 application lockfile을 갱신해 패치된 package-owned WebSocket runtime이 설치되도록 하세요. 애플리케이션이 `ws`를 직접 import하지 않는 한 별도로 추가할 필요는 없습니다.

이 패키지는 패치된 GraphQL Tools 의존성(`@graphql-tools/utils` >=12.0.1)을 포함하는 `graphql-yoga@^5.24.5`와 `graphql@^16.13.1`을 요구합니다. 업그레이드할 때 application lockfile을 갱신하세요. Workspace 전용 override는 필요하지 않습니다. 기존 module registration, resolver, subscription API는 호환성을 유지합니다.

`@fluojs/graphql`의 검증된 런타임은 Node.js `^24.11.0 || ^26.0.0`입니다. 패키지 전체에 적용되는 `engines.node` 제약은 선언하지 않습니다. Bun, Deno, Cloudflare Workers는 여전히 지원하지 않습니다.

패키지를 import하거나 `GraphqlModule`을 등록할 때는 WebSocket 전송 모듈을 로드하지 않습니다. 부트스트랩 시에는 `node:module`을 사용하는 대신 변경 가능한 GraphQL 헬퍼를 직접 import합니다. WebSocket 구독을 활성화할 때만 `graphql-ws`와 `ws`를 로드하며, 이때는 upgrade를 지원하는 Node HTTP/S 어댑터가 필요합니다.

## 빠른 시작

첫 async 등록 블록은 아래 완전한 HTTP 예제의 등록 부분을 대체하는 fragment입니다. `Module`, `GraphqlModule` import와 먼저 선언된 `HelloResolver`를 같은 scope에 두고 사용하세요. 완전한 예제에는 `@fluojs/core`, `@fluojs/runtime`, `@fluojs/platform-nodejs`도 직접 설치하고 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 decorator 설정을 적용하세요.

`GraphqlModule.forRoot(...)`를 등록하고 표준 데코레이터를 사용하여 resolver를 정의합니다. GraphQL 등록 전에 명시적인 application graph 의존성에서 module option을 해석해야 한다면 `GraphqlModule.forRootAsync({ inject, useFactory })`를 사용하세요.

`forRootAsync(...)`는 GraphQL lifecycle이 시작되기 전에 application context마다 factory를 한 번 해석합니다. 명시적인 `inject` token과 `useFactory`만 지원하며 NestJS 스타일의 `imports`, `useClass`, `useExisting`, 암시적 discovery는 거부합니다.

```typescript
class GraphqlSettings {
  graphiql = true;
}

@Module({
  imports: [
    GraphqlModule.forRootAsync({
      inject: [GraphqlSettings],
      useFactory: async (settings) => ({
        graphiql: settings.graphiql,
      }),
    }),
  ],
  providers: [GraphqlSettings, HelloResolver],
})
export class AppModule {}
```

별도 예제 앱 없이 이 빠른 시작에서 비동기 등록 방법을 확인할 수 있습니다.
Resolver class는 application module의 `providers`에 등록하세요. 선택적인 `resolvers` 배열은 이미 등록된 resolver provider 중에서 고르는 allowlist일 뿐입니다. 모든 등록 resolver를 발견하려면 생략하거나 `[]`를 전달하세요.

Code-first resolver discovery 대신 schema-first 통합을 원하면 executable `GraphQLSchema`를 `schema`로 전달할 수도 있습니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { Module } from '@fluojs/core';
import { NodeHttpApplicationAdapter, createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
import { GraphqlModule, Query, Resolver, Arg } from '@fluojs/graphql';

class HelloInput {
  @Arg('name')
  name = '';
}

@Resolver()
class HelloResolver {
  @Query({ input: HelloInput })
  hello(input: HelloInput): string {
    return `Hello, ${input.name}!`;
  }
}

@Module({
  imports: [
    GraphqlModule.forRoot()
  ],
  providers: [HelloResolver]
})
class AppModule { }

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  logger: createConsoleApplicationLogger(),
});
await app.listen();
// curl -X POST http://localhost:3000/graphql \
//   -H "Content-Type: application/json" \
//   -d '{"query": "{ hello(name: \"fluo\") }"}'
```

NestJS에서 이전하나요? Resolver authorization, schema nullability, scope, subscription을 옮기기 전에 [NestJS → fluo Migration Map](../../docs/getting-started/migrate-from-nestjs.ko.md#graphql-마이그레이션-경계)을 읽으세요.

## 핵심 API

`GraphqlModule.forRoot` · `Resolver` · `Args` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

`@Args()`, `@Parent()`, `@Context()`는 매개변수가 아닌 메서드에 적용합니다. 인덱스는 0부터 시작합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="핵심-기능"></a><a id="code-first-resolvers"></a><a id="object-field-resolver"></a>[코드 우선 리졸버](./docs/guides/resolvers.ko.md)
- <a id="graphql-operation-범위-dataloaders"></a>[GraphQL Operation 범위 DataLoaders](./docs/guides/data-loaders.ko.md)
- <a id="운영-가드레일"></a>[운영 가드레일](./docs/reference/operations.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="resolver-lifecycle-계약"></a><a id="프로토콜-지원"></a>[Resolver Lifecycle 계약](./docs/concepts/lifecycle.ko.md)

## 관련 패키지

- `@fluojs/core`: 핵심 DI 및 모듈 시스템.
- `@fluojs/http`: 기반 HTTP 추상화.
- `@fluojs/validation`: GraphQL 입력을 위한 통합 DTO 검증.

<a id="예제-소스"></a>

## 예제

- `../../integration-apps/graphql/README.ko.md`: module registration, resolver discovery, operation 범위 DataLoader 사용, SSE subscription을 다루는 공식 실행 가능 애플리케이션입니다.
- `packages/graphql/src/module.test.ts`: 모듈 등록, resolver 실행, request-scoped container, subscription, guardrail 기본값을 다루는 통합 테스트 및 사용 예제.
- `packages/graphql/src/field-resolver-input.test.ts`: Object field DTO input의 HTTP, request scope, validation, scalar/list argument, subscription, binding collision을 실행 가능한 형태로 검증하는 테스트.
- `packages/graphql/src/runtime-support.test.ts`: 패키지가 `engines.node`를 선언하지 않으며 필수 의존성이 지원하는 Node.js 범위를 제한하지 않는지 검증합니다.
- `packages/graphql/field-resolver-rfc.md`: Object field resolver의 구현된 계약과 후속 범위.
