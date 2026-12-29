# 트랜잭션 세션 수명 주기

[전체 주제](./README.ko.md) · [관련 항목](../README.ko.md#라이프사이클과-종료) · [English](./transaction-session-lifecycle.md)

## 세션 cleanup과 shutdown

Request cancellation 또는 shutdown이 callback 시작 후 boundary를 abort하면, boundary는 abort 결과를 보존하되 원본 callback이 settle될 때까지 기다린 다음 rollback, session 종료, connection dispose를 진행합니다. 따라서 ALS-backed 작업이 이미 정리된 session이나 connection을 사용하며 계속 실행되지 않습니다.

중첩 `requestTransaction(...)` 호출은 수동·위임 native transaction 모두에서 ambient session을 재사용합니다. 자체 Promise가 먼저 settle되더라도 호출 시작부터 바깥 session boundary가 settle될 때까지 `details.activeRequestTransactions`에 표시됩니다. 바깥 callback이 예외를 던져도 소유 attempt는 이미 시작된 중첩 요청 작업이 settle된 뒤 native rollback과 session cleanup을 진행합니다. 이 대기 중에는 아직 실행 중인 중첩 요청 callback에서만 ambient session을 사용할 수 있으며, 기존 transaction에 경계를 추가하거나 `afterCommit(...)`을 등록할 수는 없습니다. Shutdown은 활성 요청을 취소하고 이 정리가 끝난 뒤 `dispose(connection)`을 실행합니다.

## Retry 구분

rollback은 모든 hook을 버립니다. 단순히 잡힌 중첩 예외는 rollback-only를 만들지 않아 최종 commit 시 write와 hook이 유지됩니다. native callback retry는 attempt마다 새 owner와 queue를 만들어 이전 실패값·rollback-only를 넘기지 않으며 commit-only retry는 callback을 다시 실행하지 않습니다. 외부 raw transaction과 Redis `MULTI/EXEC`는 지원하지 않고 savepoint·durability 보장을 추가하지 않습니다. 전체 규칙은 [공유 owner 계약](../../../docs/architecture/transactions.ko.md#반환값-기반-롤백)을 따릅니다.

[Rollback과 cleanup 오류 계약](./guides/rollback.ko.md#반환값으로-롤백-선택)을 참고하세요.
