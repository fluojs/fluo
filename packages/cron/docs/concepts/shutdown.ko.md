# 제한된 종료

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./shutdown.md)

`CronModule`은 애플리케이션 종료 시 실행 중인 작업을 제한된 타임아웃 안에서 drain합니다. 따라서 하나의 hung task 때문에 프로세스 종료가 영원히 막히지 않습니다.

Shutdown은 scheduled handle을 stop하기 전에 tick admission을 닫습니다. 따라서 이미 queue된 callback도 drain이 시작된 뒤에는 task body를 시작하거나 distributed lease를 획득할 수 없습니다. 기본적으로 shutdown drain은 최대 `10_000ms` 동안 기다립니다. 이 시간이 지나면 스케줄러는 경고 로그를 남기고 hung task가 끝나기를 더 기다리지 않은 채 종료를 계속합니다. 같은 `shutdown.timeoutMs` 경계는 shutdown 중 Redis owned-lock release I/O에도 적용되므로, 멈춘 Redis release가 process termination을 무기한 막지 못합니다. Task의 post-run `finally` release와 즉시 이어지는 stopped-state retry는 shutdown 시작 시 설정되어 `shutdown.timeoutMs` 뒤에 만료되는 deadline의 남은 시간만 사용합니다. 따라서 deadline 뒤에 task가 settle되어도 새 release window를 열지 않습니다. 분산 락을 사용하는 경우 아직 실행 중인 작업이 보유한 락은 timeout 시점에 즉시 해제하지 않습니다. 해당 작업이 정상적으로 끝날 때까지 락 소유권을 유지하거나, 프로세스가 종료된 뒤 Redis TTL로 만료되게 둡니다. fluo는 lock renewal timer에 `unref()`를 호출하므로 다른 작업이 Node.js event loop를 활성 상태로 유지하는 동안에는 갱신을 계속하지만 timer 자체만으로 process를 유지하지 않으며, task가 settle되면 timer를 clear합니다. Release I/O 자체가 timeout되면 fluo는 Redis가 release를 확인하거나 다른 owner가 key를 보유한다고 응답할 때까지 local owned-lock visibility/status를 보존하고 ownership을 지우지 않습니다. 이렇게 원래 작업이 아직 실행 중인데 다른 노드가 같은 작업을 시작하지 않도록 합니다.

```typescript
@Module({
  imports: [
    CronModule.forRoot({
      shutdown: {
        timeoutMs: 5_000,
      },
    }),
  ],
})
class AppModule {}
```

singleton provider/controller만 스케줄링됩니다. Request-scoped 및 transient scheduled class는 경고와 함께 건너뜁니다.

Discovery는 duplicate-provider policy 적용 후 container의 유효한 class registration을 따릅니다. 탈락한 선언은 schedule을 추가하거나 승자의 scope 또는 injection을 덮어쓰지 못합니다. 적격 singleton multi-provider contribution은 각각 자기 instance를 실행합니다. Non-class 및 request/transient 형제는 DI contribution 위치를 유지하며 scheduling을 위해 resolve되지 않습니다. 서로 다른 Symbol method는 설명이 같아도 실제 method identity를 유지합니다.

Task hook 순서는 `beforeRun` → body → `onSuccess` 또는 `onError` → `afterRun`입니다. Throw 또는 reject된 이유는 `0`, `false`, `''`, `null`, `undefined`를 포함하여 그대로 `onError`에 전달됩니다. Distributed renewal은 비동기 success/error hook과 after hook 동안 계속되며 실행 정산 후 token-safe release 전에 중단됩니다.
