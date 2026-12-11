/**
 * The active space (FR-SYNC-02): persisted in localStorage 'flagbook.space', default 'local'.
 * Repositories read it on every call; hooks re-run their live queries when it changes.
 */
import { useSyncExternalStore } from 'react';
import { LOCAL_SPACE_ID } from '@/api/contract';
import type { SpaceId } from '@/domain/spaces';

const STORAGE_KEY = 'flagbook.space';

/** Fallback when localStorage is missing or throws (non-DOM, private mode). */
let memory: SpaceId = LOCAL_SPACE_ID;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getActiveSpaceId(): SpaceId {
  const ls = storage();
  if (!ls) return memory;
  try {
    return ls.getItem(STORAGE_KEY) || LOCAL_SPACE_ID;
  } catch {
    return memory;
  }
}

export function setActiveSpaceId(id: SpaceId): void {
  memory = id;
  try {
    storage()?.setItem(STORAGE_KEY, id);
  } catch {
    // quota / private mode: keep the in-memory value
  }
  for (const l of [...listeners]) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useActiveSpaceId(): SpaceId {
  return useSyncExternalStore(subscribe, getActiveSpaceId, getActiveSpaceId);
}

export function isSyncedSpace(id: SpaceId): boolean {
  return id !== LOCAL_SPACE_ID;
}
