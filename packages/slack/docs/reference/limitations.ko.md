# 의도적인 제한 사항

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./limitations.md)

Slack 패키지는 의도적으로 다음을 **포함하지 않습니다**:

- 자격 증명이나 webhook URL을 `process.env`에서 직접 읽는 동작
- 공유 루트 패키지 경계에 Node 전용 Slack SDK를 내장하는 것
- webhook helper와 export된 transport 계약 이상으로 하나의 provider 전략을 강제하는 것
- singleton module surface를 넘어서는 package-level multi-client registry를 제공하는 것
- 하나의 dispatch 호출 안에서 multi-channel fan-out을 자동 변환하는 것

이 제한 사항은 런타임 선택, provider capability, rollout 전략이 애플리케이션 경계에서 명시적으로 결정되도록 하기 위한 package contract의 일부입니다.
