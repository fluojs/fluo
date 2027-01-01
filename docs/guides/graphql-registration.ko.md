# GraphQL 서비스 등록

[English](./graphql-registration.md)

`@fluojs/graphql`의 대상은 Node.js `^24.11.0 || ^26.0.0`입니다. Bun, Deno, Workers는 GraphQL 호스트로 지원하지 않습니다.

### 비동기 Module Option 해석

`GraphqlModule.forRootAsync`의 `inject`와 `useFactory`로 앱 그래프에서 옵션을 해석합니다. NestJS dynamic module의 `imports`, `useClass`, `useExisting`은 지원하지 않습니다.

### NestJS 마이그레이션 경계

<!-- fluo:graphql-nestjs-migration: principal=before-graphql; connection-params=untrusted-record; endpoint=fixed-/graphql; nest-path-option=unsupported; root-signature=input-context; decorator-targets=public-instance; private-static-targets=rejected; output-nullability=explicit; root-default=nullable; root-required=nullable-false; arg-nullability=nullable; resolver-scope=request; operation-disposal=completion-or-disconnect; async-iterable-cleanup=application-owned; field-resolver=code-first; schema-first-field-resolver=unsupported; nest-dynamic-module=unsupported; parameter-decorators=unsupported -->

`/graphql` 진입 전에 인증하고 subscription 연결 파라미터는 신뢰하지 마세요. Code-first field resolver에는 공개 인스턴스 메서드를 사용합니다. `@FieldResolver({ input: ArgsDto })`는 입력 타입을 선언합니다. `@Parent`, `@Context`, `@Args`는 파라미터 데코레이터가 아닌 메서드 바인딩입니다. 완료되거나 연결이 끊기면 앱 소유 async iterable을 정리하세요. [마이그레이션 표](../getting-started/migrate-from-nestjs.ko.md#graphql-마이그레이션-경계)를 참고하세요.
