/**
 * Ready-made "Bunch Killer (Bangkok)" content (D-42, D-40): a tight Bunch offense, the Rush and No Rush Spy
 * area-match defenses from the user's diagrams, four red-zone matchups (ball on the 5) and an Install.
 * Fixed ids so seeding can check what is missing and never duplicate.
 */
import {
  SCHEMA_VERSION,
  type Action,
  type FieldConfig,
  type ID,
  type Install,
  type Matchup,
  type MatchRule,
  type Play,
  type PlayerSlot,
  type Point,
} from '@/domain/types';
import {
  cornerRules,
  insideRules,
  isSnapBackpedal,
  pairReadRules,
  templateRuleIds,
} from '@/domain/areaRules';
import { center, offensePlay, SEED_IDS, slot, wr } from './samplePlays';

export const BANGKOK_IDS = {
  bunchTight: 'seed-off-bunch-tight',
  rush: 'seed-def-bangkok-rush',
  spy: 'seed-def-bangkok-spy',
  install: 'seed-install-bangkok',
  matchups: [
    'seed-mu-bangkok-rush-bunch',
    'seed-mu-bangkok-spy-bunch',
    'seed-mu-bangkok-rush-flood',
    'seed-mu-bangkok-spy-flood',
  ],
} as const;

const RUSH_NAME = 'Zone: Bunch Killer (Bangkok) Rush';
const SPY_NAME = 'Zone: Bunch Killer (Bangkok) No Rush Spy';
const INSTALL_NAME = 'Red Zone – Bunch Killer (Bangkok)';
/** Play notes as seeds v2/v3 wrote them; seed v4 replaces them when untouched. */
const NOTES_V3 =
  'CB nhận receiver đầu tiên vào làn của mình; không ai vào thì đứng yên ở vị trí. ' +
  'LB/S bỏ qua receiver đầu tiên ra ngoài, nhận người thứ hai; không ai ra ngoài thì đá zone người còn lại.';
/** D-55. */
const NOTES =
  'CB và LB/S cùng phía đọc 2 receiver bên mình (phải: Strong #1, Strong #2; trái: Weak #1, C). ' +
  'Ai ra khu vực của CB trước thì CB man người đó, LB/S man người còn lại. ' +
  'Cả hai cùng ra ngoài hoặc cùng chạy dọc qua 5 yd: CB nhận người nông, LB/S nhận người sâu. ' +
  'Chưa rõ thì đá zone; receiver chưa ai nhận chạy sâu quá 5 yd thì người gần nhất nhận.';
/** Yards from the goal line the matchups are spotted at. */
const RED_ZONE_YARDS = 5;

const polygonZone = (polygon: Point[], dropPoint: Point): Action => ({
  type: 'zone',
  zone: { polygon },
  dropPoint,
});

/** The four area-match defenders shared by both plays (spec §7, measured from the diagrams). */
function coverage(playId: ID): PlayerSlot[] {
  const cb2 = slot(playId, 'CB', 'CB2', { x: -8, y: 3.5 }, [], 'outside');
  const lb = slot(
    playId,
    'LB',
    'LB',
    { x: -1.5, y: 3.5 },
    [
      polygonZone(
        [
          { x: -4.8, y: 0 },
          { x: 1.4, y: 0 },
          { x: -1.3, y: 6.5 },
        ],
        { x: -1.3, y: 3 },
      ),
    ],
    'inside',
  );
  const s = slot(
    playId,
    'S',
    'S',
    { x: 4, y: 3.5 },
    [
      polygonZone(
        [
          { x: -0.6, y: 0 },
          { x: 4.8, y: 0 },
          { x: 4.8, y: 6 },
        ],
        { x: 3.5, y: 3 },
      ),
    ],
    'inside',
  );
  const cb1 = slot(playId, 'CB', 'CB1', { x: 9, y: 3.5 }, [], 'outside');
  // D-48: Bunch Killer as area rules (ids `${slot.id}-bk`, `-bk2`…; distinct per slot, D-53).
  const bk = (slot: PlayerSlot) => templateRuleIds(slot.id);
  return [
    { ...cb2, matchRules: cornerRules(bk(cb2)) },
    { ...lb, matchRules: pairRules(lb, cb2.id) },
    { ...s, matchRules: pairRules(s, cb1.id) },
    { ...cb1, matchRules: cornerRules(bk(cb1)) },
  ];
}

/**
 * D-55: LB and S each read the two receivers on their side with the corner beside them (LB: Weak #1 and C;
 * S: Strong #1 and Strong #2).
 */
function pairRules(slot: PlayerSlot, cornerId: ID): MatchRule[] {
  const lb = slot.label === 'LB';
  return pairReadRules(
    templateRuleIds(slot.id),
    lb ? { kind: 'number', side: 'weak', number: 1 } : { kind: 'number', side: 'strong', number: 1 },
    lb ? { kind: 'role', role: 'C' } : { kind: 'number', side: 'strong', number: 2 },
    cornerId,
  );
}

const withoutPriority = (rules: readonly MatchRule[]): unknown[] => rules.map(({ priority: _p, ...r }) => r);
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Seed v4 (D-55): a Bangkok defense whose LB / S still has the inside rules an earlier seed wrote (the D-53
 * two-rule form or the D-48 one-rule form, a snap backpedal on top allowed) gets the pair read instead; the
 * snap backpedal stays first; untouched notes get the new text. Edited rules and everything else are left alone.
 * Same object when nothing changes.
 */
export function upgradeToPairRead(play: Play): Play {
  const corner = (label: string) => play.players.find((p) => p.label === label)?.id;
  const mates: Record<string, ID | undefined> = { LB: corner('CB2'), S: corner('CB1') };
  let changed = false;
  const players = play.players.map((slot) => {
    const mate = mates[slot.label];
    if (!mate || slot.id !== `${play.id}-${slot.label.toLowerCase()}`) return slot;
    const all = slot.matchRules ?? [];
    const snap = all.filter(isSnapBackpedal);
    const rest = all.filter((r) => !isSnapBackpedal(r)).sort((a, b) => a.priority - b.priority);
    const old = insideRules(templateRuleIds(slot.id), mate);
    const untouched =
      sameJson(withoutPriority(rest), withoutPriority(old)) ||
      sameJson(withoutPriority(rest), withoutPriority(old.slice(0, 1)));
    if (!untouched || snap.length > 1) return slot;
    changed = true;
    const next = [...snap, ...pairRules(slot, mate)].map((r, i) => ({ ...r, priority: i }));
    return { ...slot, matchRules: next };
  });
  if (!changed) return play;
  return play.notes === NOTES_V3 ? { ...play, players, notes: NOTES } : { ...play, players };
}

/** Spy R's zone "MID": x −6..7, from just past the LOS to the back of the end zone with the ball on the 5 (D-44). */
export function spyZone(field: FieldConfig): Action {
  const back = RED_ZONE_YARDS + field.endZoneDepth;
  return polygonZone(
    [
      { x: -6, y: 1.5 },
      { x: 7, y: 1.5 },
      { x: 7, y: back },
      { x: -6, y: back },
    ],
    { x: 0.5, y: 5 },
  );
}

/** Spy R's zone as seed v2 wrote it (stopped 10 yd past the LOS); seed v3 replaces it when untouched. */
export const SPY_ZONE_V2: Action = polygonZone(
  [
    { x: -6, y: 1.5 },
    { x: 7, y: 1.5 },
    { x: 7, y: 10 },
    { x: -6, y: 10 },
  ],
  { x: 0.5, y: 5 },
);

function defensePlay(id: ID, name: string, r: PlayerSlot, now: number): Play {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name,
    side: 'defense',
    format: '5v5',
    formation: 'Bunch Killer',
    strength: 'right',
    alignTo: 'ball',
    players: [...coverage(id), r],
    tags: ['cov:zone', 'cov:match', 'red-zone', 'vs:bunch', 'vs:trips'],
    notes: NOTES,
    createdAt: now,
    updatedAt: now,
  };
}

function matchup(id: ID, defensePlayId: ID, offensePlayId: ID, yardLine: number, now: number): Matchup {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    offensePlayId,
    offenseFlipped: false,
    defensePlayId,
    defenseFlip: 'auto',
    overrides: [],
    anticipation: 0.5,
    ballSpot: { x: 0, yardLine },
    seed: 1,
    noise: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function createBangkokContent(
  now: number,
  field: FieldConfig,
): { plays: Play[]; matchups: Matchup[]; install: Install } {
  const b = BANGKOK_IDS.bunchTight;
  const bunch = offensePlay(
    {
      id: b,
      name: 'Bunch Tight',
      formation: 'Bunch',
      strength: 'right',
      tags: ['red-zone', 'concept:bunch'],
      c: center(b, 'go', 10, 1),
      receivers: [wr(b, 'X', -3, 'slant', 3), wr(b, 'Y', 3, 'flat', 1), wr(b, 'Z', 6, 'corner', 5)],
      progression: ['Y', 'Z', 'X', 'C'],
    },
    now,
  );
  // offensePlay puts C before the receivers; order the slots left to right like the diagram.
  const order = ['Q', 'X', 'C', 'Y', 'Z'];
  bunch.players.sort((a, c) => order.indexOf(a.label) - order.indexOf(c.label));

  const rush = defensePlay(
    BANGKOK_IDS.rush,
    RUSH_NAME,
    slot(BANGKOK_IDS.rush, 'R', 'R', { x: -7, y: 7 }, [{ type: 'rush', path: [{ x: 0, y: -5 }], delay: 0 }]),
    now,
  );
  const spy = defensePlay(
    BANGKOK_IDS.spy,
    SPY_NAME,
    slot(BANGKOK_IDS.spy, 'R', 'R', { x: 0.5, y: 7 }, [spyZone(field)]),
    now,
  );

  const yardLine = field.length - RED_ZONE_YARDS;
  const [m1, m2, m3, m4] = BANGKOK_IDS.matchups;
  const matchups = [
    matchup(m1, rush.id, bunch.id, yardLine, now),
    matchup(m2, spy.id, bunch.id, yardLine, now),
    matchup(m3, rush.id, SEED_IDS.flood, yardLine, now),
    matchup(m4, spy.id, SEED_IDS.flood, yardLine, now),
  ];
  const install: Install = {
    id: BANGKOK_IDS.install,
    schemaVersion: SCHEMA_VERSION,
    name: INSTALL_NAME,
    description: 'Red zone (≤ 5 yd, no-run zone) vs Bunch / Trips.',
    items: matchups.map((m, i) => ({
      id: `${BANGKOK_IDS.install}-item-${i + 1}`,
      matchupId: m.id,
      order: i,
    })),
    createdAt: now,
    updatedAt: now,
  };
  return { plays: [bunch, rush, spy], matchups, install };
}
