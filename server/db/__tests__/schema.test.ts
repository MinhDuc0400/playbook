import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../../test/testDb';
import type { Db } from '../client';
import { createNeonDb, nextVersion, rowsOf } from '../client';
import { migrationsFolder } from '../paths';
import { records, spaces, user } from '../schema';

let db: Db;

async function addUser(id: string): Promise<void> {
  await db.insert(user).values({ id, name: id, email: `${id}@example.com` });
}

beforeEach(async () => {
  db = await createTestDb();
});

describe('server db schema', () => {
  it('T-SRV-01 migrations apply on PGlite', async () => {
    const res = await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public'`,
    );
    const names = rowsOf<{ table_name: string }>(res).map((r) => r.table_name);
    for (const t of [
      'user',
      'session',
      'account',
      'verification',
      'spaces',
      'memberships',
      'invites',
      'records',
      'shares',
    ]) {
      expect(names).toContain(t);
    }
  });

  it('T-SRV-02 one personal space per user', async () => {
    await addUser('u1');
    await db.insert(spaces).values({ id: 's1', kind: 'personal', name: 'Mine', ownerId: 'u1' });
    await expect(
      db.insert(spaces).values({ id: 's2', kind: 'personal', name: 'Again', ownerId: 'u1' }),
    ).rejects.toThrow();
    // teams are unrestricted
    await db.insert(spaces).values({ id: 't1', kind: 'team', name: 'A', ownerId: 'u1' });
    await db.insert(spaces).values({ id: 't2', kind: 'team', name: 'B', ownerId: 'u1' });
  });

  it('T-SRV-03 version counter is global and transactional', async () => {
    const a = await db.transaction((tx) => nextVersion(tx));
    const b = await db.transaction((tx) => nextVersion(tx));
    const c = await nextVersion(db);
    expect(typeof a).toBe('number');
    expect(b).toBe(a + 1);
    expect(c).toBe(b + 1);
    await expect(
      db.transaction(async (tx) => {
        await nextVersion(tx);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await nextVersion(db)).toBe(c + 1);
    // the old sequence is gone
    await expect(db.execute(sql`select nextval('record_version')`)).rejects.toThrow();
  });

  it('T-SRV-05 the counter migration starts after the old sequence and every stored version', async () => {
    // apply 0000-0001 only, use the sequence and store a record, then apply the rest
    const dir = mkdtempSync(join(tmpdir(), 'flagbook-mig-'));
    try {
      const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta/_journal.json'), 'utf8')) as {
        entries: { idx: number; tag: string }[];
      };
      const early = journal.entries.filter((e) => e.idx <= 1);
      mkdirSync(join(dir, 'meta'));
      writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: early }));
      for (const e of early) copyFileSync(join(migrationsFolder, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));

      for (const [seqUses, maxStored, expected] of [
        [0, null, 1],
        [3, null, 4],
        [3, 9, 10],
        [12, 9, 13],
      ] as const) {
        const pg = drizzle(new PGlite());
        await migrate(pg, { migrationsFolder: dir });
        const old = pg as unknown as Db;
        for (let i = 0; i < seqUses; i++) await old.execute(sql`select nextval('record_version')`);
        if (maxStored !== null) {
          await old.insert(user).values({ id: 'u1', name: 'u1', email: 'u1@example.com' });
          await old.insert(spaces).values({ id: 's1', kind: 'personal', name: 'Mine', ownerId: 'u1' });
          await old.insert(records).values({
            id: 'r1',
            spaceId: 's1',
            kind: 'play',
            data: {},
            schemaVersion: 3,
            createdBy: 'u1',
            updatedBy: 'u1',
            version: maxStored,
          });
        }
        await migrate(pg, { migrationsFolder });
        expect(await nextVersion(old)).toBe(expected);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('neon client', () => {
  it('T-SRV-04 Neon client supports transactions', () => {
    const neonDb = createNeonDb('postgres://u:p@localhost/db') as unknown as {
      session: { constructor: { name: string } };
      $client: { end: () => Promise<void> };
    };
    // neon-serverless session (neon-http throws on transaction())
    expect(neonDb.session.constructor.name).toBe('NeonSession');
    void neonDb.$client.end().catch(() => undefined);
  });
});
