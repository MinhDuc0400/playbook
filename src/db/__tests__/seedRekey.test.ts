import { describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { isPortableId, rekeyRecords, type SpaceRecords } from '@/domain/copy';
import { createDefaultFields } from '@/domain/field';
import type { Stored } from '@/domain/spaces';
import { BANGKOK_IDS, createBangkokContent } from '../seed/bangkok';
import { createSamplePlays, SEED_IDS } from '../seed/samplePlays';

const NOW = 1_800_000_000_000;
const local = <T extends object>(rec: T): Stored<T> => ({ ...rec, spaceId: LOCAL_SPACE_ID });

/** Lives in db/ (not domain/) because it reads the real seed content; domain never imports @/db. */
describe('seed ids and rekey (FR-SYNC, FR-TEAM-03)', () => {
  it('T-SYNC-31 rekey replaces every real seed id', () => {
    const samples = createSamplePlays(NOW);
    const bangkok = createBangkokContent(NOW, createDefaultFields()['5v5']);
    const recs: SpaceRecords = {
      plays: [...samples, ...bangkok.plays].map(local),
      matchups: bangkok.matchups.map(local),
      installs: [local(bangkok.install)],
      lineups: [],
      athletes: [],
    };
    const seedIds = [
      ...Object.values(SEED_IDS),
      BANGKOK_IDS.bunchTight,
      BANGKOK_IDS.rush,
      BANGKOK_IDS.spy,
      BANGKOK_IDS.install,
      ...BANGKOK_IDS.matchups,
      ...samples.map((p) => p.id),
    ];
    // The case that slipped through before: a seed id that is exactly nanoid-shaped.
    expect(BANGKOK_IDS.rush).toMatch(/^[A-Za-z0-9_-]{21}$/);
    for (const id of seedIds) expect(isPortableId(id), id).toBe(false);

    let n = 0;
    const { recs: out, idMap } = rekeyRecords(recs, () => `new${String(++n).padStart(18, '0')}`);

    const allIn = [...recs.plays, ...recs.matchups, ...recs.installs].map((r) => r.id);
    const allOut = [...out.plays, ...out.matchups, ...out.installs].map((r) => r.id);
    for (const id of new Set([...seedIds, ...allIn])) {
      expect(idMap[id], id).toBeDefined();
      expect(allOut, id).not.toContain(id);
    }
    expect(new Set(allOut).size).toBe(allOut.length);
    for (const id of allOut) expect(isPortableId(id), id).toBe(true);

    // References follow the new ids.
    const playIds = new Set(out.plays.map((p) => p.id));
    const matchupIds = new Set(out.matchups.map((m) => m.id));
    for (const m of out.matchups) {
      expect(playIds.has(m.offensePlayId)).toBe(true);
      expect(playIds.has(m.defensePlayId)).toBe(true);
    }
    for (const it of out.installs[0]!.items) expect(matchupIds.has(it.matchupId)).toBe(true);
    expect(out.installs[0]!.items).toHaveLength(bangkok.install.items.length);
  });
});
