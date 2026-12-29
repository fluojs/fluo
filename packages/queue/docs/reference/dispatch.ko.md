# Producer dispatch 계약

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./dispatch.md)

`enqueue(job)`은 job의 정확한 constructor로 dispatch합니다. Queue는 `@QueueWorker(JobClass, options?)`로 discovery한 worker 집합에서 `job.constructor`를 조회하며, 그 constructor가 등록되지 않았으면 `No @QueueWorker() registered for job type <name>.`으로 호출을 거부합니다.

불확실한 전달 또는 반복 dispatch에서도 호출자가 소유한 identity를 유지해야 한다면 두 번째 `enqueue` 인수로 선택적 `deduplicationKey`를 전달하세요. Queue는 이를 BullMQ에 유효한 backing job id로 결정적으로 매핑하므로, 호출자는 BullMQ의 콜론 또는 숫자 전용 custom-id 제한을 상속하지 않으면서 같은 worker queue에 대한 반복 enqueue 시도를 deduplicate할 수 있습니다.

```typescript
await queue.enqueue(new ProcessOrderJob(id), { deduplicationKey: `order:${id}` });
```

Plain payload object가 아니라 등록된 job class의 instance를 전달하세요.

```typescript
// 정상: instance의 constructor가 등록된 ProcessOrderJob class입니다.
await queue.enqueue(new ProcessOrderJob(id));

// runtime에서 거부: object literal의 constructor는 `Object`이므로
// 등록된 JobClass worker를 식별할 수 없습니다.
await queue.enqueue({ orderId: id });

// 같이 거부: 구조가 동일하더라도 등록되지 않은 class입니다.
await queue.enqueue(new UnregisteredOrderJob(id));
```

`enqueue<TJob extends object>(job: TJob)`은 임의의 object를 허용하므로 plain payload도 TypeScript 검사를 통과하고 runtime에서만 실패합니다. Worker 선택 기준은 payload shape, field 이름, job name 문자열이 아니라 constructor identity이므로, class 정의를 복사하거나 다른 module에서 job class를 다시 선언하면 서로 다른 constructor가 되어 등록된 것으로 간주되지 않습니다.

Queue는 `new ProcessOrderJob(id)` 같은 class instance를 포함한 job object를 입력으로 받습니다. Enqueue 전에 Queue는 job을 JSON으로 직렬화하며, 직렬화 결과는 `null`이나 array가 아닌 JSON object여야 합니다. Worker 측에서는 그 직렬화된 object 위에 등록된 job prototype을 다시 입힙니다. 직렬화는 constructor 조회가 성공한 뒤에 생기므로, 직렬화 가능한 plain object도 payload 검사 전에 거부됩니다.

저수준 provider 조합을 루트 barrel API의 일부가 아니라 내부 구현 세부사항으로 취급해야 합니다. 저수준 provider helper는 문서화된 루트 barrel 계약에 포함되지 않습니다.
