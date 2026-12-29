# 원자 갱신

[전체 주제](./README.ko.md) · [관련 항목](./guides/atomic-operations.ko.md#원자-갱신) · [English](./atomic-updates.md)

## TTL과 retry 상세

모든 update TTL은 초 단위입니다. Live entry에서 `ttlSeconds`를 생략하면 persistence를 포함한 절대 만료를 보존하며 sliding window를 다시 시작하지 않습니다. 생성 시 생략하면 module 기본값을 사용합니다. 명시적 양수 TTL은 `ceil(seconds * 1000)`으로 올림하고 최소 1밀리초, 절대 만료 timestamp는 `Number.MAX_SAFE_INTEGER`로 제한합니다. `0`은 persistent이며 `{ action: 'delete' }`는 삭제입니다. 음수 또는 유한하지 않은 TTL은 `RangeError`로 reject됩니다. Retry 결정의 순수성과 결정성을 유지하고 고정 만료를 연장하지 않도록 update TTL은 의도적으로 `ttlJitter`를 적용하지 않습니다. 기존 `set` / `remember` 쓰기의 invalid-TTL no-op은 그대로입니다.

## Redis conflict와 무효화

무효화 identity 보장을 받으려면 namespace의 모든 참여자가 opt-in해야 합니다. WATCH는 data key, namespace epoch, key별 무효화 identity를 관찰합니다. 일반 동시 update/쓰기는 새 순수 reducer로 재시도할 수 있지만 삭제, reset, 만료는 오래된 작업을 재시도하지 않고 무효화합니다. `del`과 `{ action: 'delete' }` update는 key가 없어도 트랜잭션 안에서 새 UUID generation을 SET하고 data를 DEL하여 delete/recreate 경합을 감지합니다. Reset은 namespace epoch를 교체하고 key별 marker를 포함한 다른 namespace key를 SCAN하되 epoch는 남깁니다.

## Native 검증

[원자적 갱신 가이드](./guides/atomic-operations.ko.md#원자-갱신)의 build 및 test 명령을 따르세요. Native suite에는 Docker와 `redis:7.4-alpine`이 필요합니다. 임시 로컬 port를 쓰는 격리 container를 만들며 fixture를 사용할 수 없으면 skip하지 않고 실패합니다.

- [Update 타입과 TTL 로직](../src/atomic-update.ts)
- [Queue 없는 앱 consumer](../src/cache-update.consumer.test.ts)
- [Redis client consumer](../src/redis-client.consumer.test.ts)
- [Native Redis 테스트](../test/redis-update.native.test.ts)
