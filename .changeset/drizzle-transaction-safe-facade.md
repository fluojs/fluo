---
"@fluojs/drizzle": major
---

Narrow `DrizzleDatabaseFacade` to the existing Fluo wrapper methods and operations supported by both the root and transaction handles. Direct calls such as `select().from(...)` still use the active handle. The runtime proxy and raw token identities are unchanged.

Migration: Move root-only calls such as libSQL's `facade.batch(...)` to `root.batch(...)` on the root handle injected with `DRIZZLE_DATABASE` (or `getDrizzleDatabaseToken(name)` for a named registration), and invoke it outside the ambient transaction boundary. The raw handle bypasses transaction selection and does not participate in the ambient commit or rollback. When atomicity is required, rewrite the operation with queries both handles support and run them through the facade in one transaction.

`DrizzleDatabaseFacade`는 기존 Fluo wrapper 메서드와 루트·트랜잭션 핸들이 모두 지원하는 연산만 노출합니다. `select().from(...)` 같은 직접 호출은 계속 활성 핸들을 사용합니다. 런타임 프록시와 raw token의 identity는 바뀌지 않습니다.

이관: libSQL의 `facade.batch(...)`처럼 루트 전용인 호출은 `DRIZZLE_DATABASE`(이름 있는 등록은 `getDrizzleDatabaseToken(name)`)로 주입받은 루트 핸들의 `root.batch(...)`로 옮기고 ambient 트랜잭션 경계 밖에서 실행하세요. Raw 핸들은 트랜잭션 선택을 우회하며 해당 경계의 commit이나 rollback에 참여하지 않습니다. 원자성이 필요하다면 양쪽 핸들이 지원하는 query로 다시 구성해 하나의 트랜잭션 안에서 facade로 실행하세요.
