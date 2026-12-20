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

/** Where the cottage's bake stands: its footprint, and a chimney stack reaching two tiles past its east wall. */
const extent = { x: 0, y: 0, width: 6, depth: 3 };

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
      buildingExtents: { [cottage.id]: extent },
    },
  };
}

describe('island building shape', () => {
  it('counts the footprint from the door, north up, with the step out of the door', () => {
    const { cells, extent: covered, front } = islandBuildingShape(cottage, extent);
    expect(cells).toHaveLength(12);
    expect(covered).toHaveLength(18);
    expect(covered).toContainEqual({ x: 4, y: 2 });
    expect(cells).toContainEqual({ x: 0, y: 0 });
    expect(cells).toContainEqual({ x: -1, y: 2 });
    expect(cells).toContainEqual({ x: 2, y: 2 });
    expect(front).toEqual({ x: 0, y: -1 });
  });

  it('refuses a building with an interior map, which may be placed only once', () => {
    expect(() => islandBuildingShape({ ...cottage, interiorMapId: 'test:inside' }, extent)).toThrow(/no interior map/);
  });

  it('refuses a building whose exterior is not baked with its extent', () => {
    expect(() => islandBuildingShape(cottage, undefined)).toThrow(/Bake Cottage's exterior/);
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
      // The footprint and a tile round it are level; the stack's ground beyond need not be.
      const levelled = area.filter((tile) =>
        house.footprint.some(({ x, y }) => Math.abs(x - tile.x) <= 1 && Math.abs(y - tile.y) <= 1),
      );
      const levels = new Set(levelled.map((tile) => candidate.elevation![at(tile)]));
      expect(levels.size).toBe(1);
      expect(levelled.every((tile) => candidate.slopes![at(tile)] === 0)).toBe(true);
      expect(area.every((tile) => candidate.terrain[at(tile)] !== 0)).toBe(true);
      expect(candidate.diagnostics).toContainEqual(
        expect.objectContaining({ request: 'house', id: 'building-level', outcome: 'satisfied' }),
      );

      const trail = candidate.instances.find(({ request }) => request === 'trail')!;
      expect(trail.corridor.map(at)).toContain(at(house.anchor));

      // The stack past the east wall stands on the island, kept clear, but its ground is not levelled for it.
      const stack = [0, 1, 2].flatMap((north) => [3, 4].map((east) => ({ x: door.x + east, y: door.y + north })));
      for (const tile of stack) {
        expect(tile.x).toBeLessThan(candidate.width - 1);
        expect(house.clearance.map(at)).toContain(at(tile));
        expect(others.has(at(tile))).toBe(false);
      }
    }
  });

  it('refuses an element whose building is not in the project', () => {
    const { specification, resources } = withCottage();
    expect(() => generateIslandCandidates(specification, { ...resources, buildings: [] }, [7])).toThrow(
      /missing building test:cottage/,
    );
  });
});
