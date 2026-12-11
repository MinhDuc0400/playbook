/**
 * Spaces (FR-SYNC-02): every stored record belongs to one space ('local' before sign-in, or a synced
 * personal / team space) and carries sync meta next to its domain fields. Pure TS.
 */
import type { RecordKind } from '@/api/contract';
import type { ID } from './types';

export type SpaceId = string;

/** Fields the store adds to a domain record. Never part of the domain type or the JSON export. */
export interface RecordMeta {
  spaceId: SpaceId;
  createdBy?: string;
  originId?: ID;
  /** Last server version this copy was synced at. */
  version?: number;
  syncError?: string;
}

export type Stored<T> = T & RecordMeta;

export const META_KEYS: readonly (keyof RecordMeta)[] = [
  'spaceId',
  'createdBy',
  'originId',
  'version',
  'syncError',
];

/** Copy of `rec` without the meta keys. */
export function stripMeta<T extends object>(rec: Stored<T>): T {
  const out = { ...rec } as Record<string, unknown>;
  for (const k of META_KEYS) delete out[k];
  return out as T;
}

/** Record tables that live in a space, and the sync kind of each. */
export type SpaceTableName = 'plays' | 'matchups' | 'installs' | 'athletes' | 'lineups';

export const KIND_OF_TABLE: Readonly<Record<SpaceTableName, RecordKind>> = {
  plays: 'play',
  matchups: 'matchup',
  installs: 'install',
  athletes: 'athlete',
  lineups: 'lineup',
};
