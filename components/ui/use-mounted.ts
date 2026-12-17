"use client";
// SSR-safe mounted flag — dùng cho portal (document.body cần client).
// useSyncExternalStore: server/hydration → false, sau mount → true (không setState-in-effect).
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const getClient = () => true;
const getServer = () => false;

export function useMounted(): boolean {
  return useSyncExternalStore(subscribe, getClient, getServer);
}
