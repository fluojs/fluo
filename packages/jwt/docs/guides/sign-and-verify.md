# Sign and Verify Tokens

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./sign-and-verify.ko.md)

Inject `JwtService` for application token issuance and verification.

```typescript
import { JwtService } from '@fluojs/jwt';

// Sign
const token = await jwt.sign(
  { roles: ['admin'], scopes: ['read:profile'] },
  { subject: 'user-123' },
);

// Verify
const principal = await jwt.verify(token, { audience: 'my-app' });
// principal: { subject: 'user-123', roles: ['admin'], scopes: ['read:profile'], ... }
```

`JwtService.verify(token, policy?)` always returns `JwtPrincipal`. Migrate claims-only callers from `await jwt.verify<T>(token)` to `(await jwt.verify(token)).claims`; pass per-call `algorithms`, `audience`, `issuer`, `clockSkewSeconds`, `maxAge`, or `requireExp` as the optional policy. `JwtService.decode()` remains unverified inspection only, never an authorization substitute.

When you use `JwtService.sign(payload, { expiresIn })`, the per-call `expiresIn` override always wins over any pre-existing `payload.exp` value so token lifetime stays deterministic at the call site. `expiresIn` accepts a non-negative number of seconds or short duration strings such as `60s`, `15m`, `1h`, or `7d`. Numeric seconds preserve fractional JWT NumericDate precision; string durations remain whole-second literals.
