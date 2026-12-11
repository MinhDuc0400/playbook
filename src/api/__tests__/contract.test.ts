import { describe, expect, it } from 'vitest';
import { PullResponseSchema, PushRequestSchema, type PullResponse } from '../contract';
import { API } from '../routes';

const change = (over: Record<string, unknown> = {}) => ({
  id: 'a',
  kind: 'play',
  spaceId: 'local',
  op: 'put',
  baseVersion: null,
  data: { x: 1 },
  ...over,
});

describe('T-SYNC-01 contract', () => {
  it('PushRequestSchema accepts 200 changes and rejects 201', () => {
    const mk = (n: number) => ({ schemaVersion: 3, changes: Array.from({ length: n }, () => change()) });
    expect(PushRequestSchema.safeParse(mk(200)).success).toBe(true);
    expect(PushRequestSchema.safeParse(mk(201)).success).toBe(false);
  });

  it("PushRequestSchema rejects op 'move'", () => {
    const r = PushRequestSchema.safeParse({ schemaVersion: 3, changes: [change({ op: 'move' })] });
    expect(r.success).toBe(false);
  });

  it('PullResponseSchema round-trips a sample', () => {
    const sample: PullResponse = {
      spaces: [{ id: 's1', kind: 'team', name: 'Team', role: 'member', ownerId: 'u1' }],
      records: [
        {
          id: 'r1',
          kind: 'play',
          spaceId: 's1',
          data: { name: 'p' },
          schemaVersion: 3,
          originId: null,
          createdBy: 'u1',
          version: 4,
          deleted: false,
        },
      ],
      cursors: { s1: 4 },
      hasMore: false,
    };
    expect(PullResponseSchema.parse(sample)).toEqual(sample);
  });

  it('every API route is "<METHOD> /api/..."', () => {
    for (const v of Object.values(API)) expect(v).toMatch(/^(GET|POST|PATCH|DELETE) \/api\//);
  });
});
