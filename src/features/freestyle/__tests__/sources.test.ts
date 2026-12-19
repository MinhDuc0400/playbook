import { describe, expect, it } from 'vitest';
import { makePlay } from '@/db/__tests__/fixtures';
import { sourceOf, toBoard } from '../sources';

describe('freestyle sources', () => {
  it('toBoard gives a new id, no meta, and the same content', () => {
    const saved = { ...makePlay('p1', { side: 'offense', name: 'Saved' }), spaceId: 'local', version: 4 };
    const board = toBoard(saved, 777, () => 'fresh');
    expect(board.id).toBe('fresh');
    expect(board.updatedAt).toBe(777);
    expect(board.name).toBe('Saved');
    expect(board.players).toEqual(saved.players);
    expect('spaceId' in board).toBe(false);
    expect('version' in board).toBe(false);
  });

  it('sourceOf records the saved play id, name, space and a content baseline', () => {
    const saved = { ...makePlay('p1', { side: 'defense', name: 'Cover' }), spaceId: 'team-1' };
    const src = sourceOf(saved);
    expect(src.playId).toBe('p1');
    expect(src.name).toBe('Cover');
    expect(src.spaceId).toBe('team-1');
    expect(src.baseline.players).toEqual(saved.players);
  });
});
