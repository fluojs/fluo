# Fast-path observability

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./fast-path.md)

Dispatcher는 adapter와 diagnostics를 위해 `FAST_PATH_ELIGIBILITY_SYMBOL`, `FAST_PATH_STATS_SYMBOL`, `formatFastPathStats(...)`, `getDispatcherFastPathStats(...)`로 fast-path observability를 노출합니다. Eligibility 결정은 shared `HandlerMapping`이 아니라 dispatcher instance에 속합니다. 따라서 여러 dispatcher가 서로 다른 middleware, observer, interceptor, binder, adapter option으로 하나의 mapping을 재사용해도 서로의 결정을 덮어쓰지 않습니다. `describeRoutes()`는 cloned descriptor에 frozen eligibility snapshot을 노출하며 dispatcher statistics와 그 route entry도 frozen observability value입니다.

유일한 application middleware가 수정되지 않은 framework 생성 보안 헤더
instance라면 dispatcher는 헤더를 직접 적용하고, 다른 조건이 허용하는 fast route를
사용하며 해당 헤더만을 위한 request scope를 만들지 않습니다. 헤더 기본값, override,
순서는 유지됩니다. 복사되거나 수정된 instance를 포함한 다른 middleware는 일반
chain을 유지합니다. Request-scoped dependency, guard, interceptor, observer는
계속 각 기능에 필요한 경로를 사용합니다.
