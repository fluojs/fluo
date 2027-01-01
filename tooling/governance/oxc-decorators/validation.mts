import { DefaultValidator, IsDefined, IsString, isDtoValidationError } from '@fluojs/validation';

export class Input {
  @IsDefined({ code: 'REQUIRED' })
  @IsString({ code: 'STRING' })
  name!: string;
}

const validator = new DefaultValidator();

export async function materialize(data: object) {
  try {
    const dto = await validator.materialize(data, Input);
    return { instance: dto instanceof Input, name: dto.name ?? null };
  } catch (error) {
    if (!isDtoValidationError(error)) throw error;
    return error.issues.map(({ field, code }) => ({ field, code }));
  }
}
