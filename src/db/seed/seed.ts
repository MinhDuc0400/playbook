/** First-open seeding (FR-DAT-05, FR-DAT-04) and versioned sample content (D-42). */
import { LOCAL_SPACE_ID } from '@/api/contract';
import { createDefaultSettings, normalizeSettings } from '@/domain/defaults';
import { META_KEYS, type Stored } from '@/domain/spaces';
import type { ID } from '@/domain/types';
import { withDbErrors } from '../errors';
import { getDb } from '../schema';
import { BANGKOK_IDS, createBangkokContent, SPY_ZONE_V2, spyZone, upgradeToPairRead } from './bangkok';
import { createSamplePlays } from './samplePlays';

/**
 * Version of the built-in sample content. 1 = the 6 sample plays, 2 = + Bunch Killer (Bangkok),
 * 3 = the Spy play's R zone reaches the back of the end zone (D-44), 4 = Bunch Killer LB/S read the two
 * receivers on their side (D-55).
 */
export const SEED_VERSION = 4;

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Sample content lives in the local space only (synced spaces never get seeds or seed upgrades). */
const local = <T extends object>(rec: T): Stored<T> => ({ ...rec, spaceId: LOCAL_SPACE_ID });
const isLocal = <T extends { spaceId: string }>(rec: T | undefined): rec is T =>
  rec?.spaceId === LOCAL_SPACE_ID;

/**
 * - No Settings record: write default Settings (seedVersion = SEED_VERSION), the sample plays and the v2
 *   content in one transaction → { seeded: true }.
 * - Settings with seedVersion missing or < 2: add each v2 record (plays, matchups, install) whose fixed id is
 *   missing (a matchup only when both its plays exist). Never overwrites; something deleted later is not re-added.
 * - seedVersion < 3: if the Spy play still has R's v2 zone exactly, replace that one action with the deeper
 *   zone (nothing else in the play changes). An edited zone or a deleted play is left alone.
 * - seedVersion < 4: the Rush and Spy plays' LB / S still on the inside rules a seed wrote get the pair read
 *   (`upgradeToPairRead`). Edited rules or a deleted play are left alone.
 * - Then seedVersion = SEED_VERSION.
 * Idempotent. Returns whether it seeded a fresh DB. Writes and upgrades only `spaceId: 'local'` records
 * (FR-SYNC-02), whatever the active space; an id taken in another space is never overwritten.
 */
export async function ensureSeeded(now: number = Date.now()): Promise<{ seeded: boolean }> {
  return withDbErrors(async () => {
    const db = getDb();
    return db.transaction('rw', [db.settings, db.plays, db.matchups, db.installs], async () => {
      const settings = await db.settings.get('app');
      if (!settings) {
        const fresh = { ...createDefaultSettings(), seedVersion: SEED_VERSION };
        const v2 = createBangkokContent(now, fresh.fields['5v5']);
        await db.settings.put(fresh);
        await db.plays.bulkPut([...createSamplePlays(now), ...v2.plays].map(local));
        await db.matchups.bulkPut(v2.matchups.map(local));
        await db.installs.put(local(v2.install));
        return { seeded: true };
      }
      if ((settings.seedVersion ?? 1) < 2) {
        const v2 = createBangkokContent(now, normalizeSettings(settings).fields['5v5']);
        for (const p of v2.plays) if (!(await db.plays.get(p.id))) await db.plays.put(local(p));
        // A matchup is only added when both its plays exist (the user may have deleted Trips Flood).
        const kept: string[] = [];
        for (const m of v2.matchups) {
          const ok =
            isLocal(await db.plays.get(m.offensePlayId)) && isLocal(await db.plays.get(m.defensePlayId));
          if (!ok) continue;
          kept.push(m.id);
          if (!(await db.matchups.get(m.id))) await db.matchups.put(local(m));
        }
        if (!(await db.installs.get(v2.install.id))) {
          const items = v2.install.items
            .filter((it) => kept.includes(it.matchupId))
            .map((it, order) => ({ ...it, order }));
          await db.installs.put(local({ ...v2.install, items }));
        }
      }
      if ((settings.seedVersion ?? 1) < 3) {
        const stored = await db.plays.get(BANGKOK_IDS.spy);
        const spy = isLocal(stored) ? stored : undefined;
        const r = spy?.players.find((s) => s.label === 'R');
        if (spy && r && r.actions.length === 1 && sameJson(r.actions[0], SPY_ZONE_V2)) {
          const deeper = spyZone(normalizeSettings(settings).fields['5v5']);
          await db.plays.put({
            ...spy,
            players: spy.players.map((s) => (s === r ? { ...s, actions: [deeper] } : s)),
          });
        }
      }
      if ((settings.seedVersion ?? 1) < 4) {
        for (const id of [BANGKOK_IDS.rush, BANGKOK_IDS.spy]) {
          const play = await db.plays.get(id);
          if (!isLocal(play)) continue;
          const next = upgradeToPairRead(play);
          if (next !== play) await db.plays.put(local(next));
        }
      }
      if ((settings.seedVersion ?? 1) < SEED_VERSION) {
        await db.settings.put({ ...settings, seedVersion: SEED_VERSION });
      }
      return { seeded: false };
    });
  });
}

/** Current seed content by id (timestamps 0, default fields), built once. */
let currentSeed: Map<ID, object> | null = null;
function seedById(): Map<ID, object> {
  if (!currentSeed) {
    const v2 = createBangkokContent(0, createDefaultSettings().fields['5v5']);
    const all: { id: ID }[] = [...createSamplePlays(0), ...v2.plays, ...v2.matchups, v2.install];
    currentSeed = new Map(all.map((r) => [r.id, r]));
  }
  return currentSeed;
}

const IGNORED = new Set<string>([...META_KEYS, 'createdAt', 'updatedAt']);

/** Deep equality of JSON-like values; key order and undefined-valued keys do not matter. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => k in rb && deepEqual(ra[k], rb[k]));
}

function content(rec: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) if (!IGNORED.has(k)) out[k] = v;
  return out;
}

/**
 * A built-in sample the user never changed (spec "First sign-in on a device", step 1): its id is a seed id and its
 * content equals the current seed set's record of that id (sample plays, Bangkok content with the default field),
 * ignoring sync meta and `createdAt` / `updatedAt`. A sample from an older seed version or built on a customised
 * field counts as changed, so it is kept rather than dropped.
 */
export function isUnchangedSample(rec: { id: ID }): boolean {
  const seed = seedById().get(rec.id);
  return seed !== undefined && deepEqual(content(rec), content(seed));
}
