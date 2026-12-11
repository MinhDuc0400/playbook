import { and, asc, eq } from 'drizzle-orm';
import type { MemberInfo } from '@/api/contract';
import type { Db } from '../db/client';
import { memberships, user } from '../db/schema';

export async function listMembers(db: Db, teamId: string): Promise<MemberInfo[]> {
  const rows = await db
    .select({
      userId: memberships.userId,
      name: user.name,
      image: user.image,
      role: memberships.role,
      joinedAt: memberships.joinedAt,
    })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(eq(memberships.spaceId, teamId))
    .orderBy(asc(memberships.joinedAt), asc(memberships.userId));
  return rows.map((r) => ({
    userId: r.userId,
    name: r.name,
    ...(r.image ? { image: r.image } : {}),
    role: r.role,
    joinedAt: r.joinedAt.toISOString(),
  }));
}

/** Deletes one membership row; returns whether a row existed. */
export async function removeMembership(db: Db, teamId: string, userId: string): Promise<boolean> {
  const rows = await db
    .delete(memberships)
    .where(and(eq(memberships.spaceId, teamId), eq(memberships.userId, userId)))
    .returning({ userId: memberships.userId });
  return rows.length > 0;
}

export async function memberRole(db: Db, teamId: string, userId: string): Promise<MemberInfo['role'] | null> {
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.spaceId, teamId), eq(memberships.userId, userId)));
  return row?.role ?? null;
}
