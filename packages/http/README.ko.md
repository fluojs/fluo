# @fluojs/http

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 공통 런타임 패키지는 Bun/Workers consumer에 Node 설치 제약을 전파하지 않도록 `engines.node`를 생략합니다. 기능별 지원과 Node 버전 범위는 [런타임 정책](../../docs/reference/node-support.ko.md#portable-package-boundaries)을 따릅니다.

`Principal`의 선언 소유자는 `@fluojs/auth`이며 HTTP는 같은 mutable 계약을 re-export합니다. 인증 guard·credential·challenge는 `@fluojs/auth-http`가 소유하므로 HTTP에서 integration으로 역의존하지 않습니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

라우트 메타데이터를 DTO 바인딩, 검증, 가드, 인터셉터, 응답 작성으로 이어지는 요청 파이프라인으로 바꾸는 HTTP 실행 레이어입니다.

<a id="사용-시점"></a>

## 개요

- `@Controller`, `@Get`, `@Post` 같은 데코레이터로 REST 스타일 엔드포인트를 선언할 때
- `@FromBody`, `@FromPath`, `@FromQuery`로 요청 데이터를 DTO에 바인딩할 때
- 가드, 인터셉터, 미들웨어를 예측 가능한 요청 라이프사이클에 얹고 싶을 때
- 현재 요청을 `RequestContext`로 깊은 호출 스택에서 접근하고 싶을 때

## 설치

```bash
npm install @fluojs/http
```

## 빠른 시작

아래는 DTO/controller 선언 fragment입니다. `@fluojs/validation`도 설치하고 `UserController`를 앱 module의 `controllers`에 등록하세요. HTTP listener와 decorator 설정을 포함한 시작 경로는 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따릅니다.

```ts
import { Controller, FromBody, FromPath, Get, Post, RequestDto } from '@fluojs/http';
import { IsString, MinLength } from '@fluojs/validation';

class CreateUserDto {
  @FromBody()
  @IsString()
  @MinLength(3)
  name = '';
}

class FindUserParamsDto {
  @FromPath('id')
  id = '';
}

@Controller('/users')
export class UserController {
  @Post('/')
  @RequestDto(CreateUserDto)
  create(input: CreateUserDto) {
    return { id: '1', name: input.name };
  }

  @Get('/:id')
  @RequestDto(FindUserParamsDto)
  getById(input: FindUserParamsDto) {
    return { id: input.id, name: 'John Doe' };
  }
}
```

데코레이터가 붙은 DTO 필드는 위 예시처럼 초기화하거나 optional로 선언하세요. `name!: string` 같은 definite assignment assertion은 Fluo가 제공하는 Babel decorator 설정에서 컴파일되지 않습니다. 해당 설정은 데코레이터가 붙은 클래스의 definitely assigned field를 `Definitely assigned fields cannot be initialized here, but only in the constructor` 오류로 거부합니다.

## 핵심 API

`Controller` · `Get` · `Post` · `RequestDto` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

오류 응답은 기본적으로 JSON입니다. HTML 오류 문서를 사용하려면 애플리케이션에서 공급자를 등록하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="정적-에셋-제공"></a>[정적 에셋 제공](./docs/guides/static-assets.ko.md)
- <a id="선택적-route-path"></a><a id="라우트-경로-계약"></a><a id="custom-http-method-계약"></a><a id="versioning"></a>[경로와 메서드, 버전 선택](./docs/guides/routing.ko.md)
- <a id="cors-origin-variance"></a><a id="이식-가능한-헤더-helper"></a>[CORS와 공통 헤더 처리](./docs/guides/headers.ko.md)
- <a id="content-negotiation"></a>[콘텐츠 협상](./docs/guides/content-negotiation.ko.md)
- <a id="주요-패턴"></a><a id="명시적-입력-정책"></a><a id="standard-schema-output-binding"></a>[명시적 입력 정책](./docs/guides/input-policies.ko.md)
- <a id="가드와-인터셉터"></a>[가드와 인터셉터](./docs/guides/guards.ko.md)
- <a id="request-observer"></a><a id="access-logging"></a>[요청 관찰자와 접근 로그](./docs/guides/observability.ko.md)
- <a id="비동기-요청-컨텍스트"></a><a id="request-context-helper"></a>[비동기 요청 컨텍스트 · Request context helper](./docs/guides/request-context.ko.md)
- <a id="응답-쿠키"></a>[응답 쿠키](./docs/guides/response-cookies.ko.md)
- <a id="early-hints"></a>[Early Hints 응답](./docs/guides/early-hints.ko.md)
- <a id="http-owned-react-navigation"></a>[HTTP가 처리하는 React 탐색](./docs/guides/react-navigation.ko.md)
- <a id="http-error-representations"></a>[HTTP 오류 응답 형식](./docs/guides/error-responses.ko.md)
- <a id="프록시-뒤의-속도-제한"></a>[프록시 뒤의 속도 제한](./docs/guides/proxies.ko.md)
- <a id="서버-전송-이벤트"></a>[서버 전송 이벤트](./docs/guides/streaming.ko.md)
- <a id="opt-in-head-selection"></a>[HEAD 라우팅 활성화](./docs/guides/head-requests.ko.md)
- <a id="conditional-requests"></a>[조건부 요청](./docs/guides/conditional-requests.ko.md)
- <a id="바이트-범위-응답"></a>[바이트 범위 응답](./docs/guides/byte-ranges.ko.md)
- <a id="progressive-native-http-forms"></a>[기본 HTTP 폼의 점진적 향상](./docs/guides/native-forms.ko.md)
- <a id="realtime-adapter-capabilities"></a><a id="bun-decorator-bundling-compatibility"></a><a id="공개-api"></a><a id="portable-서브경로-fluojshttpportable"></a><a id="내부-서브경로-fluojshttpinternal"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="type-only-converter-wire-input"></a>[변환기의 전송 입력 타입](./docs/reference/converters.ko.md)
- <a id="bounded-body-parser-policy"></a><a id="adapter-capability-matrix"></a>[요청 본문 파서의 크기 제한](./docs/reference/body-parser.ko.md)
- <a id="fast-path-observability"></a>[빠른 경로 관측](./docs/concepts/fast-path.ko.md)
- <a id="요청-정리와-런타임-이식성"></a><a id="multipart-dto-필드"></a><a id="호환-가능한-중복-사본"></a>[요청 정리와 런타임 이식성](./docs/concepts/request-cleanup.ko.md)
- [SSE 정리와 스트리밍 세부 동작](./docs/server-sent-events.ko.md)

[Progressive native HTTP forms](../../docs/contracts/react-progressive-forms.ko.md)

[React Navigation Payload Contract](../../docs/contracts/react-navigation-payload.ko.md)

## 관련 패키지

- `@fluojs/core`: 컨트롤러, 라우트, DTO 메타데이터를 저장합니다.
- `@fluojs/validation`: HTTP 바인딩 이후 DTO를 검증합니다.
- `@fluojs/runtime`: 부트스트랩 중 디스패처를 조립합니다.
- `@fluojs/passport`: 같은 가드 체인 안에서 인증을 연결합니다.

<a id="예제-소스"></a>

## 예제

- `integration-apps/realworld-api/src/users/create-user.dto.ts`
- `integration-apps/auth-jwt-passport/src/auth/auth.controller.ts`
- `packages/http/src/dispatch/dispatcher.test.ts`
