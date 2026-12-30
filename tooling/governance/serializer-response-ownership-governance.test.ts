import { describe, expect, it } from 'vitest';

import { readGovernanceText } from './package-documentation.mjs';
import { enforceSerializerResponseOwnershipDocsSync } from './verify-platform-consistency-governance.mjs';

describe('serializer response ownership governance', () => {
  it('keeps the bilingual package and governed documentation synchronized', () => {
    expect(() => enforceSerializerResponseOwnershipDocsSync()).not.toThrow();
  });

  it('rejects missing runtime response ownership guidance', () => {
    expect(() =>
      enforceSerializerResponseOwnershipDocsSync((relativePath: string) => {
        const content = readGovernanceText(relativePath);
        return relativePath === 'packages/runtime/README.md'
          ? content.replace('Framework-Managed and Handler-Owned Responses', 'Response Ownership')
          : content;
      }),
    ).toThrowError(/packages\/runtime\/README\.md must keep serializer response ownership guidance synchronized/);
  });

  it('rejects broad interceptor-chain return-value preservation claims', () => {
    expect(() =>
      enforceSerializerResponseOwnershipDocsSync((relativePath: string) => {
        const content = readGovernanceText(relativePath);
        return relativePath === 'packages/runtime/README.md'
          ? `${content}\nThe interceptor chain preserves the handler-owned return value unchanged.`
          : content;
      }),
    ).toThrowError(
      /packages\/runtime\/README\.md must not claim that the interceptor chain preserves handler return values/,
    );
  });

  it('rejects broad Korean interceptor-chain return-value preservation claims', () => {
    expect(() =>
      enforceSerializerResponseOwnershipDocsSync((relativePath: string) => {
        const content = readGovernanceText(relativePath);
        return relativePath === 'packages/runtime/README.ko.md'
          ? `${content}\ninterceptor chain은 handler-owned 반환값을 변경하지 않고 보존합니다.`
          : content;
      }),
    ).toThrowError(
      /packages\/runtime\/README\.ko\.md must not claim that the interceptor chain preserves handler return values/,
    );
  });
});
