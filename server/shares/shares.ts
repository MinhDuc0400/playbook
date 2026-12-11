/**
 * Share links (FR-SHR-01..04): create, list mine, revoke, and load the public view. A share stores record ids,
 * not a snapshot, so the link shows the live records and a deleted record drops out. The share id is the only
 * secret in the link.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { ShareKindSchema } from '@/api/contract';
import type { PublicShare, RecordKind, ShareInfo, SpaceRole } from '@/api/contract';
import type { Install, Matchup, Play } from '@/domain/types';
import type { Db } from '../db/client';
import { memberships, records, shares, spaces } from '../db/schema';
import type { SpaceSettingsData } from '../sync/validate';
import { toPublicShare } from './publicShare';

/** 21 url-safe characters, about 126 random bits. */
export const SHARE_ID_LENGTH = 21;
/** Most records one share may list. */
export const MAX_SHARE_RECORDS = 500;

export const CreateShareSchema = z.object({
  spaceId: z.string().min(1),
  kind: ShareKindSchema,
  recordIds: z.array(z.string().min(1)).min(1).max(MAX_SHARE_RECORDS),
  title: z.string().trim().min(1).max(100),
});
export type CreateShareBody = z.infer<typeof CreateShareSchema>;

type ShareRow = typeof shares.$inferSelect;

function toShareInfo(row: ShareRow, origin: string): ShareInfo {
  return {
    id: row.id,
    spaceId: row.spaceId,
    title: row.title,
    kind: row.kind,
    recordIds: row.recordIds,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    url: `${origin}/s/${row.id}`,
  };
}

/** The caller's role in a live space of any kind (personal or team), or null. */
export async function spaceRole(db: Db, spaceId: string, userId: string): Promise<SpaceRole | null> {
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(spaces, eq(spaces.id, memberships.spaceId))
    .where(and(eq(memberships.spaceId, spaceId), eq(memberships.userId, userId), isNull(spaces.deletedAt)));
  return row?.role ?? null;
}

export type CreateShareResult =
  { ok: true; share: ShareInfo } | { ok: false; error: 'bad-request' | 'forbidden' | 'not-found' };

/**
 * Creates a share after the caller's membership check. Any listed id stored in another space is `forbidden`;
 * a missing or deleted id, or one of the wrong kind, is `bad-request`. Duplicate ids are kept once, in order.
 */
export async function createShare(
  db: Db,
  userId: string,
  body: CreateShareBody,
  now: Date,
  origin: string,
): Promise<CreateShareResult> {
  if (!(await spaceRole(db, body.spaceId, userId))) return { ok: false, error: 'not-found' };
  const ids = [...new Set(body.recordIds)];
  if (body.kind === 'install' && ids.length !== 1) return { ok: false, error: 'bad-request' };

  const rows = await db
    .select({ id: records.id, spaceId: records.spaceId, kind: records.kind, deleted: records.deleted })
    .from(records)
    .where(inArray(records.id, ids));
  if (rows.some((r) => r.spaceId !== body.spaceId)) return { ok: false, error: 'forbidden' };
  const want: RecordKind = body.kind === 'plays' ? 'play' : 'install';
  if (rows.length !== ids.length || rows.some((r) => r.deleted || r.kind !== want)) {
    return { ok: false, error: 'bad-request' };
  }

  const [row] = await db
    .insert(shares)
    .values({
      id: nanoid(SHARE_ID_LENGTH),
      spaceId: body.spaceId,
      createdBy: userId,
      title: body.title,
      kind: body.kind,
      recordIds: ids,
      createdAt: now,
    })
    .returning();
  if (!row) throw new Error('share insert returned no row');
  return { ok: true, share: toShareInfo(row, origin) };
}

/** My non-revoked shares in live spaces I still belong to, newest first. */
export async function listMyShares(db: Db, userId: string, origin: string): Promise<ShareInfo[]> {
  const rows = await db
    .select({ share: shares })
    .from(shares)
    .innerJoin(spaces, eq(spaces.id, shares.spaceId))
    .innerJoin(memberships, and(eq(memberships.spaceId, shares.spaceId), eq(memberships.userId, userId)))
    .where(and(eq(shares.createdBy, userId), isNull(shares.revokedAt), isNull(spaces.deletedAt)))
    .orderBy(desc(shares.createdAt), desc(shares.id));
  return rows.map((r) => toShareInfo(r.share, origin));
}

/**
 * Revokes a share: allowed for its creator or the space owner while they belong to the live space. Unknown
 * share or a caller outside the space is `not-found`; another member is `forbidden`. A second revoke is ok and
 * keeps the first `revokedAt`.
 */
export async function revokeShare(
  db: Db,
  shareId: string,
  userId: string,
  now: Date,
): Promise<'ok' | 'forbidden' | 'not-found'> {
  const [share] = await db
    .select({ spaceId: shares.spaceId, createdBy: shares.createdBy })
    .from(shares)
    .where(eq(shares.id, shareId));
  if (!share) return 'not-found';
  const role = await spaceRole(db, share.spaceId, userId);
  if (!role) return 'not-found';
  if (share.createdBy !== userId && role !== 'owner') return 'forbidden';
  await db
    .update(shares)
    .set({ revokedAt: now })
    .where(and(eq(shares.id, shareId), isNull(shares.revokedAt)));
  return 'ok';
}

async function liveRecords(
  db: Db,
  spaceId: string,
  kind: RecordKind,
  ids: readonly string[],
): Promise<unknown[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ data: records.data })
    .from(records)
    .where(
      and(
        eq(records.spaceId, spaceId),
        eq(records.kind, kind),
        eq(records.deleted, false),
        inArray(records.id, [...new Set(ids)]),
      ),
    );
  return rows.map((r) => r.data);
}

/**
 * The public view of a share, or null when it is unknown, revoked, or its space is deleted. Loads only live
 * records of the share's own space and of the kinds a view can show (play, matchup, install, settings).
 */
export async function loadPublicShare(db: Db, shareId: string): Promise<PublicShare | null> {
  const [found] = await db
    .select({ share: shares, deletedAt: spaces.deletedAt })
    .from(shares)
    .innerJoin(spaces, eq(spaces.id, shares.spaceId))
    .where(eq(shares.id, shareId));
  if (!found || found.share.revokedAt || found.deletedAt) return null;
  const { share } = found;

  const [settingsRow] = await liveRecords(db, share.spaceId, 'settings', [`settings:${share.spaceId}`]);
  const settings = (settingsRow ?? null) as SpaceSettingsData | null;

  if (share.kind === 'plays') {
    const plays = (await liveRecords(db, share.spaceId, 'play', share.recordIds)) as Play[];
    return toPublicShare(share, { plays, matchups: [], install: null, settings });
  }

  const [installData] = await liveRecords(db, share.spaceId, 'install', share.recordIds.slice(0, 1));
  const install = (installData ?? null) as Install | null;
  const matchups = install
    ? ((await liveRecords(
        db,
        share.spaceId,
        'matchup',
        install.items.map((i) => i.matchupId),
      )) as Matchup[])
    : [];
  const plays = (await liveRecords(
    db,
    share.spaceId,
    'play',
    matchups.flatMap((m) => [m.offensePlayId, m.defensePlayId]),
  )) as Play[];
  return toPublicShare(share, { plays, matchups, install, settings });
}
