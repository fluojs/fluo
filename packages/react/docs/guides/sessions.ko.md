# Session composition

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./sessions.md)

기존 `ReactClientRouterProvider`의
`session={{ epoch: 'initial-nonsecret-label', policy }}`와
`router.sessionChanged({ epoch: 'next-label', reason: 'login' })`를 사용합니다.
별도 provider 없이 `useRouterState().session`으로 승인과 generation을 읽습니다.
각 통지는 async policy 전에 초기 SSR fallback을 포함한 이전 page/head/form/cache
ownership을 철회합니다. Configured session 조립의 fresh credential 포함 401은 signed-out, 403은 identity를
지우지 않는 forbidden입니다. Anonymous speculation은 credentialed 사용자를 logout할
수 없으며 cookie 변경 자체가 cross-tab signal인 것은 아닙니다.
Policy의 `'refresh'`는 navigation GET, form POST 인증 거절, saved follow-up GET 모두에서
새 uncached credential 포함 GET을 실행하며 POST를 재실행하지 않습니다. Initiating saved
form의 취소는 그 session policy의 권한을 취소하고 보류된 policy release 전에 대기를
정착시키므로 늦은 document 결정이 이동할 수 없습니다.

앱 소유 player/channel/listener는 기존 React subtree/effect cleanup으로 정리합니다.
Teardown registry는 없고 store settlement는 SDK-disposal receipt가 아닙니다.
Session을 포함한 form result도 destination policy 전에 동일한 barrier를 통과한 뒤
confirmed saved continuation만 fresh GET 승인으로 이관합니다. 일반 mutation은 다른
input/error/focus를 보존하고 retry는 POST를 재실행하지 않습니다.
[Migration](../../../../docs/getting-started/migrate-react-session-composition.ko.md)을 참고하세요.
