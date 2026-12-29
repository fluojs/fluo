# 종료와 상태 계약

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./shutdown.md)

애플리케이션 종료 중에는 `DrizzleDatabase`가 아직 활성 상태인 요청 트랜잭션을 abort하고, 열린 요청 및 수동 transaction callback이 settle되거나 rollback될 때까지 기다린 뒤 선택적 `dispose(database)` hook을 실행합니다. 여기에는 `database.transaction(...)`을 사용할 수 없고 `strictTransactions`가 `false`일 때의 fail-open 수동 `transaction(...)` callback도 포함되므로, 직접 실행 fallback도 pool이나 외부 관리 리소스를 닫기 전에 drain됩니다.
상속한 owner가 settle된 뒤 새 boundary를 시작하는 transaction continuation은 닫힌 transaction handle을 더 이상 재사용하지 않습니다. 이 continuation은 독립적으로 tracking되는 root가 되며, shutdown은 disposal 전에 해당 continuation root를 기다립니다.
중첩 `requestTransaction(...)` 호출은 활성 Drizzle transaction을 재사용하며 ambient request 취소를 상속합니다. 중첩 호출의 자체 신호는 ambient 신호와 합성되어 해당 callback과 후손에 전파되지만 바깥 요청이나 독립 sibling을 취소하지 않습니다. Fail-open boundary에 rollback 원자성을 추가하거나 실행 중인 사용자 작업을 중단하지도 않습니다. 수동 transaction 안의 중첩 요청은 바깥 transaction이 settle될 때까지 shutdown tracking에 참여하며 `details.activeRequestTransactions`는 중첩 request callback의 수명만 집계합니다. 상속된 continuation 및 settlement 세부 동작은 [트랜잭션 수명 주기 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/drizzle/docs/transaction-lifecycle.ko.md)를 참고하세요.
종료가 시작된 뒤 새 `transaction(...)` 및 `requestTransaction(...)` 호출은 거부되므로, 종료 boundary를 지난 뒤 시작되는 늦은 트랜잭션보다 dispose가 먼저 실행되는 상황을 방지합니다.
트랜잭션이 상속된 자식 callback의 정산을 기다리는 동안 소유 요청이 취소되면 `requestTransaction(...)`은 자식 callback의 정산을 기다립니다. 이후 commit 가능한 결과를 네이티브 runner에 넘기기 전에 취소를 다시 확인하고, hook이 등록되어 있거나 `requireAfterCommit`이 설정되어 있어도 `AbortError`로 rollback 경로에 들어갑니다. 이미 결정된 rollback-only 또는 실패는 취소로 대체하지 않습니다.

네이티브 runner가 commit에 진입한 뒤의 취소는 해당 commit을 되돌리지 않습니다. 등록된 hook이 없고 소유 경계의 `requireAfterCommit` 요구도 없는 기존 경계에서 `requestTransaction(...)`은 runner의 정산을 기다린 뒤, commit이 성공했다면 callback 결과 대신 취소 사유로 reject합니다. 네이티브 실패는 그대로 전파합니다.

`createDrizzlePlatformStatusSnapshot(...)`과 `DrizzleDatabase.createPlatformStatusSnapshot()`은 같은 계약을 진단 surface에 노출합니다.

- Drizzle이 종료 중이거나 중지된 상태이면, 또는 `strictTransactions`가 켜져 있는데 `database.transaction(...)` 지원이 없으면 `readiness.status`는 `not-ready`입니다.
- 요청 트랜잭션을 drain하는 종료 중에는 `health.status`가 `degraded`이고, dispose 이후에는 `unhealthy`입니다.
- `details.activeRequestTransactions`, `details.lifecycleState`, `details.strictTransactions`, `details.supportsTransaction`은 현재 요청 트랜잭션과 트랜잭션 지원 상태를 설명합니다.
- `details.transactionContext: 'als'`는 요청 및 service transaction boundary가 사용하는 async-local transaction context를 나타냅니다.
- `ownership.externallyManaged: true`와 `ownership.ownsResources: false`는 이 패키지가 설정된 dispose hook은 실행하지만 underlying driver resource의 소유권을 주장하지 않는다는 뜻입니다.
