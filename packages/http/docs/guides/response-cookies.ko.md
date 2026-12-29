# 응답 쿠키

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./response-cookies.md)

adapter 고유 응답 API 대신 이식 가능한 `setCookie()`와 `clearCookie()` helper를 사용하세요. 각 호출은 독립적인 `Set-Cookie` field 하나를 작성하므로, 반복 호출은 순서를 보존하며 comma-folding되지 않습니다.

```ts
import { clearCookie, setCookie } from '@fluojs/http';

setCookie(context.response, 'session', sessionToken, {
  httpOnly: true,
  maxAgeSeconds: 60 * 60,
  path: '/',
  sameSite: 'lax',
  secure: true,
});

clearCookie(context.response, 'session', {
  path: '/',
});
```

`maxAgeSeconds`는 모든 adapter에서 음수가 아닌 정수 초 단위 lifetime입니다. 값은 percent-encoding되고, 이름과 attribute는 응답이 변경되기 전에 검증되며, `sameSite: 'none'`에는 `secure: true`가 필요합니다. 같은 browser cookie를 삭제하려면 기존 `path`와 `domain`을 반복해야 합니다. `httpOnly`, `secure`, `sameSite`는 browser matching key가 아니라 policy attribute입니다.
