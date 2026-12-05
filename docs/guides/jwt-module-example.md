# JWT module fixture

[Bootstrap (English)](./jwt-module.md) · [부트스트랩 (한국어)](./jwt-module.ko.md)

```typescript
// src/auth/auth.persistence.ts
import { Inject } from '@fluojs/core';
import type {
  RefreshTokenConsumeResult, RefreshTokenRecord, RefreshTokenRotateInput, RefreshTokenStore,
} from '@fluojs/jwt';

export type { RefreshTokenStore } from '@fluojs/jwt';
export const REFRESH_TOKEN_STORE = Symbol('REFRESH_TOKEN_STORE');
export const CREDENTIALS_VERIFIER = Symbol('CREDENTIALS_VERIFIER');
export const REFRESH_TOKEN_REPOSITORY = Symbol('REFRESH_TOKEN_REPOSITORY');
export const CREDENTIALS_REPOSITORY = Symbol('CREDENTIALS_REPOSITORY');

export interface RefreshTokenRepository {
  save(record: RefreshTokenRecord): Promise<void>;
  find(id: string): Promise<RefreshTokenRecord | undefined>;
  revoke(id: string): Promise<void>;
  revokeBySubject(subject: string): Promise<void>;
  revokeByFamily(family: string): Promise<void>;
  rotate(input: RefreshTokenRotateInput): Promise<RefreshTokenConsumeResult>;
}
@Inject(REFRESH_TOKEN_REPOSITORY)
export class DatabaseRefreshTokenStore implements RefreshTokenStore {
  constructor(private readonly repository: RefreshTokenRepository) {}
  save(record: RefreshTokenRecord) { return this.repository.save(record); }
  find(id: string) { return this.repository.find(id); }
  revoke(id: string) { return this.repository.revoke(id); }
  revokeBySubject(subject: string) { return this.repository.revokeBySubject(subject); }
  revokeByFamily(family: string) { return this.repository.revokeByFamily(family); }
  rotate(input: RefreshTokenRotateInput) { return this.repository.rotate(input); }
}
export interface AuthenticatedUser {
  readonly id: string;
  readonly roles: readonly string[];
}
export interface CredentialsVerifier {
  verify(email: string, password: string): Promise<AuthenticatedUser>;
}
export interface CredentialsRepository {
  verify(email: string, password: string): Promise<AuthenticatedUser>;
}
@Inject(CREDENTIALS_REPOSITORY)
export class DatabaseCredentialsVerifier implements CredentialsVerifier {
  constructor(private readonly repository: CredentialsRepository) {}
  verify(email: string, password: string) { return this.repository.verify(email, password); }
}
```

```typescript
// src/auth/auth.service.ts
import { Inject } from '@fluojs/core';
import { JwtService, RefreshTokenService } from '@fluojs/jwt';
import { CREDENTIALS_VERIFIER, type CredentialsVerifier } from './auth.persistence.js';

@Inject(CREDENTIALS_VERIFIER, JwtService, RefreshTokenService)
export class AuthService {
  constructor(
    private readonly credentials: CredentialsVerifier,
    private readonly jwtService: JwtService,
    private readonly refreshTokens: RefreshTokenService,
  ) {}
  async signIn(email: string, password: string) {
    const user = await this.credentials.verify(email, password);
    const accessToken = await this.jwtService.sign({ roles: user.roles }, { expiresIn: '15m', subject: user.id });
    const refreshToken = await this.refreshTokens.issueRefreshToken(user.id);
    return { accessToken, refreshToken };
  }
  async refresh(refreshToken: string) { return this.refreshTokens.rotateRefreshToken(refreshToken); }
  async signOut(refreshToken: string) { await this.refreshTokens.revokePresentedRefreshToken(refreshToken); }
}
```

```typescript
// src/auth/auth.controller.ts
import { Inject } from '@fluojs/core';
import { Controller, Post, RequestDto } from '@fluojs/http';
import { AuthService } from './auth.service.js';

export class LoginDto { email = ''; password = ''; }
export class RefreshTokenDto { refreshToken = ''; }
@Inject(AuthService)
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}
  @Post('login')
  @RequestDto(LoginDto)
  async login(dto: LoginDto) { return this.authService.signIn(dto.email, dto.password); }
  @Post('refresh')
  @RequestDto(RefreshTokenDto)
  async refresh(dto: RefreshTokenDto) { return this.authService.refresh(dto.refreshToken); }
}
```

```typescript
// src/auth/auth.module.ts
import { ConfigModule, ConfigService } from '@fluojs/config';
import { Module } from '@fluojs/core';
import { JwtModule, type JwtVerifierOptions } from '@fluojs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import {
  CREDENTIALS_VERIFIER, CREDENTIALS_REPOSITORY, DatabaseCredentialsVerifier, DatabaseRefreshTokenStore,
  REFRESH_TOKEN_REPOSITORY, REFRESH_TOKEN_STORE, type RefreshTokenStore,
} from './auth.persistence.js';

function isRefreshTokenStore(value: unknown): value is RefreshTokenStore {
  return typeof value === 'object' && value !== null && 'find' in value && 'revoke' in value
    && 'revokeBySubject' in value && 'rotate' in value && 'save' in value;
}

@Module({
  global: true,
  providers: [
    {
      provide: REFRESH_TOKEN_STORE,
      useClass: DatabaseRefreshTokenStore,
      inject: [REFRESH_TOKEN_REPOSITORY],
    },
    {
      provide: CREDENTIALS_VERIFIER,
      useClass: DatabaseCredentialsVerifier,
      inject: [CREDENTIALS_REPOSITORY],
    },
  ],
  exports: [REFRESH_TOKEN_STORE, CREDENTIALS_VERIFIER],
})
export class AuthPersistenceModule {}

@Module({
  imports: [
    ConfigModule.forRoot(),
    AuthPersistenceModule,
    JwtModule.forRootAsync({
      inject: [ConfigService, REFRESH_TOKEN_STORE],
      useFactory: async (...dependencies: unknown[]): Promise<JwtVerifierOptions> => {
        const [config, store] = dependencies;
        if (!(config instanceof ConfigService) || !isRefreshTokenStore(store)) {
          throw new TypeError('ConfigService and RefreshTokenStore are required');
        }
        const secret = config.snapshot()['JWT_SECRET'];
        const refreshSecret = config.snapshot()['JWT_REFRESH_SECRET'];
        if (typeof secret !== 'string' || typeof refreshSecret !== 'string') {
          throw new TypeError('JWT secrets must be configured');
        }
        return {
          algorithms: ['HS256'],
          audience: 'fluoblog-client',
          issuer: 'fluoblog-api',
          secret,
          accessTokenTtlSeconds: 900,
          refreshToken: {
            secret: refreshSecret,
            expiresInSeconds: 60 * 60 * 24 * 7,
            rotation: true,
            store,
          },
        };
      },
    }),
  ],
  providers: [AuthService],
  controllers: [AuthController],
})
export class AuthModule {}
```
