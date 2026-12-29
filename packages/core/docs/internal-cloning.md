# Internal cloning details

[All topics](./README.md) · [한국어](./internal-cloning.ko.md) · [Package README](../README.md)

The `cloneWithFallback` and `fallbackClone` utilities from `@fluojs/core/internal` share one
prototype-preserving deep-clone contract. This guide supplements the cloning guide.

Date, RegExp (including `lastIndex`), Map, Set, ArrayBuffer, typed array, and DataView values are
copied with detached contents. ArrayBuffer, typed array, and DataView subclasses, including Node
`Buffer`, keep their prototype and own string/symbol properties (with circular references
preserved) and are copied without calling the subclass constructor, so cloning a `Buffer` does not
emit the `DEP0005` deprecation warning. Instances whose class or an ancestor class declares ECMAScript
private members (`#field`, `#method()`, or a decorated `accessor`) are returned by reference instead
of as a detached copy, because private state cannot be copied and a copy would throw a `TypeError`
when that state is read later. This rule takes precedence over the shape-specific copies above, so
a typed array subclass that declares private members is also returned by reference. Detection is
conservative so a real private member is never missed: a class counts as declaring private members
when its source text, or the source of any method or accessor on its prototype chain, contains `#`
followed by an identifier-start character anywhere, including inside strings, regular expressions,
or comments. An object with any own getter or setter, or with an own function-valued property whose
source mentions `this` or a private name, is also returned by reference, so an object stamped with
private fields through a constructor return override (even one whose prototype is `Object.prototype`)
keeps working even when its accessor reads them through a helper. Own functions that mention neither,
such as a callback sibling, do not prevent copying. An instance whose prototype chain has a missing, shadowed (for example a
`['constructor']() {}` method), or non-matching `constructor` is also returned by reference because
its class cannot be identified. Typed arrays and DataViews created in another realm (for example through
`node:vm`) are copied as well and keep their original prototype. As a known limitation, a class whose source merely
contains such text (for example a `pattern = /#tag/` field or a `'#id'` string) is also returned
by reference instead of copied. Conversely, private or identity-keyed state reached only indirectly,
through closures that capture the instance without `this` or through external helpers or WeakMaps
called from prototype methods whose source contains no private name, is not detected, and such an
instance is copied; this is a known limitation. Primitives are unchanged and functions are returned by reference.
This is an in-process copy contract, not a wire serialization format.
