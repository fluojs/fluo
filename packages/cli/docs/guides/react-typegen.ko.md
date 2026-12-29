# React Page Type Generation

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./react-typegen.md)

Bootstrap-resolved HTTP catalog와 같은 frozen application compiler graph에서
application-owned React path/query helper, module props, form contract를 생성합니다.

```bash
fluo typegen ./src/app.ts --output ./src/generated/react-pages.ts
fluo typegen ./src/admin.ts --export AdminModule --output ./src/generated/admin-pages.ts
fluo typegen ./src/app.ts --output ./src/generated/react-pages.ts --check
fluo typegen ./src/app.ts --output ./src/generated/react-pages.ts --watch
fluo typegen ./src/app.ts --tsconfig ./tsconfig.json --options applicationOptions --output ./src/generated/react-pages.ts
```

`--export` 기본값은 `AppModule`입니다. 명령은 CLI loader로 TypeScript source를 로드하고 application을
bootstrap한 다음 `app.dispatcher.describeRoutes()`를 읽어 `createReactPageCatalog(...)`와
`generateReactPageTypes(...)`를 호출하고 application을 닫습니다. Output path는 현재 working
directory를 기준으로 resolve됩니다. 파일이 없으면 `CREATE`, content가 stale하면 `UPDATE`, byte 단위로
같으면 `UNCHANGED`를 보고합니다. Write는 complete temporary file 하나를 atomic rename으로 publish하며
`UNCHANGED`는 target을 다시 쓰지 않습니다.

TypeScript projection에는 실제 application tsconfig가 필요하며 `--tsconfig`를 생략하면
module에서 찾습니다. `--options`는 공유 options export를 선택하고 생략하면 bootstrap
기본값입니다. Runtime은 계속 `FluoFactory.create(AppModule, applicationOptions)` 다음
`app.listen()`을 호출합니다. Typegen은 graph를 생성·종료하지만 listen하지 않으므로 import
side effect로 listen하는 entry를 선택하지 마세요. Runtime metadata만으로 erased type을
복원하지 않습니다.

Default generation은 application과 일치하는 tooling namespace를 하나의 short-lived child process에서
평가하고, 해당 process가 종료된 뒤에만 결과를 check하거나 publish합니다. 따라서 반복되는 watch
generation이 watcher process에 application module graph나 TypeScript loader resource를 유지하지 않습니다.
Programmatic caller가 `TypegenCommandRuntimeOptions.loadReactTypegenModules`를 제공하면 의도적으로 caller
process에서 generation하며, 반환된 namespace가 TypeScript, `.js`, `.mjs` input 모두에 authoritative합니다.

`--check`는 같은 authoritative bootstrap과 generation을 수행하지만 target을 쓰지 않습니다. Exact byte를
비교해 stable status 하나를 보고합니다. `UNCHANGED`는 stdout과 exit code `0`, `MISSING`, `STALE`,
`MALFORMED`, `UNSUPPORTED_VERSION`은 stderr와 각각 exit code `2`, `3`, `4`, `5`를 사용합니다. Argument,
현재 version의 target은 complete canonical generated body여야 합니다. Syntax 또는 structure가 손상되면
`MALFORMED`, 이전 catalog에서 생성된 complete artifact이면 `STALE`입니다. Argument, bootstrap,
generation, filesystem 및 그 밖의 command failure는 exit code `1`을 사용합니다. Programmatic caller는
root package가 export하는 `TYPEGEN_EXIT_CODES`를 사용할 수 있습니다.

`--watch`는 startup generation 전에 recursive watcher를 설치하고 초기 generation과 coalesce된 rerun이
성공한 뒤 `WATCHING <directory>`를 출력합니다. Generation을 serialize하고 filesystem burst를 100 ms 동안
coalesce하며 자체 output/temp-file event는 무시하고 source 변경 시 publish 전에 active 작업을 무효화합니다.
Regeneration 실패는 `ERROR <output>: <message>`를 출력하고 마지막 valid artifact를 보존하며, watcher 실패는
cleanup 뒤 `1`로 종료합니다. `SIGINT`와 `SIGTERM`은 watcher를 닫고 owned generation과 artifact commit을
취소합니다. Caller-process 취소는 bootstrap과 application close가 settle된 뒤 `0`으로 종료합니다.
현재 module, source/type-only dependency, compiler configuration input이 freshness에 참여하고 artifact version 2는
compiler option/version을 fingerprint합니다. Watcher 순서, 취소 및 atomic publication 상세는
[typegen 검증 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/cli/docs/typegen-verification.ko.md)를 참고하세요.

생성된 `reactPageRoutes` object는 stable catalog `id`를 key로 사용합니다. Dynamic `href(...)`,
`link(...)`, `push(...)`, `replace(...)` method는 모든 path param을 요구하고 각 값을 URI-encode하며
static method는 path param을 받지 않습니다. Query binding은 typed query 인자를 추가합니다. `route.link(params)`를 기존 real-anchor `Link`에 spread하거나,
기존 `ReactRouter`를 `route.push(router, params)` / `route.replace(router, params)`에 전달하세요.

```tsx
const productRoute = reactPageRoutes['GET /products/:productId ProductRouter show'];

<Link {...productRoute.link({ productId })}>Product</Link>;
productRoute.push(router, { productId });
productRoute.replace(router, { productId });
```

이 generated method는 기존 HTTP-first client API가 실행되기 전에 일반 absolute href string으로 resolve됩니다.
Runtime route table, matcher, relative-route model, SPA navigation을 추가하지 않습니다. 기존 `href(...)`,
`Link href`, router string/`URL` 호출은 계속 지원됩니다. Unversioned route와 provenance-backed URI
route는 compiled effective path를 사용합니다. Versioned header/media/custom route와 provenance
누락은 명시적으로 실패합니다. `--tsconfig <path>`는 실제 application compiler 설정,
`--options <name>`은 module namespace의 실제 bootstrap options export를 선택합니다.
Query wire alias, module props, native form contract는 같은 generation/check/watch lifecycle을
사용하며 artifact version 2에는 type-only/configuration freshness가 포함됩니다. 이전 artifact는
명시적으로 재생성하세요. [React end-to-end 타입 계약](../../../../docs/contracts/react-end-to-end-types.ko.md)을
참고하세요. 일반 typecheck/build는 기존 `--check`를 먼저 실행해 잘못된 output에서 실패해야
하며 조용히 재생성하지 않습니다. [이주](../../../../docs/getting-started/migrate-react-typegen.ko.md)를
함께 확인하세요.
