import { Inject, Module } from '@fluojs/core';
import { getOwnClassDiMetadata } from '@fluojs/core/internal';
import { Controller, FromBody, Post, RequestDto } from '@fluojs/http';
import { Test } from '@fluojs/testing';
import { IsDefined, IsString } from '@fluojs/validation';

const token = Symbol('greeting');

class Body {
  @FromBody('display_name')
  @IsDefined()
  @IsString()
  name!: string;
}

@Controller('/probe')
@Inject(token)
class Greetings {
  constructor(private readonly prefix: string) {}

  @Post('/hello')
  @RequestDto(Body)
  hello(input: Body) {
    return { greeting: this.prefix + input.name, dto: input instanceof Body };
  }
}

@Module({ controllers: [Greetings], providers: [{ provide: token, useValue: 'hi ' }] })
class App {}

export async function dispatch() {
  const app = await Test.createApp({ rootModule: App });
  try {
    const send = (name: unknown) => app.request('POST', '/probe/hello').body({ display_name: name }).send();
    const ok = await send('Ada');
    const invalid = await send(42);
    const miss = await app.request('GET', '/probe/hello').send();
    return {
      token: getOwnClassDiMetadata(Greetings)?.inject?.[0] === token,
      status: [ok.status, invalid.status, miss.status],
      body: ok.body,
    };
  } finally {
    await app.close();
  }
}
