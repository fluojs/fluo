import { ensureMetadataSymbol } from '@fluojs/core';
import { defineDtoFieldBindingMetadata } from '@fluojs/core/request-pipeline';
import { describe, expect, it } from 'vitest';

import { DefaultValidator, DtoValidationError, MinLength, ValidateNested } from './index.js';

const metadataSymbol = ensureMetadataSymbol();

class ChildDto {
  @MinLength(2, { message: 'child name must have length at least 2' })
  name = '';
}

const classHeaders = [
  ['space', 'class Child '],
  ['newline', 'class\nChild '],
  ['tab', 'class\tChild '],
  ['block comment', 'class/* child */Child '],
  ['line comment', 'class// child\nChild '],
  ['anonymous adjacent brace', 'class'],
] as const;

describe.each(classHeaders)('nested DTO resolution with %s', (_label, header) => {
  describe.each(['direct', 'function', 'arrow'] as const)('%s target', (kind) => {
    function createFixture() {
      const source = `${header}{ name = ''; }`;
      // Construct at runtime so the compiler cannot normalize the class keyword boundary.
      const Target = new Function(`return (${source});`)() as typeof ChildDto;
      expect(Function.prototype.toString.call(Target)).toBe(source);
      Object.defineProperty(Target, metadataSymbol, { value: Reflect.get(ChildDto, metadataSymbol) });

      function classChildFactory() {
        if (new.target) {
          throw new TypeError('Nested DTO factories must be called without new.');
        }
        return Target;
      }

      const dto = kind === 'direct' ? Target : kind === 'function' ? classChildFactory : () => Target;
      for (const callable of [Target, dto]) {
        Object.defineProperty(callable, 'toString', {
          configurable: true,
          value() {
            throw new TypeError('Use intrinsic function source.');
          },
        });
      }

      class ParentDto {
        @ValidateNested(dto)
        child?: ChildDto;

        @ValidateNested(dto)
        children: ChildDto[] = [];
      }

      defineDtoFieldBindingMetadata(ParentDto.prototype, 'child', { source: 'body' });
      defineDtoFieldBindingMetadata(ParentDto.prototype, 'children', { source: 'body' });

      return { ParentDto, Target, validator: new DefaultValidator() };
    }

    it('materialize: plain nested values -> target DTO instances', async () => {
      const { ParentDto, Target, validator } = createFixture();
      const child = { name: 'child' };
      const entry = { name: 'entry' };

      const result = await validator.materialize({ child, children: [entry] }, ParentDto);

      expect(result).toBeInstanceOf(ParentDto);
      expect(result.child).toBeInstanceOf(Target);
      expect(result.child).toEqual(child);
      expect(result.children[0]).toBeInstanceOf(Target);
      expect(result.children[0]).toEqual(entry);
    });

    it('materialize: existing nested instances -> identity preserved', async () => {
      const { ParentDto, Target, validator } = createFixture();
      const child = Object.assign(new Target(), { name: 'child' });

      const result = await validator.materialize({ child, children: [child] }, ParentDto);

      expect(result.child).toBe(child);
      expect(result.children[0]).toBe(child);
    });

    it('validate: valid plain nested values -> caller properties preserved', async () => {
      const { ParentDto, Target, validator } = createFixture();
      const child = { name: 'child' };
      const entry = { name: 'entry' };
      const children = [entry];
      const parent = Object.assign(new ParentDto(), { child, children });

      await expect(validator.validate(parent, ParentDto)).resolves.toBeUndefined();

      expect(parent.child).toBe(child);
      expect(parent.child).not.toBeInstanceOf(Target);
      expect(parent.children).toBe(children);
      expect(parent.children[0]).toBe(entry);
    });

    it.each(['validate', 'materialize'] as const)(
      '%s: invalid nested fields -> identical issues and binding sources',
      async (method) => {
        const { ParentDto, validator } = createFixture();
        const child = { name: 'x' };
        const entry = { name: '' };
        const input = { child, children: [{ name: 'valid' }, entry] };
        const expected = new DtoValidationError('Validation failed.', [
          {
            code: 'MIN_LENGTH',
            field: 'child.name',
            message: 'child name must have length at least 2',
            source: 'body',
          },
          {
            code: 'MIN_LENGTH',
            field: 'children[1].name',
            message: 'child name must have length at least 2',
            source: 'body',
          },
        ]);

        const result = validator[method](input, ParentDto);

        await expect(result).rejects.toBeInstanceOf(DtoValidationError);
        await expect(result).rejects.toMatchObject({ issues: expected.issues, message: expected.message });
        expect(input.child).toBe(child);
        expect(input.children[1]).toBe(entry);
      },
    );
  });
});
