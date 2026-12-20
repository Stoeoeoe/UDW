import { describe, expect, it } from 'vitest';
import type { Building } from '../types/building';
import { islandBuildingShape } from './islandBuildingFeature';
import { tileIndex } from './islandGeography';
import { generateIslandCandidates } from './islandPlanner';
import { wildernessExample } from './islandPlanningExample';

/** A cottage four tiles wide and three deep, its door in the middle of the south wall. */
const cottage: Building = {
  formatVersion: 1,
  id: 'test:cottage',
  name: 'Cottage',
  kit: 'test:kit',
  floors: [],
  roof: {},
  massing: {
    blocks: [{ id: 'main', x: 0, y: 0, width: 4, depth: 3, storeys: 1, roof: { kind: 'gable', ridge: 'x', rise: 1 } }],
    entrance: { id: 'front', x: 1, y: 2, side: 'south' },
  },
} as Building;

/** The example Wilderness Island with the cottage, its required trail running from the landing to the cottage's door. */
function withCottage() {
  const { specification, definitions } = wildernessExample('base');
  definitions.push({
    id: 'base:test-cottage',
    name: 'Cottage',
    tags: ['building'],
    placement: { kind: 'building', building: cottage.id },
  });
  specification.intent.requests.push({
    id: 'house',
    definition: 'base:test-cottage',
    count: { allowed: { min: 1, max: 1 } },
    placement: { kind: 'building' },
  });
  const trail = specification.intent.requests.find(({ id }) => id === 'trail')!;
  if (trail.placement.kind !== 'trail') throw new Error('Expected the example trail.');
  trail.placement.to = 'house';
  // Required, so the planner tries again until the trail fits rather than leaving it out.
  trail.count = { allowed: { min: 1, max: 1 } };
  return {
    specification,
    resources: {
      definitions,
      objectIds: new Set(['base:tree']),
      entityIds: new Set(['base:foraging-spot']),
      buildings: [cottage],
    },
  };
}

describe('island building shape', () => {
  it('counts the footprint from the door, north up, with the step out of the door', () => {
    const { cells, front } = islandBuildingShape(cottage);
    expect(cells).toHaveLength(12);
    expect(cells).toContainEqual({ x: 0, y: 0 });
    expect(cells).toContainEqual({ x: -1, y: 2 });
    expect(cells).toContainEqual({ x: 2, y: 2 });
    expect(front).toEqual({ x: 0, y: -1 });
  });

  it('refuses a building with an interior map, which may be placed only once', () => {
    expect(() => islandBuildingShape({ ...cottage, interiorMapId: 'test:inside' })).toThrow(/no interior map/);
  });
});

describe('planning a building', () => {
  it('stands it on level land clear of other placements, with a trail reaching the tile before its door', () => {
    const { specification, resources } = withCottage();
    for (const candidate of generateIslandCandidates(specification, resources, [7, 42])) {
      const at = (tile: { x: number; y: number }) => tileIndex(tile, candidate.width);
      const house = candidate.instances.find(({ request }) => request === 'house')!;
      expect(house.footprint).toHaveLength(12);
      expect(house.blocksWalking).toBe(true);
      // The tile before the door lies outside the footprint, directly south of the door.
      const door = { x: house.anchor.x, y: house.anchor.y + 1 };
      expect(house.footprint.map(at)).toContain(at(door));
      expect(house.footprint.map(at)).not.toContain(at(house.anchor));

      const area = [...house.footprint, ...house.clearance];
      const others = new Set(
        candidate.instances.filter((instance) => instance !== house).flatMap(({ footprint }) => footprint.map(at)),
      );
      expect(area.some((tile) => others.has(at(tile)))).toBe(false);
      const levels = new Set(area.map((tile) => candidate.elevation![at(tile)]));
      expect(levels.size).toBe(1);
      expect(area.every((tile) => candidate.slopes![at(tile)] === 0)).toBe(true);
      expect(area.every((tile) => candidate.terrain[at(tile)] !== 0)).toBe(true);
      expect(candidate.diagnostics).toContainEqual(
        expect.objectContaining({ request: 'house', id: 'building-level', outcome: 'satisfied' }),
      );

      const trail = candidate.instances.find(({ request }) => request === 'trail')!;
      expect(trail.corridor.map(at)).toContain(at(house.anchor));
    }
  });

  it('refuses an element whose building is not in the project', () => {
    const { specification, resources } = withCottage();
    expect(() => generateIslandCandidates(specification, { ...resources, buildings: [] }, [7])).toThrow(
      /missing building test:cottage/,
    );
  });
});
