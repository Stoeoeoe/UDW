import { describe, expect, it } from 'vitest';
import { tileIndex } from './islandGeography';
import { generateIslandCandidates } from './islandPlanner';
import { wildernessExample } from './islandPlanningExample';
import { insideOutline, pondShore } from './islandPondFeature';

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** The example Wilderness Island with one pond of the given size range. */
function withPond(min: number, max: number) {
  const { specification, definitions } = wildernessExample('base');
  definitions.push({
    id: 'base:test-pond',
    name: 'Pond',
    tags: ['water'],
    placement: { kind: 'pond', waterType: 'Lake_1', bankProfile: 'River_1' },
  });
  specification.intent.requests.push({
    id: 'pond',
    definition: 'base:test-pond',
    count: { allowed: { min: 1, max: 1 } },
    placement: { kind: 'pond', size: { min, max } },
  });
  return {
    specification,
    resources: {
      definitions,
      objectIds: new Set(['base:tree']),
      entityIds: new Set(['base:foraging-spot']),
      buildings: [],
      buildingExtents: {},
    },
  };
}

describe('pond shore', () => {
  it('is a closed blob about its size across, wandering in and out', () => {
    const shore = pondShore(6, seeded(3));
    const radii = shore.map(({ x, y }) => Math.hypot(x, y));
    expect(Math.min(...radii)).toBeGreaterThan(2);
    expect(Math.max(...radii)).toBeLessThan(4.2);
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.2);
    expect(insideOutline({ x: 0, y: 0 }, shore)).toBe(true);
    expect(insideOutline({ x: 5, y: 0 }, shore)).toBe(false);
  });
});

describe('planning a pond', () => {
  it('places it clear of other placements, blocking the way, on level ground with a level margin', () => {
    const { specification, resources } = withPond(3, 4);
    for (const candidate of generateIslandCandidates(specification, resources, [7, 42])) {
      const pond = candidate.instances.find(({ request }) => request === 'pond')!;
      expect(pond.blocksWalking).toBe(true);
      expect(pond.outline!.length).toBeGreaterThan(2);
      const area = [...pond.footprint, ...pond.clearance];
      // Nothing else stands on the pond or its margin.
      const others = new Set(
        candidate.instances
          .filter((instance) => instance !== pond)
          .flatMap(({ footprint }) => footprint.map((tile) => tileIndex(tile, candidate.width))),
      );
      expect(area.some((tile) => others.has(tileIndex(tile, candidate.width)))).toBe(false);
      // The pond and its margin are land, flat, at one level.
      const levels = new Set(area.map((tile) => candidate.elevation![tileIndex(tile, candidate.width)]));
      expect(levels.size).toBe(1);
      expect([...levels][0]).toBeGreaterThanOrEqual(0);
      expect(area.every((tile) => candidate.slopes![tileIndex(tile, candidate.width)] === 0)).toBe(true);
      expect(area.every((tile) => candidate.terrain[tileIndex(tile, candidate.width)] !== 0)).toBe(true);
      expect(candidate.diagnostics).toContainEqual(
        expect.objectContaining({ request: 'pond', id: 'pond-level', outcome: 'satisfied' }),
      );
    }
  });
});
