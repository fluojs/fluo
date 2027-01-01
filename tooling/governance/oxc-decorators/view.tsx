export function h(tag: (props: { text: string }) => string, props: { text: string }) {
  return tag(props);
}

function Label({ text }: { text: string }) {
  return `label:${text}`;
}

function format(_value: undefined, _context: ClassFieldDecoratorContext<View, string>) {
  return (value: string) => value.toUpperCase();
}

class View {
  @format name = 'Ada';

  render() {
    return <Label text={this.name} />;
  }
}

export const result = new View().render();
