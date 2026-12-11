import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import type { InviteInfo, InvitePreview, SpaceInfo } from '@/api/contract';
import type { Db } from '../db/client';
import { invites, memberships, spaces } from '../db/schema';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Creates an invite; the raw token is returned once and only its hash is stored. */
export async function createInvite(
  db: Db,
  teamId: string,
  userId: string,
  now: Date,
  origin: string,
): Promise<InviteInfo> {
  const token = randomBytes(32).toString('base64url');
  const id = nanoid();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  await db
    .insert(invites)
    .values({ id, tokenHash: hashToken(token), spaceId: teamId, createdBy: userId, expiresAt });
  return { id, url: `${origin}/join/${token}`, expiresAt: expiresAt.toISOString(), uses: 0 };
}

/** Active (not revoked, not expired) invites by expiry. `url` is empty: the token is never recoverable. */
export async function listInvites(db: Db, teamId: string, now: Date): Promise<InviteInfo[]> {
  const rows = await db
    .select()
    .from(invites)
    .where(and(eq(invites.spaceId, teamId), isNull(invites.revokedAt), gt(invites.expiresAt, now)))
    .orderBy(asc(invites.expiresAt));
  return rows.map((r) => ({ id: r.id, url: '', expiresAt: r.expiresAt.toISOString(), uses: r.uses }));
}

/** Idempotent revoke; false when the invite does not exist in this team. */
export async function revokeInvite(db: Db, teamId: string, inviteId: string, now: Date): Promise<boolean> {
  const [row] = await db
    .select({ id: invites.id })
    .from(invites)
    .where(and(eq(invites.id, inviteId), eq(invites.spaceId, teamId)));
  if (!row) return false;
  await db
    .update(invites)
    .set({ revokedAt: now })
    .where(and(eq(invites.id, inviteId), isNull(invites.revokedAt)));
  return true;
}

export type InviteLookup =
  | { status: 'not-found' | 'gone' }
  | { status: 'ok'; inviteId: string; team: { id: string; name: string; ownerId: string } };

export async function lookupInvite(db: Db, token: string, now: Date): Promise<InviteLookup> {
  const [row] = await db
    .select({
      inviteId: invites.id,
      expiresAt: invites.expiresAt,
      revokedAt: invites.revokedAt,
      teamId: spaces.id,
      name: spaces.name,
      ownerId: spaces.ownerId,
      kind: spaces.kind,
      deletedAt: spaces.deletedAt,
    })
    .from(invites)
    .innerJoin(spaces, eq(spaces.id, invites.spaceId))
    .where(eq(invites.tokenHash, hashToken(token)));
  if (!row) return { status: 'not-found' };
  if (row.revokedAt || row.expiresAt.getTime() <= now.getTime() || row.deletedAt || row.kind !== 'team') {
    return { status: 'gone' };
  }
  return {
    status: 'ok',
    inviteId: row.inviteId,
    team: { id: row.teamId, name: row.name, ownerId: row.ownerId },
  };
}

async function roleOf(db: Db, teamId: string, userId: string): Promise<'owner' | 'member' | null> {
  const [m] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.spaceId, teamId), eq(memberships.userId, userId)));
  return m?.role ?? null;
}

export async function previewInvite(
  db: Db,
  found: Extract<InviteLookup, { status: 'ok' }>,
  userId: string,
): Promise<InvitePreview> {
  return {
    teamName: found.team.name,
    spaceId: found.team.id,
    alreadyMember: (await roleOf(db, found.team.id, userId)) !== null,
  };
}

/** Joins as member. The insert is conflict-safe and `uses` only moves when a row was inserted. */
export async function acceptInvite(
  db: Db,
  found: Extract<InviteLookup, { status: 'ok' }>,
  userId: string,
): Promise<SpaceInfo> {
  const { team } = found;
  const inserted = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(memberships)
      .values({ spaceId: team.id, userId, role: 'member' })
      .onConflictDoNothing()
      .returning({ userId: memberships.userId });
    if (rows.length > 0) {
      await tx
        .update(invites)
        .set({ uses: sql`${invites.uses} + 1` })
        .where(eq(invites.id, found.inviteId));
    }
    return rows.length > 0;
  });
  const role = inserted ? 'member' : ((await roleOf(db, team.id, userId)) ?? 'member');
  return { id: team.id, kind: 'team', name: team.name, role, ownerId: team.ownerId };
}
