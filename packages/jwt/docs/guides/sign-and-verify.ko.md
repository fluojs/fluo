# 토큰 서명 및 검증

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./sign-and-verify.md)

애플리케이션 토큰 발급과 검증에는 `JwtService`를 주입합니다.

```typescript
import { JwtService } from '@fluojs/jwt';

// 서명 (Sign)
const token = await jwt.sign(
  { roles: ['admin'], scopes: ['read:profile'] },
  { subject: 'user-123' },
);

// 검증 (Verify)
const principal = await jwt.verify(token, { audience: 'my-app' });
// principal: { subject: 'user-123', roles: ['admin'], scopes: ['read:profile'], ... }
```

`JwtService.verify(token, policy?)`는 항상 `JwtPrincipal`을 반환합니다. claims-only 호출자는 `await jwt.verify<T>(token)`에서 `(await jwt.verify(token)).claims`로 이전하고, 호출별 `algorithms`, `audience`, `issuer`, `clockSkewSeconds`, `maxAge`, `requireExp`는 optional policy로 전달하세요. `JwtService.decode()`는 권한 확인 대체가 아닌 비검증 inspection으로만 남습니다.

`JwtService.sign(payload, { expiresIn })`를 사용할 때는 payload 안에 기존 `exp` 값이 있더라도 호출 시점의 `expiresIn` 재정의가 항상 우선합니다. 따라서 토큰 수명은 호출 위치에서 결정적으로 제어됩니다. `expiresIn`은 초 단위의 0 이상 숫자 또는 `60s`, `15m`, `1h`, `7d` 같은 짧은 duration 문자열을 받을 수 있습니다. 숫자 초 값은 JWT NumericDate의 소수 정밀도를 보존하며, 문자열 duration은 기존처럼 정수 초 리터럴로 처리됩니다.
