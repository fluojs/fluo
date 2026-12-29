# 수동 트랜잭션과 currentSession()

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./manual-transactions.md)

`MongooseConnection`은 활성 MongoDB 세션에 접근하기 위한 `currentSession()`과 루트 연결 handle에 접근하기 위한 `current()` 메서드를 제공합니다. 외부 유틸리티에 세션을 전달하거나 복잡한 수동 처리가 필요한 경우 escape hatch로 사용하세요.

이 예제는 애플리케이션이 소유한 native `mongoose.Connection`을 래핑한 `MongooseConnection<Connection>`을 받습니다. 같은 연결에 `status` 필드를 가진 `User` model을 미리 등록하고, native session은 같은 Mongoose 설치본에서 생성해야 합니다. `current().model(...)`은 raw model 접근이므로 `conn.model(...)` facade의 자동 세션 주입을 받지 않습니다.

```ts
import { MongooseConnection } from '@fluojs/mongoose';
import mongoose, { type Connection } from 'mongoose';

export class AdvancedRepository {
  constructor(private readonly conn: MongooseConnection<Connection>) {}

  async customOperation() {
    const session = this.conn.currentSession();
    if (session !== undefined && !(session instanceof mongoose.mongo.ClientSession)) {
      throw new TypeError('Expected a native Mongoose ClientSession.');
    }

    const User = this.conn.current().model('User');
    return User.find({ status: 'active' }).session(session ?? null);
  }
}
```

활성 native session이 있으면 같은 객체를 쿼리에 전달합니다. Session이 없으면 `null`을 전달해 트랜잭션 밖에서 active user를 조회합니다. 활성 세션이 native `ClientSession`이 아니면 쿼리를 실행하기 전에 거부하며 세션 없는 실행으로 전환하지 않습니다.

수동 트랜잭션 블록에는 `conn.transaction()`을 사용하세요:

```ts
await this.conn.transaction(async () => {
  const User = this.conn.model('User');
  await User.create([{ name: 'Ada' }]);
});
```

래핑된 연결이 `connection.transaction(...)`을 구현하고 있다면 fluo는 이를 엄격한 트랜잭션 경계로 취급합니다. 그렇지 않고 `startSession()`이 없는 경우 트랜잭션은 기본값(`strictTransactions: false`)에서 callback 직접 실행으로 fail-open합니다. 이 모드는 local fake나 staged migration에는 유용하지만 rollback 원자성은 제공하지 않습니다. 열린 fail-open 수동 `transaction(...)` callback도 종료 중에 drain되므로 `dispose(connection)`은 해당 callback이 settle된 뒤 실행됩니다. MongoDB transaction 보장이 필요한 production 흐름에서는 `strictTransactions: true`를 설정하세요. 그러면 transaction 지원 누락이 readiness `not-ready`와 helper 예외로 드러납니다.

트랜잭션 안에서 얻은 facade와 미리 꺼내 둔 지원 메서드는 모델 조회, 메서드 조회 또는 쿼리 실행 시점이 아니라 작업을 호출하는 시점에 같은 wrapper의 활성 세션을 사용합니다. 소유 callback이 닫힌 뒤에는 해당 owner가 중첩 요청을 정리하는 동안 아직 실행 중인 중첩 요청 callback에서만 그 세션을 사용할 수 있습니다. 활성 세션이 없으면 세션 주입이나 충돌 검사 없이 원래 인자를 그대로 전달합니다.

지원되는 facade 메서드에서 fluo는 기존 Mongoose 작업 옵션을 보존하고 올바른 options 인자에 ambient `{ session }`만 병합합니다. `create(...)`는 Mongoose의 array overload인 `create([docs], options?)`를 통해서만 session을 주입합니다. Positional `create(docA, docB)` 인자는 마지막 문서에 `timestamps` 같은 option-like field가 있어도 그대로 전달되며 자동 session 주입을 받지 않습니다. 트랜잭션 참여가 필요하면 array overload를 사용하세요. facade는 호출 시점의 활성 세션과 동일한 세션을 명시적으로 전달하면 허용합니다. `findOne(filter, projection, options)`의 세 번째 인자와 같이 지원되는 options 자리에 `{ session: null }`이나 다른 세션 객체를 전달하면 의도치 않은 트랜잭션 이탈을 막기 위해 세션 충돌 오류를 던집니다. Repository code에서 typed operation result가 필요하면 result-specialized `MongooseModelFacade`를 `model<TModel>(...)` 타입 인자로 전달하세요.
