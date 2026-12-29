# Passport.js Bridge

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./bridge.ko.md)

Easily adapt any standard Passport.js strategy (like `passport-google-oauth20`) to work with fluo's DI and async lifecycle.

```typescript
const googleBridge = createPassportJsStrategyBridge('google', GoogleStrategy, {
  mapPrincipal: ({ user }) => ({ subject: user.id, claims: user }),
});
```

`createPassportJsStrategyBridge(...)` is an intentionally documented manual-composition compatibility helper. It returns the provider bundle and matching `AuthStrategyRegistration` needed by `PassportModule.forRoot(...)`; applications should register the bridge providers in the same module that imports `PassportModule` and pass `googleBridge.strategy` to the strategy registry:

```typescript
@Module({
  imports: [
    PassportModule.forRoot({ defaultStrategy: 'google' }, [googleBridge.strategy]),
  ],
  providers: [GoogleStrategy, ...googleBridge.providers],
})
export class AuthModule {}
```

This bridge helper is the official exception to the module-facade rule for Passport.js adapters because third-party strategy instances must be bound as providers before `AuthGuard` can execute them. It does not replace `PassportModule`, `@UseAuth(...)`, or `AuthGuard` as the application-facing authentication surface.

The bridge settles each Passport.js strategy execution exactly once through a bound Passport action (`success`, `fail`, `redirect`, `pass`, or `error`), never an `authenticate()` return value. Rejected or actionless completed promises and timed-out callbacks become authentication failures. Any `AuthStrategyResult` with `handled: true` is fully terminal after the strategy commits a response, even if it includes a `principal`; `AuthGuard` skips principal validation, scope checks, `requestContext.principal` assignment, and the protected handler. Custom `mapPrincipal` functions must return a valid fluo `Principal` with a non-empty `subject` and object `claims`.

The bridge calls `authenticate(request, options)` with the active platform adapter's raw host request when one exists, and with the normalized fluo request otherwise. It never creates a Passport-initialized host request, so strategies that depend on Passport middleware augmentation (`request.logIn`, `request.user`, session state) or on adapter-specific request fields need the compatibility checklist in [NestJS → fluo Migration Map](../../../../docs/getting-started/migrate-from-nestjs.md#passportjs-bridge-migration) before cutover.

`actionTimeoutMs` defaults to `30_000` milliseconds and must be a non-negative finite number. Set it to `0` to schedule timeout settlement on the next timer turn. Negative, `NaN`, and infinite values throw `RangeError` when the bridge strategy is constructed instead of disabling the settlement bound.

Application or application-context shutdown cancels every in-flight bridge execution, clears its action timeout, and rejects pending authentication. See the [Passport.js bridge detail guide](https://github.com/fluojs/fluo/blob/main/packages/passport/docs/passport-js-bridge.md) for delegation, settlement, and lifecycle details.
