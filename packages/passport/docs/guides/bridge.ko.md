# Passport.js 브릿지 (Bridge)

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./bridge.md)

표준 Passport.js 전략(예: `passport-google-oauth20`)을 fluo의 DI와 비동기 수명 주기에 맞춰 쉽게 변환하여 사용할 수 있습니다.

```typescript
const googleBridge = createPassportJsStrategyBridge('google', GoogleStrategy, {
  mapPrincipal: ({ user }) => ({ subject: user.id, claims: user }),
});
```

`createPassportJsStrategyBridge(...)`는 의도적으로 문서화된 manual-composition compatibility helper입니다. 이 helper는 `PassportModule.forRoot(...)`가 소비하는 provider bundle과 대응하는 `AuthStrategyRegistration`을 반환합니다. 애플리케이션은 `PassportModule`을 import하는 같은 module에 bridge provider를 등록하고, `googleBridge.strategy`를 strategy registry에 전달해야 합니다.

```typescript
@Module({
  imports: [
    PassportModule.forRoot({ defaultStrategy: 'google' }, [googleBridge.strategy]),
  ],
  providers: [GoogleStrategy, ...googleBridge.providers],
})
export class AuthModule {}
```

이 bridge helper는 third-party Passport.js strategy instance를 `AuthGuard`가 실행하기 전에 provider로 바인딩해야 하므로 Passport.js adapter에 대해 공식적으로 허용되는 module-facade 예외입니다. 애플리케이션-facing 인증 표면은 계속 `PassportModule`, `@UseAuth(...)`, `AuthGuard`이며, 이 helper가 이를 대체하지 않습니다.

브릿지는 바인딩된 Passport 액션(`success`, `fail`, `redirect`, `pass`, `error`)을 통해 각 전략 실행을 정확히 한 번만 정착(settle)시키며 `authenticate()`의 반환 값은 소비하지 않습니다. Reject되거나 액션 없이 완료된 promise 및 timeout을 초과한 callback은 인증 실패로 처리됩니다. `handled: true`를 포함한 모든 `AuthStrategyResult`는 전략이 response를 commit한 뒤에는 `principal`을 함께 포함하더라도 완전히 terminal입니다. 이때 `AuthGuard`는 principal validation, scope check, `requestContext.principal` 할당, protected handler 실행을 모두 건너뜁니다. 커스텀 `mapPrincipal` 함수는 비어 있지 않은 `subject`와 객체 형태의 `claims`를 포함한 유효한 fluo `Principal`을 반환해야 합니다.

브릿지는 활성 platform adapter가 raw host request를 제공하면 그 값을, 그렇지 않으면 정규화된 fluo request를 `authenticate(request, options)`에 전달합니다. Passport-initialized host request를 생성하지는 않으므로, Passport middleware augmentation(`request.logIn`, `request.user`, session state)이나 adapter별 request field에 의존하는 strategy는 cutover 전에 [NestJS → fluo Migration Map](../../../../docs/getting-started/migrate-from-nestjs.ko.md#passportjs-bridge-migration)의 compatibility checklist를 확인해야 합니다.

`actionTimeoutMs` 기본값은 `30_000`밀리초이며 0 이상인 유한한 숫자여야 합니다. `0`으로 설정하면 다음 timer turn에 timeout settlement를 예약합니다. 음수, `NaN`, 무한대 값은 settlement 제한을 비활성화하지 않고 bridge strategy 생성 시 `RangeError`를 발생시킵니다.

Application 또는 application context가 close되면 진행 중인 모든 bridge 실행을 취소하고 action timeout을 정리한 뒤 pending authentication을 reject합니다. Delegation, settlement 및 lifecycle 세부 동작은 [Passport.js 브릿지 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/passport/docs/passport-js-bridge.ko.md)를 참고하세요.
