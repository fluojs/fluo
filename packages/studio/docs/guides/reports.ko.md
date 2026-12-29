# 정적/리포트 호환성 · 향후 방향

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./reports.md)

## 정적/리포트 호환성

Studio는 여전히 fluo CLI가 내보낸 JSON 파일을 소비합니다. 런타임은 snapshot을 생산하고, CLI는 artifact export/write/delegation을 소유하며, Studio는 사람과 자동화 호출자가 사용할 수 있도록 snapshot을 파싱, 필터링, 검사, 렌더링하는 공개 헬퍼와 viewer surface를 소유합니다. 새로 저장하는 artifact의 기본 recipe로는 `fluo inspect --report`가 생성한 versioned report artifact를 사용합니다. Raw snapshot, snapshot-plus-timing envelope, legacy standalone timing diagnostics reader는 호환성을 위해 계속 지원합니다. 새 snapshot은 compiled `routes`를 포함할 수 있습니다. Studio는 문자열 `kind` 값과 parameter-name-only `params`를 검증하고, `react-page`를 **React page**로 표시하며, 임의의 route kind 문자열을 보존하고, `routes`가 없는 artifact 또는 이 field가 없는 이전 route entry는 ordinary HTTP diagnostic으로 backward-compatible하게 처리합니다. 파싱된 route 결과는 생략된 legacy `kind`를 `http`로, `params`를 `[]`로, `graphNodeId`를 이전 route-node ID 규칙으로 normalize하지만 제공된 유효하지 않은 값은 거부하며 저장된 artifact 호환성을 위해 export된 wire-input field는 optional로 유지합니다.

이 file-first 경로는 CI, support handoff, architecture review, non-Node runtime target을 위한 호환성 및 migration fallback입니다. successful bootstrap 뒤 `fluo inspect`는 `PlatformShell.snapshot()`과 routes를 읽어 보고된 platform component와 dependencies가 담긴 `PlatformShellSnapshot`을 만들며, Node live Studio가 런타임에 만드는 compiled module/provider graph나 provider scope metadata는 만들지 않습니다. Live 경로는 provider scope metadata를 포함한 compiled module, provider, controller, route graph data, 별도 bootstrap timing event, request trace event를 publish합니다. Bun, Deno, Cloudflare Workers 프로젝트는 MVP에서 live sidecar event를 기대하는 대신 inspect/static artifact를 생성하고 패키징된 `fluo-studio-viewer`로 시작해야 합니다. Compiled DI graph가 필요한 workflow는 `fluo dev --studio`를 사용하는 지원되는 Node live 경로에 남아야 합니다. HTML asset 경로가 필요한 integration은 inspected artifact가 non-Node runtime fallback workflow에서 생성된 경우에도 Node 기반 package entrypoint(`node -p "require.resolve('@fluojs/studio/viewer')"`)로 resolve합니다.

1. **Versioned report artifact 내보내기**:
   ```bash
   fluo inspect ./src/app.module.ts --report --output inspect-report.json
   ```

2. **패키징된 Studio viewer 열기**:
   ```bash
   pnpm add -D @fluojs/studio
   pnpm exec fluo-studio-viewer
   ```

   `fluo-studio-viewer` 명령은 패키징된 viewer를 `127.0.0.1`에서 제공하고 HTTP URL을 출력합니다. `dist/index.html`을 직접 여는 대신 그 URL을 브라우저에서 여세요. `@fluojs/studio/viewer`는 패키징된 HTML entry를 resolve하는 호출자를 위한 통합용 asset-resolution 계약으로만 유지합니다. 저장소 내부 Studio 개발에는 다음 명령을 사용합니다.
   ```bash
   pnpm --dir packages/studio dev
   ```

3. **파일 로드**: Studio 웹 인터페이스에 `inspect-report.json` 파일을 드래그 앤 드롭합니다. Search와 filter control은 graph, connection explorer, diagnostics, summary가 갱신되는 동안 focus를 유지합니다.

## 향후 방향

MVP는 local runtime-connected devtool입니다. 향후 릴리스에서는 cloud-hosted Studio, accounts/auth, team sharing, production monitoring dashboard, 더 풍부한 bidirectional command, VS Code extension 가능성을 제공해야 합니다. 이 기능들은 현재 shipped claim이 아닙니다.
