import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PushChange, SessionUser } from '@/api/contract';
import { SCHEMA_VERSION } from '@/domain/types';
import { nextVersion } from '../../db/client';
import { migrationsFolder } from '../../db/paths';
import type { Db } from '../../db/client';
import * as schema from '../../db/schema';
import { pushChanges } from '../push';

// PGlite is one connection and runs transactions one at a time, so two writers cannot really interleave
// here. These tests pin the mechanism instead: the version is an UPDATE ... RETURNING on the counter row,
// taken inside the change's transaction as the last statement before the write (Postgres holds that row
// lock until commit, so on Neon versions commit in increasing order).

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const SPACE = 'space-a';

let db: Db;
let log: string[];

beforeEach(async () => {
  log = [];
  const pg = drizzle(new PGlite(), { schema, logger: { logQuery: (q) => log.push(q) } });
  await migrate(pg, { migrationsFolder });
  db = pg as unknown as Db;
  await db.insert(schema.user).values({ id: alice.id, name: alice.name, email: alice.email });
  await db.insert(schema.spaces).values({ id: SPACE, kind: 'personal', name: 'Mine', ownerId: alice.id });
  await db.insert(schema.memberships).values({ spaceId: SPACE, userId: alice.id, role: 'owner' });
  log.length = 0;
});

const play = (id: string) => ({
  id,
  schemaVersion: SCHEMA_VERSION,
  name: id,
  side: 'offense',
  format: '5v5',
  formation: 'custom',
  strength: 'balanced',
  players: [],
  tags: [],
  createdAt: 1,
  updatedAt: 1,
});

const matchup = (id: string, playId: string) => ({
  id,
  schemaVersion: SCHEMA_VERSION,
  offensePlayId: playId,
  offenseFlipped: false,
  defensePlayId: playId,
  defenseFlip: 'auto',
  overrides: [],
  anticipation: 0,
  ballSpot: { x: 0, yardLine: 20 },
  seed: 1,
  noise: false,
  createdAt: 1,
  updatedAt: 1,
});

const put = (id: string, data: unknown, kind: PushChange['kind'] = 'play'): PushChange => ({
  id,
  kind,
  spaceId: SPACE,
  op: 'put',
  baseVersion: null,
  data,
});

const isCounterUpdate = (q: string) => q.startsWith('update "record_version_counter"');

describe('commit-ordered record versions (FR-SYNC-05)', () => {
  it('the version is the counter UPDATE ... RETURNING, the last statement before the record write', async () => {
    await pushChanges(db, alice, { schemaVersion: SCHEMA_VERSION, changes: [put('p1', play('p1'))] });
    log.length = 0;
    await pushChanges(db, alice, {
      schemaVersion: SCHEMA_VERSION,
      changes: [put('m1', matchup('m1', 'p1'), 'matchup')],
    });
    const bump = log.findIndex(isCounterUpdate);
    expect(log[bump]).toMatch(/set "v" = "record_version_counter"\."v" \+ 1 .* returning "v"$/);
    expect(log.filter(isCounterUpdate)).toHaveLength(1);
    // after every check: membership, the locked row read, the reference read
    const locked = log.findIndex(
      (q) => q.startsWith('select') && q.includes('from "records"') && q.endsWith('for update'),
    );
    const refs = log.findIndex((q) => q.includes('from "records"') && q.endsWith('for share'));
    expect(locked).toBeGreaterThan(0);
    expect(refs).toBeGreaterThan(locked);
    expect(bump).toBeGreaterThan(refs);
    // and right before the write
    expect(log[bump + 1]).toMatch(/^insert into "records"/);
  });

  it('a rejected change takes no version; a rolled back transaction gives its version back', async () => {
    const a = await nextVersion(db);
    log.length = 0;
    const res = await pushChanges(db, alice, {
      schemaVersion: SCHEMA_VERSION,
      changes: [put('bad', { nope: true }), put('m1', matchup('m1', 'missing'), 'matchup')],
    });
    expect(res.rejected.map((r) => r.reason)).toEqual(['invalid', 'missing-ref']);
    expect(log.some(isCounterUpdate)).toBe(false);
    await expect(
      db.transaction(async (tx) => {
        await nextVersion(tx as unknown as Db);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    // a sequence would have skipped a value here; the counter row is transactional
    expect(await nextVersion(db)).toBe(a + 1);
  });

  it('concurrent pushes: the change that commits first has the lower version', async () => {
    const commits: number[] = [];
    const tracking = Object.create(db, {
      transaction: {
        value: async (...args: Parameters<Db['transaction']>) => {
          const out = (await db.transaction(...args)) as { ok: boolean; version?: number };
          if (out.ok && out.version !== undefined) commits.push(out.version);
          return out;
        },
      },
    }) as Db;
    const [r1, r2] = await Promise.all([
      pushChanges(tracking, alice, {
        schemaVersion: SCHEMA_VERSION,
        changes: [put('a1', play('a1')), put('a2', play('a2'))],
      }),
      pushChanges(tracking, alice, {
        schemaVersion: SCHEMA_VERSION,
        changes: [put('b1', play('b1')), put('b2', play('b2'))],
      }),
    ]);
    expect(r1.accepted).toHaveLength(2);
    expect(r2.accepted).toHaveLength(2);
    expect(commits).toHaveLength(4);
    expect([...commits].sort((x, y) => x - y)).toEqual(commits);
    expect(new Set(commits).size).toBe(4);
    const [c] = await db.select().from(schema.recordVersionCounter);
    expect(c!.v).toBe(Math.max(...commits));
  });
});
