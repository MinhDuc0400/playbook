import type { RecordKind, SpaceKind, SpaceRole } from './contract';

/** Write rule (FR-TEAM-05): personal always; team owner always; members only new or own non-settings records. */
export function canWriteRecord(a: {
  spaceKind: SpaceKind;
  role: SpaceRole;
  userId: string;
  kind: RecordKind;
  createdBy: string | undefined;
}): boolean {
  if (a.spaceKind === 'personal') return true;
  if (a.role === 'owner') return true;
  if (a.kind === 'settings') return false;
  if (a.createdBy === undefined) return true;
  return a.createdBy === a.userId;
}
