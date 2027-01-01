# @fluojs/jwt

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

`JwtPrincipal`은 `@fluojs/auth`의 공유 `Principal`을 확장합니다. claims 검증·정규화와 refresh rotation/replay는 JWT 책임으로 유지하며 HTTP credential·guard·refresh 교환의 canonical 소유자는 `@fluojs/auth-http`입니다. 기존 Passport import도 호환됩니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

HTTP에 독립적인 JWT 토큰 코어로, 액세스 토큰의 서명 및 검증을 담당하며 검증된 결과를 정규화된 `JwtPrincipal` 객체로 변환합니다.

<a id="사용-시점"></a>

## 개요

- 백엔드 애플리케이션에서 JWT 액세스 토큰을 발행하거나 검증해야 할 때.
- 토큰의 클레임 형식과 관계없이 `JwtPrincipal` (주체, 역할, 스코프) 형태의 일관된 사용자 정보를 얻고 싶을 때.
- 재사용 감지 기능이 포함된 리프레시 토큰 로테이션을 구현할 때.

## 설치

```bash
npm install @fluojs/jwt
```

## 빠른 시작

아래는 등록과 service 사용 fragment입니다. 앱 module graph에 등록하고 예제 secret을 애플리케이션 소유 signing key로 교체하세요. Sign/verify 블록의 `jwt`는 등록된 `JwtService`를 주입받은 인스턴스입니다. 앱 bootstrap과 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따릅니다.

### 모듈 등록

서명 키와 정책을 사용하여 JWT 모듈을 설정합니다.

JWT 지원은 `JwtModule.forRoot(...)` 또는 `JwtModule.forRootAsync(...)`를 통해 등록합니다.

```typescript
import { Module } from '@fluojs/core';
import { JwtModule } from '@fluojs/jwt';

@Module({
  imports: [
    JwtModule.forRoot({
      algorithms: ['HS256'],
      secret: 'your-secure-secret',
      issuer: 'my-api',
      audience: 'my-app',
      accessTokenTtlSeconds: 3600,
    }),
  ],
})
export class AuthModule {}
```

## 핵심 API

`JwtModule.forRoot` · `JwtService` · `JwksClient` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

비동기 등록은 요청별 검증 옵션이 아니라 모듈 설정을 결정합니다.

## 오류 판별

JWT 오류가 패키지 경계를 넘으면 안정적인 `code`와 함께 `isJwtError(...)`를 사용하세요. 이 함수는 버전이 있는 JWT 소유자 규약을 검증하고 브랜드가 없는 유사 객체나 호환되지 않는 버전을 거부합니다. Passport 내장 전략도 이 경로로 호환되는 중복 사본의 만료/유효하지 않음 분류를 보존합니다.

## 호환되는 서비스 사본

`JwtService`, signer, verifier 및 refresh-token 서비스 클래스는 호환되는 동일 realm 사본 사이의 일반 class injection을 지원합니다. JWT option token은 격리된 상태를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주입된-설정을-사용하는-비동기-등록"></a>[주입된 설정을 사용하는 비동기 등록](./docs/guides/registration.ko.md)
- <a id="토큰-서명-및-검증"></a>[토큰 서명 및 검증](./docs/guides/sign-and-verify.ko.md)
- <a id="일반적인-패턴"></a><a id="비대칭-서명-rs256es256"></a><a id="주체-정규화-principal-normalization"></a><a id="원격-jwks-검증"></a>[서명, 검증과 JWKS](./docs/guides/signing.ko.md)
- <a id="passport-refresh-교환"></a><a id="리프레시-토큰"></a>[Passport refresh 교환 · 리프레시 토큰](./docs/guides/refresh.ko.md)
- <a id="설정-가드레일"></a><a id="node-런타임-경계"></a><a id="decode-trust-boundary"></a>[설정 가드레일](./docs/reference/options.ko.md)
- <a id="공개-api-개요"></a><a id="주요-클래스"></a><a id="타입"></a><a id="에러와-diagnostics"></a><a id="마이그레이션"></a>[공개 API](./docs/reference/api.ko.md)
- [원격 JWKS 검증](./docs/remote-jwks.ko.md)

## 관련 패키지

- `@fluojs/passport`: 이 코어 패키지를 사용하여 가드와 전략을 실행하는 인증 계층입니다.
- `@fluojs/config`: 환경별로 비밀 키와 JWT 옵션을 관리할 때 권장되는 패키지입니다.

<a id="예제-소스"></a>

## 예제

- `packages/jwt/src/module.test.ts`: 모듈 등록 및 DI 패턴 예제.
- `packages/jwt/src/signing/signer.test.ts`: 토큰 서명 예제.
- `integration-apps/auth-jwt-passport/src/auth/auth.service.ts`: 실제 토큰 발행 구현 예제.
