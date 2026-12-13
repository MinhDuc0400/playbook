/** The sample offense plays name their own concept (D-80). */
import { describe, expect, it } from 'vitest';
import { findConcepts } from '@/domain/playName';
import { createSamplePlays, SEED_IDS } from '../seed/samplePlays';

const seeds = createSamplePlays(0);
const seed = (id: string) => seeds.find((p) => p.id === id)!;

describe('sample plays and name suggestions (D-80)', () => {
  it('Trips Flood, Mesh and Smash are recognised as their concept', () => {
    expect(findConcepts(seed(SEED_IDS.flood))[0]).toBe('Flood');
    expect(findConcepts(seed(SEED_IDS.mesh))[0]).toBe('Mesh');
    expect(findConcepts(seed(SEED_IDS.smash))[0]).toBe('Smash');
  });
});
