# Intentional limitations

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./limitations.ko.md)

The foundation package intentionally does **not**:

- ship built-in email, Slack, or Discord implementations
- inspect `process.env` directly
- depend on `@fluojs/queue` or `@fluojs/event-bus` concrete runtime types
- create, import, close, or drain concrete queue or event-bus resources; queue adapters and event publishers are application-owned integrations
- encode provider-specific payload semantics into the shared contract

These limitations are part of the package contract so leaf packages can evolve independently while sharing one stable orchestration layer.
