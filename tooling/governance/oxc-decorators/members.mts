import { FrameworkService } from '@fluojs/core/internal';

@FrameworkService({ id: '@fluojs/probe/Service', version: 1 })
export class Service {}

export const order: string[] = [];

function mark(_value: unknown, context: ClassDecoratorContext) {
  if (!context.metadata || !context.name) throw new Error('Missing class metadata');
  context.metadata[context.name] = context.kind;
  context.addInitializer(() => order.push(`class:${context.name}`));
}

function wrap(value: () => number, context: ClassMethodDecoratorContext) {
  context.addInitializer(() => order.push(context.kind));
  return function (this: Parent) {
    return value.call(this) * 2;
  };
}

function adjust(
  target: ClassAccessorDecoratorTarget<Parent, number>,
  context: ClassAccessorDecoratorContext<Parent, number>,
) {
  context.addInitializer(function () {
    order.push(`${context.kind}:${this.count}`);
  });
  return {
    init: (value: number) => value + 1,
    get(this: Parent) {
      return target.get.call(this) + 10;
    },
    set(this: Parent, value: number) {
      target.set.call(this, value + 2);
    },
  };
}

@mark
export class Parent {
  @adjust accessor count = 1;

  @wrap
  read() {
    return this.count;
  }

  @wrap
  fail(): number {
    throw new Error('mapped probe');
  }
}

@mark
export class Child extends Parent {}

export class Plain extends Parent {}
