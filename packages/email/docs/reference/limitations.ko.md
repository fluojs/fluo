# 의도적인 제한 사항

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./limitations.md)

email 패키지는 의도적으로 다음을 **포함하지 않습니다**:

- `process.env`에서 transport 자격 증명을 직접 읽는 동작
- 공유 루트 패키지에 내장된 SMTP 또는 Nodemailer transport 제공
- `QueueModule` 설정 또는 queue worker 자동 등록
- provider 전용 옵션 타입을 `@fluojs/notifications`에 누출하는 것

이 제한 사항은 transport 선택, 템플릿 전략, 큐 도입 여부가 애플리케이션 경계에서 명시적으로 결정되도록 하기 위한 package contract의 일부입니다.
