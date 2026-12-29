# Intentional limitations

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./limitations.ko.md)

The Slack package intentionally does **not**:

- read credentials or webhook URLs from `process.env`
- ship a Node-only Slack SDK inside the shared root package boundary
- force one provider strategy beyond the webhook-first helper and exported transport contract
- provide a package-level multi-client registry beyond the singleton module surface
- translate one notification into multi-channel fan-out inside a single dispatch call

These limitations are part of the package contract so runtime choice, provider capability, and rollout strategy stay explicit at the application boundary.
