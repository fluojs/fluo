export {
  ACCOUNT_LINKING_POLICY,
  AccountLinkConflictError,
  AccountLinkRejectedError,
  createConservativeAccountLinkPolicy,
  resolveAccountLinking,
} from '@fluojs/auth';
export type {
  AccountIdentity,
  AccountLinkCandidate,
  AccountLinkAttempt,
  AccountLinkContext,
  AccountLinkPolicyDecision,
  AccountLinkPolicy,
  AccountLinkingOptions,
  AccountLinkingResolution,
} from '@fluojs/auth';
