# 서비스 트랜잭션 경계 (@Transaction)

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./transactions.md)

<a id="공통-패턴"></a>

Canonical 서비스 경계는 `@Transaction((self) => self.repo.conn, boundary?)`로 connection을 명시적으로 선택합니다. Host property 탐색에 의존하지 않으면서 데코레이터가 적용된 메서드 내부의 모든 repository 호출이 같은 MongoDB session을 공유합니다.

```ts
import { Inject } from '@fluojs/core';
import { MongooseConnection, Transaction, type MongooseModelFacade } from '@fluojs/mongoose';

type UserDocumentSaveOptions = {
  readonly validateBeforeSave?: boolean;
  readonly session?: object | null;
};
type UserDocument = {
  readonly _id: string;
  readonly name: string;
  save(options?: UserDocumentSaveOptions): Promise<UserDocument>;
};
type UserCreateModel = MongooseModelFacade<Promise<readonly [UserDocument]>>;
type ProfileCreateModel = MongooseModelFacade<Promise<readonly { readonly userId: string }[]>>;

@Inject(MongooseConnection)
export class UserRepository {
  constructor(readonly conn: MongooseConnection) {}

  async create(data: CreateUserDto) {
    // @Transaction() 내부에서 conn.model()은 세션 인지형 facade를 반환합니다.
    // create, find, findOne, aggregate, bulkWrite 등의 작업은
    // 자동으로 활성 트랜잭션에 참여합니다.
    return this.conn.model<UserCreateModel>('User').create([data]);
  }

  async initProfile(userId: string) {
    return this.conn.model<ProfileCreateModel>('Profile').create([{ userId }]);
  }
}

@Inject(UserRepository)
export class UserService {
  constructor(private readonly repo: UserRepository) {}

  @Transaction((self) => self.repo.conn)
  async onboardUser(dto: CreateUserDto) {
    const [user] = await this.repo.create(dto);
    await this.repo.initProfile(user._id);
    return user;
  }
}
```

Accessor로 target을 지정한 `@Transaction(...)` 메서드 호출은 재진입(reentrant)이 가능합니다. 데코레이터가 적용된 메서드가 다른 데코레이터 적용 메서드를 호출하더라도 하나의 동일한 MongoDB 세션 안에서 실행됩니다. 참고로 v1에서 `doc.save()`는 자동으로 세션을 주입하지 않으므로, 자동 트랜잭션 참여가 필요하다면 지원되는 facade 작업(`model.create()`, `model.find()`, `model.findOne()`, `model.aggregate()`, `model.bulkWrite()`)을 사용하세요.

무인자 `@Transaction()`은 `this.conn`, transaction-capable한 decorated instance, 하나뿐인 중첩 `this.*.conn` collaborator 탐색을 기존 단일 target용 legacy 호환 동작으로만 유지합니다. 일반 recipe가 아닙니다. 다른 connection이나 ORM을 추가하기 전에 경계를 명시적으로 선택하세요.

```ts
@Inject(MongooseConnection)
export class AnalyticsService {
  constructor(private readonly analyticsConnection: MongooseConnection) {}

  @Transaction((self: AnalyticsService) => self.analyticsConnection)
  async rebuildReports() {
    // 추론된 connection 대신 analyticsConnection을 사용합니다.
  }
}
```

### 기존 문서 저장

<!-- fluo-mongoose-save-document-contract: opt-in, active-session, save-compatible-document -->

기존 Mongoose 문서를 활성 explicit-target `@Transaction(...)`, `transaction()`, `requestTransaction()` 경계 안에서 저장해야 하면 opt-in `MongooseConnection.saveDocument(...)` helper를 사용하세요.

```ts
@Transaction((self) => self.conn)
async rename(document: UserDocument) {
  return this.conn.saveDocument(document, { validateBeforeSave: false });
}
```

helper는 native Mongoose save option을 전달하고 ambient session을 붙인 뒤 동일한 document instance를 반환합니다. 활성 트랜잭션 밖에서는 fail-closed하며, 실수로 현재 트랜잭션을 벗어나지 않도록 `{ session: null }` 또는 다른 명시적 session을 거부합니다. document, prototype, model cache를 patch하지 않으므로 `doc.save()` 직접 호출은 계속 native Mongoose 동작이며 자동 session을 받지 않습니다.
