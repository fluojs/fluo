# fluo-code-reviewer · code

Follow the [common protocol](common.md). Trace the complete diff through its
callers and dependencies. Which boundary admits the triggering input? What
state or observable result differs from the contract? Distinguish reachable
failure from an impossible intermediate state.

Follow ownership through cancellation, concurrent completion, partial failure
and teardown. If cancellation wins just before completion, who releases each
resource, how many times, and which error reaches the caller? For a new guard,
find a real call and a violating input that should be rejected.
