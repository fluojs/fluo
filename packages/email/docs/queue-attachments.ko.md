# 큐 첨부

[전체 주제](./README.ko.md) · [관련 항목](./guides/bulk-delivery.ko.md#큐-기반-대량-전달) · [English](./queue-attachments.md)

## JSON projection과 바이너리 인코딩

- 두 producer는 원래 notification, payload, 첨부 배열 및 개별 첨부의 JSON projection을 따른 뒤 선택된 첨부 content의 인코딩 여부를 결정합니다. 버린 첨부를 미리 순회하지 않으며, 원본 입력에 문자열 content만 있어도 projection이 선택한 native content를 인코딩합니다. 각 `toJSON`은 발생 위치마다 원래 receiver와 JSON key로 한 번 호출됩니다. 기존 문자열 및 무첨부 JSON 동작을 보존하며 opaque metadata와 template data는 원래 JSON 경로를 유지합니다.
- 선택된 첨부에 남은 native content만 인코딩합니다. 기본 native 첨부는 getter를 포함한 공개 `filename`과 `contentType` 값을 유지하고, 사용자 projection이 생략한 필드는 원본에서 복구하지 않습니다. Native `Uint8Array`는 realm과 관계없이 내부 typed-array brand와 길이로 판별하며 재정의된 `byteLength`/`length`, 사용자 iterator 및 위조 symbol tag를 기준으로 삼지 않습니다. Projection 결과도 전달 가능한 email envelope와 지원 첨부 값이어야 하며 잘못된 형태를 보정하지 않고 projection 오류를 전파합니다. 내부 wire 형식은 계속 `{ bytes: number[] }`입니다.

## 저장된 job과 worker handoff

- 배포 전에 기존 producer를 정지하고 이미 저장된 구형 바이너리 job의 존재와 처리 방침을 확인하세요. 운영자는 원본 첨부에서 복구하여 재등록하는 등의 방법으로 해당 job을 처리해야 합니다. 이번 수정은 과거에 일반 객체로 저장된 바이너리 payload를 자동 복원하거나 저장된 큐를 자동 마이그레이션하지 않습니다.
- worker는 지원하지 않는 구형 숫자 키 content와 잘못된 wire payload를 transport 호출 전에 `EmailMessageValidationError`로 거부합니다. 내부 wire content에는 0부터 255까지의 정수로 구성된 `bytes` 배열만 있어야 하며, `{ bytes: [] }`는 유효한 빈 첨부로 처리합니다. Native `Uint8Array` content는 사용자 정의 `bytes` 속성보다 우선합니다. 공개 job 타입에 JSON 메서드를 요구하지 않고 직접 `worker.handle({ notification, queuedAt })`를 호출할 수 있습니다. 복원할 wire 바이트가 없으면 worker는 원본 notification과 native/문자열 첨부 객체를 변경 없이 channel에 전달하여 상속된 getter를 보존합니다.

- [Queue 구현](../src/queue.ts)
- [Queue regression](../src/queue.test.ts)
- [Built public-import JSON round-trip regression](../tests/queue-binary-attachments.node.test.mjs) (기록용 collaborator를 사용하며 실제 Redis/BullMQ broker 연결 검증은 아님)
