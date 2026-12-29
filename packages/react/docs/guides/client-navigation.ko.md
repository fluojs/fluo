# Client Navigation Runtime

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./client-navigation.md)

Client-owned route table을 추가하지 않고 hydrated React page에서 navigation control과 URL state가
필요하면 `@fluojs/react/client`를 사용합니다. 활성 fluo HTTP request에서 initial snapshot을 만들고,
server rendering과 hydration에서 같은 snapshot을 `ReactClientRouterProvider`에 전달합니다. 이
request-scoped snapshot은 server/client URL state drift를 막고 기존 HTTP route match가 만든 path
param을 전달합니다. Client runtime은 route param을 직접 derive하거나 validate하지 않습니다.

```tsx
import {
  Link,
  ReactClientRouterProvider,
  createReactRouteSnapshot,
  useNavigation,
  usePathname,
  useRouter,
  useSearchParams,
} from '@fluojs/react/client';

function DashboardNav() {
  const navigation = useNavigation();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  return (
    <nav aria-label="Dashboard">
      <Link href="/dashboard/42/edit?tab=profile">Edit</Link>
      <button type="button" onClick={() => router.push('/dashboard/42/edit?tab=profile')}>
        Open editor
      </button>
      <output>{pathname} · {searchParams.get('tab')} · {navigation.status}</output>
    </nav>
  );
}

const initialSnapshot = createReactRouteSnapshot({
  url: requestContext.request.url,
  params: requestContext.request.params,
});

const app = (
  <ReactClientRouterProvider initialSnapshot={initialSnapshot}>
    <DashboardNav />
  </ReactClientRouterProvider>
);
```

Navigation contract는 의도적으로 HTTP-first입니다.

- 같은 React installation을 사용하는 호환되는 same-realm `@fluojs/react` 사본은 client router context identity를 공유하므로 한 사본의 Provider가 다른 사본의 hook 및 `Link`에 store를 제공할 수 있습니다. 각 `ReactClientRouterProvider`는 계속 자체 navigation store를 생성하고 소유하므로 nested 및 separate provider는 route snapshot이나 application state를 공유하지 않습니다. 서로 다른 React installation, JavaScript realm, process, worker, serverless instance는 지원하지 않습니다.
- `Link`는 항상 실제 `<a href>`를 렌더링하므로 pre-hydration click, JavaScript disabled 환경,
  modified click, download, explicit target, cross-origin destination은 native browser behavior를
  유지합니다. Hydration 이후 same-origin HTTP(S) URL을 향한 unmodified primary click은
  `router.push(...)`로 위임됩니다.
- Provider에 `navigationModules`를 전달하면 `router.push/replace`는 HTTP가 승인한 destination만
  load하고 provider/layout을 유지한 채 history, URL hook, function child의 page slot을 갱신합니다.
  Application이 해당 slot에 목적지를 렌더링하며 destination-local state는 전환마다 새로 mount됩니다.
  Importer map이 없거나 response가 거부되면 browser가 `location.assign/replace`로 전체 문서를
  이동합니다. HTTP matching, DTO validation, guard, redirect, error는 계속 authoritative합니다.
- 현재 pathname과 search를 유지하고 fragment만 바꾸는 fragment-only destination은 same-document
  예외입니다. Browser는 새 HTTP request를 보내지 않고 `hashchange`를 발생시키며, 요청한 destination과
  일치하는 event가 route snapshot URL/hash를 갱신하면서 `push` 또는 `replace` lifecycle을 완료합니다.
  Server request가 없으므로 해당 fragment 변경에서는 fluo HTTP route matching, `@RequestDto`
  binding/validation, guard, interceptor가 실행되지 않습니다.
- 정규화된 destination이 현재 route snapshot과 같은 identical URL이면 router는
  `window.location.assign(...)`이나 `window.location.replace(...)`를 호출하지 않습니다. 대신 요청한
  navigation type과 destination을 포함한 `skipped` 상태를 노출합니다.
- `router.back()`은 `window.history.back()`에 위임합니다. `router.refresh()`는
  `Promise<ReactRevalidationResult>`를 반환하며 현재 pathname/query를 credential 포함,
  no-store HTTP navigation loader로 다시 승인받습니다. 성공하면 history 기록이나 fragment
  손실 없이 최신 props/params를 commit하고 공통 shell/resource는 유지하지만 승인된 page
  activation마다 page-local state는 reset됩니다. Soft destination이 없으면 document
  reload를 시작합니다. RSC나 client-data cache를 뜻하지 않습니다. 확정적인 문서
  새로고침에는 `window.location.reload()`를 사용하세요.
  [refresh migration](../../../../docs/getting-started/migrate-react-refresh.ko.md)을 참고하세요.
- `usePathname()`, `useSearchParams()`, `useParams()`, `useRouterState()`는 provider의 immutable route
  snapshot을 읽습니다. `popstate`/forward는 이전에 방문한 URL도 HTTP에 새로 승인받으며 private
  payload를 cache하지 않습니다. 승인된 URL과 matched params를 함께 갱신하고 fragment-only
  `hashchange`는 기존 server-owned params를 유지합니다.
- `useNavigation()`은 `idle`, `navigating`, `refreshing`, `complete`, `error`, `skipped`를 노출합니다.
  Soft transition은 검증된 page가 load된 뒤에만 완료되고 정책이 없으면 실패 시 HTTP document로 fallback합니다.
  `refreshing`과 type `refresh`는 승인된 page를 유지합니다. 성공은 `complete`, 보존 실패는
  안전한 type-`refresh` failure와 `error`, 후속 작업 없는 취소는 `idle`을 게시합니다.
  반환 Promise는 navigation store commit 시 `complete`(browser paint 아님),
  안전한 `error`, `cancelled`, 또는 document fallback 시작 시 `document`로 정착합니다. Fragment-only
  transition은 일치하는 `hashchange` 이후 현재 document에서 `complete`가 됩니다.
- Router method는 cross-origin 또는 non-HTTP(S) destination을 `ReactClientNavigationError`로 거부합니다.
  이런 destination에는 일반 anchor를 사용하세요.

일시적 실패는 기존 provider/router 경로에 명시적으로 opt-in합니다.

```tsx
<ReactClientRouterProvider
  initialSnapshot={initialSnapshot}
  navigationModules={navigationModules}
  failurePolicy={({ reason }) =>
    reason === 'network' || reason === 'server-error' || reason === 'import-failure'
      ? 'preserve' : 'document'}
>
  {(destination) => <AppShell destination={destination} />}
</ReactClientRouterProvider>
```

Auth가 아닌 실패는 `failurePolicy`를 생략하면 document fallback합니다.
Fresh credential 포함 401/403은 policy 전에 이전 승인을 항상 철회합니다. `session`을
설정하거나 명시적 session 결과/통지로 활성화한 provider는 `failurePolicy` 대신
`session.policy`를 적용하며 기본값은 401 signed-out, 403 forbidden입니다. 미설정 legacy
provider는 barrier 뒤 일반 HTTP document로 이동하여 보호된 plain children을 남기지
않습니다. `failurePolicy`는 철회된 auth 콘텐츠를 보존할 수 없으며 in-document 인증 UI는
session-aware 조립을 사용합니다. Auth가 아닌 실패에서 `'preserve'`를
선택하면 마지막 승인 URL·params·page·shell을 유지하며 `useNavigation().failure`는 안전한
`reason`, 목적지 pathname, navigation type을 제공합니다. 셸의 오류 UI에서 `router.retry()`로
새 credential 포함 HTTP 승인을 요청하고 `router.openDocument()`로 일반 문서를 명시적으로
이동합니다. 사유는 `network`, `server-error`, `unauthorized`, `forbidden`, `redirect`,
`not-found`, `dto-rejected`, `invalid-payload`, `incompatible-build`, `unsupported-module`, `import-failure`,
`unavailable`, `unsupported-destination`으로 구분하며 앱 callback 실패는 `application-error`로
정착합니다. 응답 본문으로 인증을 추측하거나 로그아웃 뒤 보호 콘텐츠를 보장하지 않습니다.
실패한 back/forward는 확인 가능한 history 위치에서 마지막 승인 URL과 화면으로 복구하고
retry는 새 HTTP 승인을 요청합니다. Refresh도 이 **low-level opt-in**을 따르며
v1-to-v2 payload 이주는 breaking 0.x 변경입니다.
공식 생성 starter는 network/5xx, incompatible-build 및 복구 가능한 매핑된 import 실패의 보존 정책과 셸 복구
control을 명시적으로 제공합니다.
직접 조립한 앱은 `navigationModules`와 `failurePolicy`를 제공하고 셸에
`navigation.failure` 조작 UI를 배치하며 auth가 아닌 다른 사유(없는 importer key 포함)는
명시적인 정책 없이는 문서 경로에 남겨 두세요. Fresh 401/403은 앞의 필수 session-aware
또는 legacy document 규칙을 따릅니다. Production 예제는 network/5xx 실패·복구 중 자원 identity와 operation/ack를
검증합니다. #3879는 여전히 전체 제품 여정을 검증해야 합니다. [제품 여정 표](../../../../docs/contracts/react-fullstack-product.ko.md#사용자-여정-수용-표)를
참고하세요.

`Link`의 optional `prefetch="hover"` 및 `prefetch="viewport"` mode는 생략하면 off입니다.
Hydration을 마친 provider에 `navigationModules`, 일치하는 `navigationBuildId`와
현재 auth/session epoch를 나타내는 명시적
application-managed `prefetchScope` 문자열을 함께 제공해야 합니다. Hover는 적합한 pointer
진입에, viewport는 intersection 진입에 시작하고 exit에 취소합니다. JavaScript 비활성,
부적합한 anchor, 미지원 목적지, fragment-only 이동에서는 실행하지 않습니다.
`router.invalidate()`는 pending prefetch를 취소하고 provider-local cache를 비웁니다.
진행 중인 soft navigation을 취소하면 `useNavigation()`이 커밋된 route를 유지한 채 idle로
정착하며 history 기록이나 document fallback은 발생하지 않습니다. 단, index가 없는
back/forward entry가 이미 browser URL을 바꾼 경우에는 URL과 page를 일치시키기 위해
해당 entry의 일반 문서를 다시 불러옵니다.
Mutation 또는 auth 변경 뒤 다음 in-document navigation **이전에** 호출하거나
`prefetchScope`를 변경하세요. Scope 변경과 unmount도 취소·삭제하며 전체 문서 이동은 cache를
파기합니다. 외부 `HttpOnly` cookie 변경은 자동으로 감지하지 않으며 application이 변경
notification을 놓쳐도 public page는 identity에 영향을 받으면 안 됩니다.

Client navigation에는 catch-all route가 필요하지 않습니다. `Link`는 실제 anchor로 남으므로 hydration
gap이나 JavaScript disabled 환경에서는 일반 full-document browser navigation으로 fallback합니다. 이후
server는 명시적인 `@Path(...)`/HTTP route를 match하거나 정상적인 not-found response를 반환합니다.
의도적인 deployment-level document rewrite를 별도로 설정할 수 있지만, 이는 React route grammar를 만들거나
server DTO validation을 변경하지 않습니다.
