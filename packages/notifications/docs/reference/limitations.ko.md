# 의도적인 제한 사항

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./limitations.md)

foundation 패키지는 의도적으로 다음을 **포함하지 않습니다**:

- 내장 email, Slack, Discord 구현
- 직접적인 `process.env` 접근
- `@fluojs/queue` 또는 `@fluojs/event-bus`의 concrete runtime 타입 의존성
- concrete queue 또는 event-bus resource를 create/import/close/drain하는 것. Queue adapter와 event publisher는 애플리케이션 소유 integration입니다.
- provider별 payload 의미를 공유 계약에 인코딩하는 것

이 제한 사항은 leaf 패키지가 하나의 안정적인 오케스트레이션 계층 위에서 독립적으로 진화할 수 있도록 하는 package contract의 일부입니다.
