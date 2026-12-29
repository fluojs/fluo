# 데코레이터 코드 변환

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./codemods.md)

코드베이스를 TC39 표준 데코레이터에 맞게 조정하는 codemod를 실행합니다.

```bash
# 변경 사항 미리보기 (dry-run)
fluo migrate ./src
fluo migrate ./src --dry-run
fluo migrate ./src --json

# 변환 적용
fluo migrate ./src --apply
fluo migrate ./src --apply --json
fluo migrate ./src --apply --only imports,injectable
fluo migrate ./src --apply --skip testing
```

Migration preview는 기본값이며 `--dry-run`은 이를 명시하는 canonical form이고, 파일을 쓰는 switch는 `--apply`뿐입니다. 정식 `--only` 및 `--skip` 토큰은 `imports`, `injectable`, `scope`, `bootstrap`, `testing`, `tsconfig`입니다. 기존 script를 위해 legacy 입력 `inject-params`와 `tests`는 계속 허용하지만 JSON `transforms`와 `appliedTransforms`는 항상 `injectable`과 `testing`을 출력합니다.

CI 작업, 대시보드, migration report에서 안정적인 machine-readable 결과가 필요하면 `--json`을 사용하세요. 사람을 위한 출력은 기본값으로 유지됩니다. JSON 모드는 성공 시 stdout에 structured report만 기록하고, parser 오류나 잘못된 flag 조합은 기존처럼 stderr에 메시지를 기록한 뒤 exit code `1`을 반환하며 partial JSON을 출력하지 않습니다. Report는 `schemaVersion: 1`을 사용하며 `mode`(`dry-run` 또는 `apply`), `dryRun`, `apply`, 활성화된 `transforms`, `scannedFiles`, `changedFiles`, 전체 `warningCount`, 그리고 `filePath`, `changed`, `appliedTransforms`, `warningCount`, category label과 source line number가 포함된 warnings per-file metadata를 포함합니다.

`--apply`로 다시 실행하기 전에는 모든 warning을 검토하세요. Warning은 자동 rewrite를 그대로 수락해도 된다는 뜻이 아니라 수동 follow-up 항목입니다. Warning category별 post-codemod checklist는 [NestJS migration guide](../../../../docs/getting-started/migrate-from-nestjs.ko.md)를 기준으로 확인하세요.

Adapter-independent transform(`imports`, `injectable`, `scope`, `testing`, `tsconfig`)은 HTTP adapter 없이 실행됩니다. Bootstrap 재작성은 platform을 추론하지 않습니다. Platform을 선택하지 않으면 codemod은 `NestFactory.create(AppModule)`와 `listen(port)` 호출을 유지하고 필요한 adapter-selection warning을 출력합니다. 자동 bootstrap 재작성은 명시적인 `--platform express`와 정확히 하나의 숫자 리터럴 단일 인자 `app.listen(port)`에서만 지원됩니다. host, callback, string, 환경 변수 기반, 여러 `listen` 형태는 warning과 함께 그대로 보존되며 수동 마이그레이션이 필요합니다. 마이그레이션한 애플리케이션을 컴파일하기 전에 `@fluojs/platform-express`와 `express`를 설치하세요:

```bash
fluo migrate ./src --apply --platform express

# bootstrap은 그대로 두고 adapter-independent transform만 적용
fluo migrate ./src --apply --only imports,injectable,scope,testing,tsconfig
```

**주요 변환 사항:**
- `@nestjs/common` 임포트를 `@fluojs/core` 또는 `@fluojs/http`로 재작성합니다.
- 명시적으로 platform을 선택한 뒤에만 bootstrap 패턴을 재작성하고 지원되는 `listen(port)` 호출을 fluo runtime startup 규칙으로 접습니다.
- constructor parameter `@Inject(...)` 사용을 fluo 호환 의존성 선언으로 migration합니다.
- `@Injectable()`을 제거하고 스코프를 `@Scope()`로 매핑합니다.
- 안전하게 변환 가능한 test template을 `@fluojs/testing` helper 쪽으로 migration합니다.
- `tsconfig.json`을 업데이트하여 `experimentalDecorators`를 비활성화하고 `baseUrl` 기반 경로 별칭을 TS6-safe `paths` 엔트리로 재작성합니다.
