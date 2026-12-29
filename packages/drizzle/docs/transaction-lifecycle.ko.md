# 트랜잭션 수명 주기

[전체 주제](./README.ko.md) · [관련 항목](./concepts/shutdown.ko.md#종료와-상태-계약) · [English](./transaction-lifecycle.md)

## 상속된 continuation과 shutdown

애플리케이션 종료 중에는 `DrizzleDatabase`가 아직 활성 상태인 요청 트랜잭션을 abort하고, 열린 요청 및 수동 transaction callback이 settle되거나 rollback될 때까지 기다린 뒤 선택적 `dispose(database)` hook을 실행합니다. 여기에는 `database.transaction(...)`을 사용할 수 없고 `strictTransactions`가 `false`일 때의 fail-open 수동 `transaction(...)` callback도 포함되므로, 직접 실행 fallback도 pool이나 외부 관리 리소스를 닫기 전에 drain됩니다.

상속한 owner가 settle된 뒤 새 boundary를 시작하는 transaction continuation은 닫힌 transaction handle을 더 이상 재사용하지 않습니다. 이 continuation은 독립적으로 tracking되는 root가 되며, shutdown은 disposal 전에 해당 continuation root를 기다립니다.

기존 요청 boundary 안에서 열린 중첩 `requestTransaction(...)` 호출은 활성 Drizzle transaction을 재사용하면서도 ambient request abort signal을 관찰합니다. 중첩 호출이 자체 `AbortSignal`을 전달하면 합성된 신호가 해당 중첩 callback의 ambient context에도 설치됩니다. 그 callback이 이후에 여는 `requestTransaction(...)` 호출은 자체 신호 여부와 무관하게 같은 합성 취소를 관찰합니다. 따라서 중첩 신호만 취소하면 해당 중첩 호출과 그 후손이 같은 중첩 취소 사유로 reject되고, 바깥 요청 신호, 독립된 sibling 요청 작업, 재사용 중인 활성 transaction handle은 그대로 유지됩니다. 이 전파는 fail-open boundary에 rollback 원자성을 추가하지 않으며 이미 실행 중인 사용자 작업을 중단하지도 않습니다. 기존 수동 transaction boundary 안에서 열린 중첩 `requestTransaction(...)` 호출도 두 번째 Drizzle transaction을 열지 않고 shutdown settlement tracking에 참여하며, 해당 settlement handle은 바깥 수동 transaction이 settle될 때까지 tracking에 남아 shutdown이 `dispose(database)`를 실행하기 전에 그 바깥 경계까지 drain하게 합니다. 단, platform status activity count는 더 짧게 유지됩니다. 중첩 request callback이 settle되는 즉시, 바깥 수동 transaction이 계속 실행 중이어도 `details.activeRequestTransactions`는 감소합니다.

## 취소와 rollback

트랜잭션이 상속된 자식 callback의 정산을 기다리는 동안 소유 요청이 취소되면 `requestTransaction(...)`은 자식 callback의 정산을 기다립니다. 이후 commit 가능한 결과를 네이티브 runner에 넘기기 전에 취소를 다시 확인하고, hook이 등록되어 있거나 `requireAfterCommit`이 설정되어 있어도 `AbortError`로 rollback 경로에 들어갑니다. 이미 결정된 rollback-only 또는 실패는 취소로 대체하지 않습니다.

네이티브 runner가 commit에 진입한 뒤의 취소는 해당 commit을 되돌리지 않습니다. 등록된 hook이 없고 소유 경계의 `requireAfterCommit` 요구도 없는 기존 경계에서 `requestTransaction(...)`은 runner의 정산을 기다린 뒤, commit이 성공했다면 callback 결과 대신 취소 사유로 reject합니다. 네이티브 실패는 그대로 전파합니다.
