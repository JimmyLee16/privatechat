// Public exports cho crypto suite substrate (M0-PR1, RFC 006 §6).
// Substrate-only: chưa tích hợp runtime send/read path.

export {
  SUITE_LIFECYCLE_TRANSITIONS,
  SuiteError,
  isLifecycleTransitionAllowed,
  lifecycleAllowsRead,
  lifecycleAllowsWrite,
} from "./types";
export type {
  AlgorithmSuite,
  DemProvider,
  EstablishmentArtifact,
  EstablishmentKind,
  KdfProvider,
  KeyEstablishmentProvider,
  SuiteErrorCode,
  SuiteLifecycle,
  WireEnvelopeVersion,
} from "./types";

export {
  SUITE_ID_RESERVED_INVALID,
  currentWriteSuite,
  getSuiteById,
  getSuiteByNumericId,
  listSuites,
  requireSuite,
  requireSuiteForEnvelopeRead,
  withLifecycleTransition,
} from "./registry";

export {
  assertSuiteRegistryInvariants,
  runSuiteRegistrySelfTest,
} from "./self-test";
export type { SuiteSelfTestResult } from "./self-test";
