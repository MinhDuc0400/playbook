import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../../test/testDb';
import type { Db } from '../client';
import { createNeonDb, nextVersion, rowsOf } from '../client';
import { spaces, user } from '../schema';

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

  it('T-SRV-03 version sequence is global', async () => {
    const a = await db.transaction((tx) => nextVersion(tx));
    const b = await db.transaction((tx) => nextVersion(tx));
    const c = await nextVersion(db);
    expect(typeof a).toBe('number');
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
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
