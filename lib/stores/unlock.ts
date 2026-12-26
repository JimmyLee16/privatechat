import { clearDeviceRuntimeKeys } from "../crypto/device-runtime";
import { clearV3Runtime } from "../messages/v3-send";
import { stopV3ControlRealtime } from "../messages/v3-runtime-init";
import { clearPrekeyVaults } from "../crypto/prekey-vault-store";
import { clearLocalContentKeys } from "../crypto/local-content";
import { create } from "zustand";

// Identity key pair chỉ giữ trong memory — KHÔNG persist (plan §state).
// Sender keys (plaintext CryptoKey) cũng cache ở đây để lock() xoá sạch 1 chỗ.
interface UnlockState {
  isUnlocked: boolean;
  userId: string | null;
  /** {privateKey non-extractable, publicKey} — chỉ trong RAM. */
  identityKey: CryptoKeyPair | null;
  /**
   * Sender key plaintext cache: `${convId}:${ownerId}:${keyVersion}` → CryptoKey.
   * Memory-only, wipe cùng identity khi lock.
   */
  senderKeys: Map<string, CryptoKey>;
  /** Revision memory-only để trust UI refresh sau thay đổi pin trong Dexie. */
  peerTrustVersion: number;
  notePeerTrustChange: () => void;
  unlock: (identityKey: CryptoKeyPair, userId?: string) => void;
  /** Xoá mọi key material khỏi memory. */
  lock: () => void;
  cacheSenderKey: (
    convId: string,
    ownerId: string,
    keyVersion: number,
    key: CryptoKey,
  ) => void;
  getSenderKey: (
    convId: string,
    ownerId: string,
    keyVersion: number,
  ) => CryptoKey | undefined;
}

export const senderKeyCacheId = (
  convId: string,
  ownerId: string,
  keyVersion: number,
) => `${convId}:${ownerId}:${keyVersion}`;

export const useUnlockStore = create<UnlockState>((set, get) => ({
  isUnlocked: false,
  userId: null,
  identityKey: null,
  senderKeys: new Map(),
  peerTrustVersion: 0,
  notePeerTrustChange: () =>
    set((state) => ({ peerTrustVersion: state.peerTrustVersion + 1 })),

  unlock: (identityKey, userId) =>
    set({ isUnlocked: true, identityKey, userId: userId ?? null }),

  lock: () => {
    // Drop references — CryptoKey handles GC sau đó. Không persist gì cả.
    get().senderKeys.clear();
    // v3 runtime (M3-PR3): device keys + local state key memory-only.
    clearDeviceRuntimeKeys();
    clearV3Runtime();
    stopV3ControlRealtime();
    clearPrekeyVaults();
    clearLocalContentKeys();
    set({ isUnlocked: false, userId: null, identityKey: null });
  },

  cacheSenderKey: (convId, ownerId, keyVersion, key) =>
    get().senderKeys.set(senderKeyCacheId(convId, ownerId, keyVersion), key),

  getSenderKey: (convId, ownerId, keyVersion) =>
    get().senderKeys.get(senderKeyCacheId(convId, ownerId, keyVersion)),
}));
