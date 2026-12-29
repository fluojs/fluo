# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- `FastifyHttpApplicationAdapter.create(options)`: Fastify 어댑터를 위한 권장 팩토리입니다. `options`에는 `host`, `port`, Node.js `https` server option 같은 transport startup knob이 포함됩니다. `options.multipart`는 `maxFileSize`, `maxFiles`, `maxTotalSize` 같은 제한을 설정합니다.
- `isFastifyMultipartTooLargeError(error)`: Fastify error shape 전반에서 multipart limit error를 감지합니다.
- `FastifyHttpApplicationAdapter`: 핵심 어댑터 구현 클래스입니다.
- Option type: `FastifyAdapterOptions`.
