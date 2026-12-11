/**
 * Sync pull (FR-SYNC-06): every change in the user's non-deleted member spaces after the client's per-space
 * cursors, in global version order, at most PULL_PAGE_SIZE per response. Versions commit in order (single counter
 * row), so a cursor never skips a committed record. Records are sent as stored: never down-migrated, tombstones
 * included with their stored data and `deleted: true`.
 */
import { and, asc, eq, gt, or } from 'drizzle-orm';
import type { PullRequest, PullResponse, SessionUser } from '@/api/contract';
import type { Db } from '../db/client';
import { records } from '../db/schema';
import { listMySpaces } from '../spaces/personal';
import { toServerRecord } from './push';

export const PULL_PAGE_SIZE = 500;

export async function pullChanges(db: Db, user: SessionUser, body: PullRequest): Promise<PullResponse> {
  const spaces = await listMySpaces(db, user.id);
  const cursors: Record<string, number> = {};
  for (const s of spaces) cursors[s.id] = body.cursors[s.id] ?? 0;
  if (spaces.length === 0) return { spaces, records: [], cursors, hasMore: false };

  const rows = await db
    .select()
    .from(records)
    .where(or(...spaces.map((s) => and(eq(records.spaceId, s.id), gt(records.version, cursors[s.id]!)))))
    .orderBy(asc(records.version))
    .limit(PULL_PAGE_SIZE + 1);
  const hasMore = rows.length > PULL_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, PULL_PAGE_SIZE) : rows;
  for (const row of page) cursors[row.spaceId] = Math.max(cursors[row.spaceId] ?? 0, row.version);
  return { spaces, records: page.map(toServerRecord), cursors, hasMore };
}
