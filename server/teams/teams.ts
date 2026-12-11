import { and, eq, isNull } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { SpaceInfo, SpaceRole } from '@/api/contract';
import type { Db } from '../db/client';
import { memberships, shares, spaces } from '../db/schema';

/** Team name: trimmed, 1 to 60 characters (FR-TEAM-01). */
export const TeamNameSchema = z.object({ name: z.string().trim().min(1).max(60) });

export async function createTeam(db: Db, userId: string, name: string): Promise<SpaceInfo> {
  const id = nanoid();
  await db.transaction(async (tx) => {
    await tx.insert(spaces).values({ id, kind: 'team', name, ownerId: userId });
    await tx.insert(memberships).values({ spaceId: id, userId, role: 'owner' });
  });
  return { id, kind: 'team', name, role: 'owner', ownerId: userId };
}

/** The caller's role in a live team, or null when the team is missing, deleted, personal or the caller is no member. */
export async function teamRole(db: Db, teamId: string, userId: string): Promise<SpaceRole | null> {
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(spaces, eq(spaces.id, memberships.spaceId))
    .where(
      and(
        eq(memberships.spaceId, teamId),
        eq(memberships.userId, userId),
        eq(spaces.kind, 'team'),
        isNull(spaces.deletedAt),
      ),
    );
  return row?.role ?? null;
}

export async function renameTeam(db: Db, teamId: string, name: string): Promise<SpaceInfo> {
  const [row] = await db.update(spaces).set({ name }).where(eq(spaces.id, teamId)).returning();
  if (!row) throw new Error('team vanished during rename');
  return { id: row.id, kind: 'team', name: row.name, role: 'owner', ownerId: row.ownerId };
}

/** Soft delete: sets `deleted_at`, keeps records and memberships, revokes the team's live shares. */
export async function deleteTeam(db: Db, teamId: string, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(spaces).set({ deletedAt: now }).where(eq(spaces.id, teamId));
    await tx
      .update(shares)
      .set({ revokedAt: now })
      .where(and(eq(shares.spaceId, teamId), isNull(shares.revokedAt)));
  });
}
