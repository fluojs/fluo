# Pages Router

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./pages-router.md)

Optional catch-all API Route 하나를 만듭니다. Export한 config는 Next built-in
body parser를 꺼서 Fluo가 원본 request stream을 받게 합니다.

```typescript
// pages/api/[[...path]].ts
import {
  createNextPagesRouterHandler,
  type NextPagesRouterConfig,
} from '@fluojs/platform-nextjs/pages-router';

export default createNextPagesRouterHandler(() =>
  import('../../src/backend').then(({ nextAdapter }) => nextAdapter),
);
export const config = {
  api: {
    bodyParser: false,
  },
} satisfies NextPagesRouterConfig;
```

Pages bridge는 raw `IncomingMessage`를 Web request로 변환하고 Fluo body
parsing과 size limit을 그대로 사용하며 Web response를 `ServerResponse`로
streaming합니다.

`GET`과 `HEAD`에는 계속 본문이 없습니다. 다른 메서드에서도 네이티브 요청에
`Content-Length`와 `Transfer-Encoding`이 모두 없으면 `Content-Type`만으로는
Web request 본문을 만들지 않습니다. 반면 `Content-Length: 0`이나 종료 chunk만
있는 chunked 프레이밍은 빈 스트림을 만듭니다. Multipart가 아닌 요청에서 본문이
없으면 Fluo의 `body`와 `rawBody`는 `undefined`이고 사용자 parser를 호출하지
않습니다. Text mode는 빈 스트림을 `''`로 읽고 사용자 parser는 `''`로 한 번
호출되며, 두 모드 모두 `rawBody: true`일 때 0바이트를 보존합니다. 기본 parser는
0바이트 입력의 `body`와 `rawBody`를 이전처럼 `undefined`로 둡니다.

본문이 있는 `text/event-stream` 응답의 경우 Pages bridge는 첫 SSE 프레임을
읽기 전에 확정된 응답 헤더를 전송합니다. 헤더를 보내기 위해 초기 이벤트나
heartbeat를 보낼 필요는 없습니다.

상태나 헤더를 복사하는 도중을 포함해 Web 응답 전달이 실패하면 bridge는
획득한 reader로 본문을 한 번 취소합니다. 아직 reader를 획득하지 않았다면
잠기지 않은 본문을 한 번 취소합니다. 본문이 없거나 다른 reader가 잠근
본문은 건드리지 않습니다. Bridge는 자신이 획득한 reader의 lock과
listener를 정리한 뒤, 취소에 실패하거나 정리 도중 client 연결이 끊겨도
원래 전달 오류로 reject합니다.

입력은 Fluo parser보다 앞서 큐에 쌓지 않고 필요할 때 읽습니다. 크기를 초과한
업로드에는 전송이 끝나기 전에도 HTTP 413을 보낼 수 있습니다. Bridge는 응답을
보낸 뒤에만 남은 입력을 버려 drain하며 socket 소유권은 가져오지 않습니다.
Raw-body capture는 원본 byte를 보존합니다.

Client 연결 종료는 `context.request.signal`로 전파되고 response stream의
읽기를 취소합니다. Lazy bootstrap 중 연결이 끊기면 그 요청을 dispatch하지 않고
종료하며 공유 backend startup은 취소하지 않습니다.
