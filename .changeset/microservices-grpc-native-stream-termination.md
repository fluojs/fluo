---
"@fluojs/microservices": patch
---

Restore gRPC stream failure delivery and cancellation with real grpc-js peers.
Server and bidirectional producer failures now send a non-OK RPC status before
closing the writable stream. Client and bidirectional writer failures cancel the
RPC while preserving the original local error, and cancelled inbound readers
settle so application shutdown can drain. Caller-supplied servers remain
caller-owned. No consumer migration is required.
