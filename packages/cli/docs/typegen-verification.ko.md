# Typegen 검증

[전체 주제](./README.ko.md) · [관련 항목](./guides/react-typegen.ko.md#react-page-type-generation) · [English](./typegen-verification.md)

## Watch 설정과 publication

`--watch`는 bounded development integration입니다. CLI는 startup generation 전에 application module
directory의 recursive watcher를 설치합니다. 해당 generation과 그 실행 중 관찰된 change를 한 번으로
coalesce한 rerun이 모두 성공한 뒤에만 `WATCHING <directory>`를 출력합니다. Readiness 이후 filesystem
burst는 100 ms 동안 coalesce되고 generation은 serialize되며 output과 그 temporary file event는
무시됩니다. 각 generation은 authoritative bootstrap 전에 변경된 native `.js`와 `.mjs` dependency를
포함한 현재 application module graph를 평가합니다. Regeneration failure는 `ERROR <output>: <message>`를
출력하고 마지막 valid artifact를 보존한 채 다음 change를 기다립니다. Watcher failure는 cleanup 뒤 code
`1`로 종료됩니다. generation 또는 generation이 소유한 artifact commit이 active인 동안 수신한 모든 source
event는 해당 작업을 무효화하므로 coalesce된 후속 generation이 끝나기 전에는 그 output이 publish될 수
없습니다. `SIGINT`와 `SIGTERM`은 watcher를 닫고 signal handler를 제거하며 active owned generation(child
process 또는 caller-process bootstrap)을 cancel하고 owned artifact commit을 abort하여 둘 중 어느 것도
publish하지 못하게 합니다. Caller-process cancellation은 asynchronous bootstrap과 application close가
settle될 때까지 기다린 뒤 code `0`으로 watch를 종료하며, `SIGTERM` 뒤에도 종료하지 않는 child는 제한된
grace period 뒤 force-kill됩니다.

## Compiler input과 artifact 검증

Compiler graph의 source/type-only dependency와 configuration input도 module directory 밖의
입력을 포함해 watch/freshness에 참여합니다. 무관한 파일을 두 번째 route discovery로
탐색하지 않습니다. Artifact version 2는 compiler option/version도 fingerprint합니다.

Write는 complete temporary file 하나를 atomic rename으로 publish하며 `UNCHANGED`는 target을 다시 쓰지 않습니다.

[React end-to-end 타입 계약](../../../docs/contracts/react-end-to-end-types.ko.md)과
[이주](../../../docs/getting-started/migrate-react-typegen.ko.md)를 참고하세요.
