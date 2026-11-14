import { describe, expect, it } from 'vitest';
import { createDefaultFields } from '@/domain/field';
import type { SimEvent, SimInput } from '@/domain/types';
import { simulate } from '@/engine/simulate';
import { makeInput } from '@/engine/__tests__/fixtures';
import { createBangkokContent } from '../seed/bangkok';
import { createSamplePlays, SEED_IDS } from '../seed/samplePlays';

/** D-55: the seeded Bangkok defenses in the sim (lives in db/ because engine tests stay pure). */
const RED_ZONE = { x: 0, yardLine: 45 };
const field = createDefaultFields()['5v5'];

/** Last area claim per defender from `ruleFired` events with a target. */
function claims(events: SimEvent[]): Record<string, { receiverId: string; t: number }> {
  const out: Record<string, { receiverId: string; t: number }> = {};
  for (const e of events) {
    if (e.type !== 'ruleFired' || !e.playerId || !e.targetId) continue;
    out[e.playerId] = { receiverId: e.targetId, t: e.t };
  }
  return out;
}

describe('D-55 seeded Bangkok: CB + LB/S read the two on their side', () => {
  const content = createBangkokContent(1, field);
  const flood = createSamplePlays(1).find((p) => p.id === SEED_IDS.flood)!;
  const run = (def: SimInput['defense'], off: SimInput['offense']) =>
    claims(simulate(makeInput(off, def, { ballSpot: RED_ZONE })).events);

  it('Rush vs Bunch Tight: Y out first → CB1 on Y, S on Z; LB picks C going deep', () => {
    for (const def of [content.plays[1]!, content.plays[2]!]) {
      const c = run(def, content.plays[0]!);
      const at = (label: string) => c[`${def.id}-${label}`];
      expect(at('cb1')).toMatchObject({ receiverId: `${content.plays[0]!.id}-y` });
      expect(at('s')).toMatchObject({ receiverId: `${content.plays[0]!.id}-z` });
      expect(at('cb1')!.t).toBe(at('s')!.t);
      expect(at('lb')).toMatchObject({ receiverId: `${content.plays[0]!.id}-c` });
    }
  });

  it("vs Trips Flood: Z already in CB1's area at the snap → CB1 on Z, S on Y right away", () => {
    const def = content.plays[1]!;
    const c = run(def, flood);
    expect(c[`${def.id}-cb1`]).toMatchObject({ receiverId: 'seed-off-trips-flood-z' });
    expect(c[`${def.id}-s`]).toMatchObject({ receiverId: 'seed-off-trips-flood-y' });
    expect(c[`${def.id}-s`]!.t).toBeLessThan(0.5);
  });
});
