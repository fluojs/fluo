# Response Cookies

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./response-cookies.ko.md)

Use the portable `setCookie()` and `clearCookie()` helpers instead of adapter-native response APIs. Every call writes one independent `Set-Cookie` field, so repeated calls preserve their order and are never comma-folded.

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

`maxAgeSeconds` is a non-negative whole-second lifetime on every adapter. Values are percent-encoded, names and attributes are validated before the response changes, and `sameSite: 'none'` requires `secure: true`. To delete the same browser cookie, repeat its original `path` and `domain`; `httpOnly`, `secure`, and `sameSite` are policy attributes rather than browser matching keys.
