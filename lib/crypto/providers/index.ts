// Provider layer public exports — M0-PR3, RFC 006 §8.1.
// Chỉ WebCrypto/PC-C1 được wire. Draft suites (PC-C2P/PC-C2X/PC-H1) KHÔNG có
// provider — mọi resolve đều fail-closed.

export {
  CryptoProviderError,
  aesGcmOpen,
  aesGcmSeal,
  ecdhP256DeriveBits,
  exportAesGcmKeyRaw,
  generateAesGcmKey,
  hkdfSha256DeriveAesGcmKey,
  hkdfSha256DeriveBytes,
  importAesGcmKey,
  pcC1DemProvider,
  pcC1KdfProvider,
  pcC1KeyEstablishmentProvider,
  pcC1Suite,
} from "./webcrypto";
export type { ProviderErrorCode } from "./webcrypto";
