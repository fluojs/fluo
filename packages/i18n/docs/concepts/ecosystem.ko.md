# Ecosystem Bridge Evaluation · Post-MVP 로드맵

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./ecosystem.md)

## Ecosystem Bridge Evaluation

현재 bridge decision은 documentation-first입니다. NestJS i18n parity, i18next interop, next-intl catalog sharing, request-locale/validation convenience glue는 runtime helper를 추가하기 전에 migration guidance와 기존 opt-in subpath로 처리해야 합니다. 향후 bridge helper가 first-party subpath가 되기 위해 필요한 classification matrix와 acceptance criteria는 [i18n ecosystem bridge decision record](../../../../docs/reference/i18n-ecosystem-bridges.ko.md)를 참조하세요.

이 결정은 `@fluojs/i18n` root package가 NestJS i18n, i18next, next-intl, React/Next.js runtime assumption, HTTP-only validation localization과 결합하지 않는다는 보장을 유지합니다.

## Post-MVP 로드맵

WebSocket, gRPC, CLI, local storage, request-style abstraction을 위한 core locale-resolution roadmap item은 이제 `@fluojs/i18n/adapters`에서 사용할 수 있습니다. 향후 transport 작업은 dedicated framework package가 통합을 소유하지 않는 한 opt-in 및 subpath-scoped 상태를 유지해야 합니다.
