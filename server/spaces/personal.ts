import { and, eq, isNull } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import type { SessionUser, SpaceInfo } from '@/api/contract';
import type { Db } from '../db/client';
import { memberships, spaces } from '../db/schema';

export const PERSONAL_SPACE_NAME = 'Của tôi';

export async function listMySpaces(db: Db, userId: string): Promise<SpaceInfo[]> {
  const rows = await db
    .select({
      id: spaces.id,
      kind: spaces.kind,
      name: spaces.name,
      ownerId: spaces.ownerId,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(spaces, eq(spaces.id, memberships.spaceId))
    .where(and(eq(memberships.userId, userId), isNull(spaces.deletedAt)))
    .orderBy(spaces.createdAt, spaces.id);
  return rows;
}

/** Creates the user's personal space on first call; safe under parallel calls. */
export async function ensurePersonalSpace(db: Db, user: SessionUser): Promise<SpaceInfo> {
  await db
    .insert(spaces)
    .values({ id: nanoid(), kind: 'personal', name: PERSONAL_SPACE_NAME, ownerId: user.id })
    .onConflictDoNothing();
  const [space] = await db
    .select()
    .from(spaces)
    .where(and(eq(spaces.ownerId, user.id), eq(spaces.kind, 'personal')));
  if (!space) throw new Error('personal space missing after insert');
  await db
    .insert(memberships)
    .values({ spaceId: space.id, userId: user.id, role: 'owner' })
    .onConflictDoNothing();
  return { id: space.id, kind: 'personal', name: space.name, role: 'owner', ownerId: user.id };
}
