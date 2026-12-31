import { useDirectMessageDraftStore } from "@/entities/conversation";

export async function ensureDirectMessageDraftStoreHydrated(): Promise<void> {
  const store = useDirectMessageDraftStore;
  if (!store.getState().isInitialized && !store.persist?.hasHydrated()) {
    await store.persist?.rehydrate();
  }
}

/** Commit the direct-message draft owner after the caller's final currentness check. */
export function setDirectMessageDraftOwner(ownerId: string | null): void {
  useDirectMessageDraftStore.getState().setUser(ownerId);
}
