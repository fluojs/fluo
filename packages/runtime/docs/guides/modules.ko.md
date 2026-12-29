# 모듈 구성

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./modules.md)

fluo는 엄격한 모듈 그래프를 사용합니다. 모듈은 다른 모듈에서 사용할 프로바이더를 `export`를 통해 명시적으로 공개해야 합니다.

```typescript
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService], // 외부에서 사용 가능하도록 설정
})
class DatabaseModule {}

@Module({
  imports: [DatabaseModule],
providers: [UsersService], // UsersService가 DatabaseService를 주입받을 수 있음
})
class UsersModule {}
```
