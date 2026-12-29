# 트랜잭션 수명 주기

[전체 주제](./README.ko.md) · [관련 항목](./concepts/shutdown.ko.md#종료와-status-계약) · [English](./transaction-lifecycle.md)

## 연결과 shutdown drain

같은 `PrismaService`를 동시에 초기화하면 진행 중인 `$connect()`의 성공 또는 실패를 함께 받습니다. 초기화에 성공한 뒤에는 다시 연결하지 않으며, shutdown이 시작된 뒤에는 종료가 완료되지 않았거나 실패했더라도 새 `$connect()`를 시작하지 않습니다.

`PrismaService.requestTransaction(...)`은 정상 serving 전과 중에는 사용할 수 있지만, 애플리케이션 shutdown이 시작된 뒤에는 새 요청 범위 트랜잭션을 거부합니다. 새 outer 수동 `transaction(...)` 및 서비스 `@Transaction()` boundary도 shutdown 시작 후에는 거부됩니다. 이미 열린 boundary는 `$disconnect()` 전에 drain되므로 shutdown이 활성 Prisma transaction과 경합하지 않습니다. Shutdown은 진행 중인 `$connect()`가 settle될 때까지 기다린 뒤 `$disconnect()`를 실행하며, shutdown 시작 뒤 늦게 완료된 connect는 ready 상태를 복원하거나 새 transaction work를 허용할 수 없습니다. 종료 중에는 열린 요청 트랜잭션을 abort하고, 가장 바깥 transaction boundary가 settle될 때까지 추적한 다음 `$disconnect()` 실행 전에 drain합니다. 기존 수동 `transaction(...)` boundary 안에서 열린 중첩 `requestTransaction(...)` 호출도 동일합니다. 해당 호출은 ambient Prisma transaction client를 재사용하고, 바깥 boundary가 끝날 때까지 `details.activeRequestTransactions`에 표시되며, 두 번째 Prisma transaction을 열지 않습니다. 등록된 클라이언트에 native `$transaction` runner가 없는 경우(`strictTransactions: false` fallback), 취소는 abort 경합을 통해 호출자에게 즉시 오류를 반환하지만 요청은 실제 callback이 settle될 때까지 추적됩니다. abort 이후에도 실행 중인 fallback callback은 `details.activeRequestTransactions`를 0보다 크게 유지하며, 완료 또는 reject되기 전까지 `$disconnect()`를 지연시킵니다. 이 fallback drain은 실제 callback만 기다리며, rollback 원자성이나 강제 callback 중단, timeout, 추가 호스트 런타임 지원을 추가하지 않으므로 callback이 스스로 정지 시점을 결정해야 합니다.

## Activity tracking

`details.activeTransactionBoundaries`는 shutdown이 `$disconnect()` 전에 drain하는 현재 열린 바깥 `transaction(...)` 및 service `@Transaction()` boundary 수를 나타냅니다. 요청 전용 `requestTransaction(...)` activity는 포함하지 않으며, 해당 activity는 `details.activeRequestTransactions`에서 별도로 확인할 수 있습니다.

[관련 문서의 반환값 롤백 계약](./guides/rollback.ko.md#반환값으로-롤백-선택)을 참고하세요.
