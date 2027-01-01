# @fluojs/serialization

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 공통 런타임 패키지는 Bun/Workers consumer에 Node 설치 제약을 전파하지 않도록 `engines.node`를 생략합니다. 기능별 지원과 Node 버전 범위는 [런타임 정책](../../docs/reference/node-support.ko.md#portable-package-boundaries)을 따릅니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

fluo를 위한 클래스 기반 응답 직렬화 및 데코레이터 인지형 재귀 출력 가공 엔진입니다.

<a id="사용-시점"></a>

## 개요

- output DTO가 제어된 일부 필드만 노출해야 할 때
- password hash나 내부 identifier 같은 민감한 값이 response boundary를 벗어나면 안 될 때
- response data가 serialization 중 lightweight synchronous transform을 거쳐야 할 때
- HTTP interceptor가 같은 serialization rule을 자동으로 적용하게 하고 싶을 때

## 설치

```bash
pnpm add @fluojs/serialization
```

## 빠른 시작

```ts
import { Expose, Exclude, Transform, serialize } from '@fluojs/serialization';

class UserEntity {
  @Expose()
  id = '';

  @Expose()
  @Transform((value) => String(value).toUpperCase())
  username = '';

  @Exclude()
  passwordHash = '';
}

const user = Object.assign(new UserEntity(), {
  id: '1',
  username: 'fluo',
  passwordHash: 'secret',
});

console.log(serialize(user));
// { id: '1', username: 'FLUO' }
```

## 핵심 API

`serialize` · `Expose` · `Transform` · `SerializerInterceptor` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

`serialize()`는 모든 말단 값을 JSON 기본형으로 변환하지 않습니다. 응답을 보내기 전에 JSON 이외의 값을 확인하세요.

## 데코레이터 메타데이터 사전 로드

`@fluojs/serialization`은 import side effect로 `Symbol.metadata`를 설치하지 않습니다. 대상 runtime이 이를 기본 제공하지 않는다면 `@Expose()`, `@Exclude()`, `@Transform()`으로 decorate한 클래스를 평가하는 module을 import하기 전에 설치하세요.

```ts
// preload.ts — 이 파일을 애플리케이션 entrypoint로 설정합니다.
import { ensureMetadataSymbol } from '@fluojs/core';

ensureMetadataSymbol();
await import('./bootstrap.js');
```

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="노출-전용-출력-dto"></a><a id="값-변환"></a><a id="http-인터셉터와-함께-사용"></a>[노출 전용 출력 DTO](./docs/guides/dto.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="순환-참조-처리"></a><a id="상속된-데코레이터-계약"></a><a id="일반-객체-안전성"></a><a id="비json-leaf-값"></a>[순환 참조 처리](./docs/concepts/serialization.ko.md)

## 관련 패키지

- `@fluojs/http`: HTTP handler에 `SerializerInterceptor`를 적용합니다.
- `@fluojs/validation`: input-side DTO materialization과 validation을 담당합니다.

<a id="예제-소스"></a>

## 예제

- `packages/serialization/src/serialize.test.ts`
- `packages/serialization/src/serializer-interceptor.test.ts`
