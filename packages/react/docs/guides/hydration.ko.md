# Hydration Asset Contract

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./hydration.md)

`createReactServerEntry(...)`는 명시적인 React DOM hydration asset option을 받아 Web Streams renderer에
전달합니다.

- `bootstrapScripts`는 classic bootstrap `<script>` tag를 emit합니다. 같은 `src`를 가진 중복 entry는
  React DOM에 전달되기 전에 제거됩니다.
- `bootstrapModules`는 module bootstrap `<script type="module">` tag를 emit하며 동일한 중복 제거 규칙을
  적용합니다.
- `bootstrapScriptContent`는 신뢰된 inline script content를 제공된 그대로 emit합니다. fluo는 임의 값을 이
  문자열로 serialize하지 않습니다. 신뢰된 build-time data 또는 애플리케이션이 승인된 safety contract로
  escape한 content에만 사용하세요.
- `nonce`는 React DOM이 emit하는 bootstrap script에 붙일 CSP nonce입니다.
- `identifierPrefix`는 server-rendered `useId()` output과 client hydration이 같은 prefix를 쓰도록 React
  DOM에 전달됩니다.
- `assetMap`은 신뢰된 build 산출 logical asset name과 public URL의 defensive snapshot입니다. fluo는 이
  snapshot을 custom renderer에 전달하며, markup에 영향을 준다면 애플리케이션이 server root component와
  client `hydrateRoot(...)` 호출에 같은 데이터를 넘겨야 합니다.

```tsx
const assetMap = {
  'main.js': '/assets/main.123.js',
  'styles.css': '/assets/styles.123.css',
} as const;

return createReactServerEntry(<App assetMap={assetMap} />, {
  assetMap,
  bootstrapModules: [assetMap['main.js']],
  bootstrapScriptContent: 'window.__FLUO_ASSET_MAP__ = {"main.js":"/assets/main.123.js"};',
  identifierPrefix: 'fluo-',
  nonce: cspNonce,
});
```

애플리케이션이 hydration option을 직접 넘기는 경우 CSS/JS ordering은 계속 caller가 소유합니다.
`@fluojs/react/vite`는 manifest stylesheet 순서를 app-rendered document head 안에서 hydration script보다 먼저
보존하고, 그 다음 manifest JavaScript order와 `bootstrapScripts` 및 `bootstrapModules`의 caller order를 중복
제거 후 보존합니다. 이 패키지는 filesystem에서 Vite manifest를 발견하거나, client bundle을 생성하거나, 신뢰할 수
없는 user data를 inline script로 serialize하지 않습니다.
