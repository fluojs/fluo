# Intentional limitations

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./limitations.ko.md)

The email package intentionally does **not**:

- read transport credentials from `process.env`
- ship a built-in SMTP or Nodemailer transport in the shared root package
- configure `QueueModule` or register queue workers automatically
- leak provider-specific option types into `@fluojs/notifications`

These limitations are part of the package contract so transport selection, template strategy, and queue rollout stay explicit at the application boundary.
