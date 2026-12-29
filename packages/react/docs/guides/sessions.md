# Session composition

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./sessions.ko.md)

Use the existing `ReactClientRouterProvider` with
`session={{ epoch: 'initial-nonsecret-label', policy }}` and
`router.sessionChanged({ epoch: 'next-label', reason: 'login' })`.
`useRouterState().session` exposes approval and generation without another provider.
Every notification revokes old page/head/form/cache ownership before asynchronous
policy, including the initial SSR fallback. In configured session composition, fresh credentialed 401 selects
signed-out; 403 selects forbidden without erasing identity. Anonymous speculation
cannot log out a credentialed user. Cookie changes alone are not a cross-tab signal.
Policy `'refresh'` starts a new uncached credentialed GET on navigation GET, form POST
auth rejection, and saved follow-up GET; it never replays POST. Cancelling the initiating
saved form cancels its session-policy authority and settles waiting before a held policy
is released, so a late document decision cannot navigate.

App-owned players/channels/listeners use the existing React subtree/effect cleanup;
there is no teardown registry and store settlement is not an SDK-disposal receipt.
A session-bearing form result enters this same barrier before destination policy,
then transfers only its confirmed saved continuation to fresh GET approval.
Ordinary mutations preserve unrelated inputs/errors/focus; retries never replay POST.
See [migration](../../../../docs/getting-started/migrate-react-session-composition.md).
