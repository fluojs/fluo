export const events: string[] = [];

function decorate(_value: undefined, context: ClassFieldDecoratorContext<FieldProbe, string>) {
  if (!context.metadata) throw new Error('Missing decorator metadata');
  context.metadata.packProbe = context.name;
  context.addInitializer(function () {
    events.push(`extra:${this.label}`);
  });
  return (value: string) => {
    events.push(`init:${value}`);
    return `${value}!`;
  };
}

export class FieldProbe {
  @decorate label = 'seed';
  next = events.push(`next:${this.label}`);
}
