import type { MetadataPropertyKey } from '@fluojs/core';

import { updateClassSerializationOptions, updateFieldSerializationMetadata } from '../metadata.js';

type StandardClassDecoratorFn = (value: Function, context: ClassDecoratorContext) => void;
type StandardFieldDecoratorFn = <This, Value>(
  value: undefined,
  context: ClassFieldDecoratorContext<This, Value>,
) => void;
type ClassDecoratorLike = StandardClassDecoratorFn;
type FieldDecoratorLike = StandardFieldDecoratorFn;
type ClassOrFieldDecoratorLike = StandardClassDecoratorFn & StandardFieldDecoratorFn;

/**
 * Class-level options accepted by `@Expose(...)`.
 */
export interface ExposeClassOptions {
  /**
   * When enabled on a class, only fields marked with `@Expose()` are emitted.
   */
  excludeExtraneous?: boolean;
}

/**
 * Marks a class or instance field as serializable output.
 *
 * - On classes, configures class-level serialization behavior.
 * - On instance fields, marks the field as explicitly exposed.
 * - On static fields, does nothing and leaves instance serialization unchanged.
 *
 * @param options Optional class-level serialization settings.
 * @returns A decorator that updates serialization metadata on the class or field.
 *
 * @example
 * ```ts
 * @Expose({ excludeExtraneous: true })
 * class UserDto {
 *   @Expose()
 *   id = '';
 * }
 * ```
 */
export function Expose(options?: ExposeClassOptions): ClassOrFieldDecoratorLike {
  const decorator = (
    _value: Function | undefined,
    context: ClassDecoratorContext | ClassFieldDecoratorContext<unknown, unknown>,
  ) => {
    if (context.kind === 'class') {
      if (Object.prototype.hasOwnProperty.call(options ?? {}, 'excludeExtraneous')) {
        updateClassSerializationOptions(context.metadata, {
          excludeExtraneous: options?.excludeExtraneous,
        });
      }
      return;
    }

    if (context.static) {
      return;
    }

    updateFieldSerializationMetadata(context.metadata, context.name as MetadataPropertyKey, (current) => ({
      ...current,
      exposed: true,
    }));
  };

  return decorator as ClassDecoratorLike & FieldDecoratorLike;
}
