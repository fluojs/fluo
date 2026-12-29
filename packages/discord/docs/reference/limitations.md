# Intentional limitations

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./limitations.ko.md)

The Discord package intentionally does **not**:

- read credentials or webhook URLs from `process.env`
- ship a Node-only Discord SDK inside the shared root package boundary
- force one provider strategy beyond the webhook-first helper and exported transport contract
- expose internal provider helpers, normalized option tokens, or NestJS-style custom provider replacement seams for application imports
- translate one notification into multi-thread fan-out inside a single dispatch call

These limitations are part of the package contract so runtime choice, provider capability, and rollout strategy stay explicit at the application boundary.
