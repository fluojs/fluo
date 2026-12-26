// These titles are Playwright report identifiers, not display-copy assertions.
const commonCaseTitles = {
  "background-interactions.spec.ts": [
    'real held searches complete out of order while an independent widget and shell remain usable',
    'two held row POSTs keep independent outcomes and confirm writes without history navigation',
    'actual page unmount settles its held row without reviving an old route or replaying POST',
    'native GET search and POST 303 GET queue remain usable without JavaScript',
    'a held shell widget survives approved tagged push replace back forward and explicit refresh',
    'two successful row writes acknowledge in reverse order and coalesce one latest page approval',
    'a live shell widget survives page approval while the departing page row does not',
    'logout closes the real shell ports and revokes held background results before late acknowledgements'
  ],
  "navigation-guard.spec.ts": [
    'stay and proceed preserve the actual editing DOM, head and operational shell before HTTP permission',
    'real backward and forward cancellation restore managed entry order without destination reads',
    'two actual POST acknowledgements settle out of order without overriding dirty navigation intent',
    'an open dirty decision cannot postpone explicit logout or actual resource cleanup'
  ],
  "product-acceptance.spec.ts": [
    'authenticated product: negotiated CSRF refusal -> no saved result or persisted CRUD change',
    'authenticated product: native CSRF refusal -> no saved result or persisted CRUD change',
    'authenticated product: enhanced invalid/correct/save/logout/relogin -> confirmed persistence and revocation',
    'authenticated product: js-disabled -> native POST303GET validation CRUD and relogin',
    'authenticated product: bootstrap-blocked -> native POST303GET validation CRUD and relogin'
  ],
  "product-faults.spec.ts": [
    'authenticated product: logout during handler save -> old continuation revoked without rollback claim',
    'authenticated product: logout during commit save -> old continuation revoked without rollback claim',
    'authenticated product: credentialed permission refusal -> forbidden identity and fresh relogin'
  ]
};
export const exampleCaseTitles = {
  ...commonCaseTitles,
  "client-delivery.spec.ts": [
    'traces cold private-ordinary delivery and zero redundant initial approval',
    'traces cold public-prefetch delivery and zero redundant initial approval',
    'traces warm private-ordinary delivery and zero redundant initial approval',
    'traces warm public-prefetch delivery and zero redundant initial approval',
    'acknowledges warmed controls while real private approval is deferred'
  ],
  "form-retention.spec.ts": [
    'retains native multiple-select submission values []',
    'retains native multiple-select submission values [""]',
    'retains native multiple-select submission values ["a","b"]',
    'retains native multiple-select submission values ["a","a","b"]'
  ],
  "prefetch-boundaries.spec.ts": [
    'denied prefetch never replaces credentialed navigation',
    'rejects private prefetch and loads a fresh document destination',
    'rejects set-cookie prefetch and loads a fresh document destination',
    'rejects vary-cookie prefetch and loads a fresh document destination',
    'invalidates anonymous entries when the application switches users',
    'rejects anonymous auth prefetch and navigates with the active session',
    'invalidates completed prefetch after an in-document mutation',
    'leaves the default Link without speculative GETs',
    'falls back to a document for redirect rather than caching a denial',
    'falls back to a document for missing rather than caching a denial'
  ],
  "prefetch-limits.spec.ts": [
    'skips a fifth opportunity while four real viewport GETs are pending',
    'evicts the oldest completed entry after 33 distinct public prefetches',
    'cancels a hover request on leave without committing or falling back'
  ],
  "prefetch.spec.ts": [
    'consumes an anonymous hover-prefetched public destination once',
    'refreshes a consumed public entry on revisit and history traversal',
    'expires a completed entry before activation',
    'deduplicates a completed viewport prefetch and a later hover',
    'adopts an in-flight hover request when the anchor is clicked'
  ],
  "deployment-transition.spec.ts": [
    'serves direct HTML, negotiated v2, guarded writes and missing assets through real HTTP',
    'retains A assets and shell on B mismatch, then explicitly updates to B',
    'classifies a missing mapped A chunk as import failure without losing the shell'
  ],
  "navigation-failure.spec.ts": [
    'preserves a functional resource and approved page across network failure and fresh retry',
    'preserves a functional resource and approved page across server-error failure and fresh retry',
    'explicit document exit remains available after a preserved failure',
    'failed back and forward restore the approved history entry and remain traversable',
    'invalidation during back approval restores the approved URL without remounting the shell',
    'default navigation invalidation loads the activated document for an untagged back entry',
    'a rejected replace does not commit URL or params before retry',
    'repeated failures remain actionable without remounting the shell resource',
    'a recoverable chunk import failure keeps the page and offers document recovery'
  ],
  "production-hydration.spec.ts": [
    'hydrates streamed production HTML with generated Vite assets',
    'traverses admin QR and songs with a preserved shell, reset page state and focus',
    'keeps the approved page and head while a later HTTP destination is pending',
    'removes an approved page stylesheet without removing the global stylesheet',
    'ignores a superseded approval without replacing the newer route or head',
    'resets an approved render failure without reloading the document or the shell resource',
    'shows a separate usable view if the application error view throws',
    'applies pathname, query, fragment and traversal focus and scroll defaults',
    'preserves page-local state when a fragment focuses a target inside the approved slot',
    'keeps the shell resource operational after a malformed fragment',
    'keeps the official page slot and navigation controls reachable at mobile width',
    'keeps native new tabs and full-document fallback on server rejection',
    'submits the native mutation form without client JavaScript'
  ],
  "shell-resource-readiness.spec.ts": [
    'shell resource: delayed initial module keeps the button disabled until it can acknowledge clicks'
  ],
  "ssr-delivery.spec.ts": [
    'built Fastify product route sends a socket shell before the gated descendant'
  ],
  "progressive-forms.spec.ts": [
    'real HTTP JSON compatibility records native submission classification',
    'native production CRUD with disabled',
    'native production CRUD with bootstrap-blocked',
    'enhanced production save keeps unrelated input and recovers a failed read without POST replay',
    'cookie authorization and CSRF reject enhanced mutations without save acknowledgement',
    'actual listener barrier skips click Enter and requestSubmit while another form validates',
    'real transport failure before-drop never repeats a POST',
    'real transport failure before503 never repeats a POST',
    'real transport failure drop-after never repeats a POST',
    'real transport failure after500 never repeats a POST',
    'real transport failure bad-media never repeats a POST',
    'real transport failure bad-schema never repeats a POST',
    'real transport failure bad-version never repeats a POST',
    'real transport failure unsafe never repeats a POST',
    'real transport failure redirect303 never repeats a POST',
    'real transport failure redirect307 never repeats a POST',
    'late response body and cancelled commit cannot overwrite an explicit later save',
    'confirmed save survives incompatible follow-up and GET-only recovery',
    'confirmed save survives import follow-up and GET-only recovery',
    'listener records native and negotiated DTO pipeline identity and actual successful controls',
    'native and enhanced listeners enforce missing expired and tampered credentials identically',
    'unsupported get activation remains exactly native',
    'unsupported multipart activation remains exactly native',
    'unsupported image activation remains exactly native',
    'unsupported target activation remains exactly native',
    'unsupported external activation remains exactly native',
    'constraint-invalid and consumer-prevented submissions never reach the listener',
    'public prefetch and an older streamed read cannot replace fresh saved data or its resource',
    'a late committed acknowledgement cannot outlive cancel intent',
    'a late committed acknowledgement cannot outlive navigate intent',
    'a late committed acknowledgement cannot outlive scope intent',
    'explicit domain form rejection keeps HTTP status and editable input without persistence'
  ],
  "revalidation.spec.ts": [
    'revalidates external changes without replacing page history or the live shell',
    'retains the last value on a failed refresh and retries through fresh HTTP',
    'a second refresh supersedes a held older HTTP approval without losing the shell',
    'refresh during an unapproved back restores the approved page before failure and retry'
  ],
  "session-transition.spec.ts": [
    'legacy plain children leave through a real unauthorized document after revocation',
    'configured POST auth policy refresh performs one fresh GET and never replays POST',
    'configured GET auth refresh dispatches a fresh read then settles signed out',
    'revokes initial and soft protected pages, closes owned ports, and cancels held HTTP before release',
    '403 stays forbidden and a confirmed permissions save is separate from its rejected GET',
    'anonymous 401 keeps approval and external HttpOnly logout is applied only on a fresh credentialed 401'
  ],
  "long-session-cache.spec.ts": [
    'repeated public cache cycles preserve 32 entries single use and the 64 KiB entry ceiling',
    'four live prefetches admit no fifth queue and excess activation uses fresh HTTP'
  ],
  "long-session-ownership.spec.ts": [
    'a correctly framed incompatible build preserves the operational document and recovers by fresh approval',
    'obsolete import completion cannot replace fresh HTTP approval or initiate fallback',
    'obsolete policy completion cannot replace fresh HTTP approval or initiate fallback',
    'a superseded partial HTTP body and invalid payload cannot restore their obsolete authority',
    'saved plus failed follow-up is recovered by GET only without a second POST',
    'invalid current payload uses the native document boundary and explicit reload creates a new resource'
  ],
  "long-session.spec.ts": [
    'settles at least 1000 seeded jukebox actions in one operational document'
  ]
};
export const packedCaseTitles = {
  ...commonCaseTitles,
  "product-authoring.spec.ts": [
    'authored third page: generated props and enhanced saved data -> real HTTP approval without manual wiring',
    'authored third page: disabled JavaScript -> typed native POST303GET roundtrip',
    'authored third page: interrupted HTTP approval -> no partial destination commit'
  ],
  "production-hydration.spec.ts": [
    'opens modified links as native documents without replacing the current page',
    'hydrates two DTO pages and preserves the shell during HTTP-approved navigation',
    'retains the approved page and metadata while an HTTP destination is pending',
    'resets a throwing approved page locally without a second request',
    'refreshes the same page without remounting the generated shell or adding history',
    'keeps native POST, 303 and GET usable without client JavaScript',
    'preserves a generated page on refresh error and retries a fresh approval',
    'preserves the generated shell resource across network and fresh retry',
    'preserves the generated shell resource across server-error and fresh retry',
    'a failed replace commits no unapproved URL or params and explicit document exit remains available',
    'failed back and forward recover the approved entry and remain traversable',
    'repeated transient failures keep one resource and a usable next retry',
    'does not preserve an HTTP 401 refusal in the generated starter',
    'does not preserve an HTTP 403 refusal in the generated starter',
    'does not preserve an HTTP 302 refusal in the generated starter',
    'does not preserve an HTTP 400 refusal in the generated starter',
    'updates a React component and CSS over the app WebSocket without losing eligible state',
    'retains the document and worker through server restart and failed-bootstrap correction',
    'keeps document navigation when JavaScript is disabled',
    'keeps modified links as native new-tab documents',
    'keeps native anchors usable before hydration',
    'falls back to a native document for an unsupported destination',
    'reloads a shared graph only after readiness and aligns SSR with the client',
    'rebuilds the installed dev process on watched env and Vite configuration saves',
    'retains the approved shell after a mapped page import fails until explicit document exit'
  ],
  "session-transition.spec.ts": [
    'packaged session forms revoke initial protected content and recover a distinct session',
    'native session login and logout retain POST 303 GET without JavaScript'
  ],
  "deployment-transition.spec.ts": [
    'keeps an A shell on B navigation and updates only after explicit document choice',
    'reports a real missing mapped asset and preserves the last approved page'
  ]
};
