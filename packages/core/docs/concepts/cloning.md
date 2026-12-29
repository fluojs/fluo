# Deterministic internal cloning

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./cloning.ko.md)

The `cloneWithFallback` and `fallbackClone` utilities from `@fluojs/core/internal` share one
prototype-preserving deep-clone contract. The result does not depend on whether the runtime's
`structuredClone` is available, succeeds, or throws, or whether a sibling field contains a function.
Custom class instances remain detached instances of their original prototype at every supported
nesting level, including object fields, array items, Map keys/values, and Set entries. Prototype
methods and getters remain available. Own string/symbol properties and circular references are preserved
on plain objects and custom instances; plain objects retain their original prototype, including `null`.

Date, RegExp, Map, Set, ArrayBuffer, typed array, and DataView values are copied with detached contents.
Instances with detected private members, own accessors, own functions mentioning `this` or a private
name, or an unidentifiable class are returned by reference. Private-member detection is conservative
and can miss indirectly accessed identity-keyed state. Primitives are unchanged and functions are
returned by reference. This is an in-process copy contract, not a wire serialization format.
See [Internal cloning details](https://github.com/fluojs/fluo/blob/main/packages/core/docs/internal-cloning.md)
for shape-specific behavior, cross-realm copies, detection rules, and limitations.
