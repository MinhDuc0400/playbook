import { describe, expect, it } from 'vitest';
import { canWriteRecord } from '../permissions';
import type { RecordKind, SpaceKind, SpaceRole } from '../contract';

type Case = [string, SpaceKind, SpaceRole, RecordKind, string | undefined, boolean];

describe('T-TEAM-01 canWriteRecord', () => {
  const cases: Case[] = [
    ['personal space always writable', 'personal', 'owner', 'settings', 'someone', true],
    ['team owner any kind', 'team', 'owner', 'play', 'other', true],
    ['team owner settings', 'team', 'owner', 'settings', 'other', true],
    ['member own play', 'team', 'member', 'play', 'me', true],
    ['member other play', 'team', 'member', 'play', 'other', false],
    ['member settings', 'team', 'member', 'settings', 'me', false],
    ['member new record', 'team', 'member', 'play', undefined, true],
  ];
  it.each(cases)('%s', (_n, spaceKind, role, kind, createdBy, expected) => {
    expect(canWriteRecord({ spaceKind, role, userId: 'me', kind, createdBy })).toBe(expected);
  });
});
