import { describe, expect, it } from 'vitest';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import house from '../../../../../../Assets/Vulcan/0204project/buildings/terrace-house.building.json';
import kitDocument from '../../../../../../Assets/Vulcan/0204project/kits/mediterranean.kit.json';
import type { Building } from '../../types/building';
import {
  architecturePlanProblems,
  assembleArchitectureShell,
  parseArchitectureKit,
} from './architectureKit';
import { footprintCollisionCells, placementOrigin } from './mapPlacement';
import { generateBuildingVariant } from './buildingVariant';
import { validateBuildingPlan } from './validate';
import { farmhouse, twoStoreyFarmhouse } from './farmhouse.fixture';

const kit = { ...parseArchitectureKit(kitDocument.source, manifest), appearance: kitDocument.appearance };

describe('the Mediterranean terrace house', () => {
  it('generates a reproducible façade while retaining the archetype entrance and lot', () => {
    const plan = { ...structuredClone(house), interiorMapId: 'base:terrace-interior' } as Building;
    const identity = { id: 'base:terrace-variant', name: 'Terrace Variant' };
    const first = generateBuildingVariant(plan, kit, 0, identity);
    const second = generateBuildingVariant(plan, kit, 1, identity);
    expect(generateBuildingVariant(plan, kit, 0, identity)).toEqual(first);
    expect(first.floors[0].openings).not.toEqual(second.floors[0].openings);
    expect(first).toMatchObject(identity);
    expect(first.interiorMapId).toBeUndefined();
    expect(first.floors[0].rooms).toEqual(plan.floors[0].rooms);
    expect(first.floors[0].openings[0]).toEqual(plan.floors[0].openings[0]);
    expect(plan.floors[0].openings).toEqual(house.floors[0].openings);
    const pointer = { x: 12, y: 8 };
    expect(placementOrigin(first, pointer)).toEqual(placementOrigin(plan, pointer));
    expect(validateBuildingPlan(first, kit)).toEqual([]);
  });

  it('reports a terrace with every front bay occupied', () => {
    const plan = structuredClone(house) as Building;
    for (const x of [2, 4])
      plan.floors[0].openings.push({ id: `window-${x}`, kind: 'window', size: 'small', x, y: 4 });
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(() => generateBuildingVariant(plan, kit, 0, { id: 'base:copy', name: 'Copy' }))
      .toThrow('This archetype has no room for another front window.');
  });

  it('projects the same door from the full plan into the compact map footprint', () => {
    const plan = structuredClone(house) as Building;
    const placed = { id: 'terrace-house', buildingId: plan.id, x: 45, y: 9 };
    // The wall panel above the entrance, centred on the door art.
    const lintel = () => {
      const pieces = assembleArchitectureShell(plan, kit);
      const door = pieces.find(({ id }) => id === 'door_arch')!;
      return pieces.find(
        ({ id, position, exteriorOnly, roof }) =>
          id === 'exterior_wall' && !exteriorOnly && !roof &&
          position[0] === door.position[0] && position[1] > 1,
      );
    };
    expect(lintel()?.position[0]).toBe(3.5);
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 47, y: 10 });
    plan.floors[0].openings[0].x = 2;
    expect(lintel()?.position[0]).toBe(2.5);
    expect(placementOrigin(plan, { x: 46, y: 10 })).toEqual({ x: 45, y: 9 });
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 46, y: 10 });
    expect(footprintCollisionCells(plan, placed)).toContainEqual({ x: 47, y: 10 });
    plan.floors[0].openings[0].x = 0;
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Opening entrance needs a wall cell away from corners.',
    );
  });

  it('fits the Terrace House side gable to the compact depth and closes both ends', () => {
    const pieces = assembleArchitectureShell(
      { ...house, roof: { kind: 'side-gable' } } as Building,
      kit,
    );
    const roof = pieces.find(({ id }) => id === 'gable_roof')!;
    const ridgeCap = pieces.find(({ id }) => id === 'roof_ridge')!;
    const caps = pieces.filter(({ gable }) => gable);
    const ridge = roof.position[1] + 1.3 * roof.scale![1];
    expect(roof.turn).toBe(1);
    expect(ridgeCap.turn).toBe(roof.turn);
    expect(ridgeCap.roof).toBe(true);
    expect(roof.position[1] + 1.6 * roof.scale![1]).toBeLessThan(4);
    expect(caps.map(({ position }) => position)).toEqual([
      [0.001, 3, -2.5],
      [5.999, 3, -2.5],
    ]);
    for (const cap of caps) {
      expect(cap.turn).toBe(roof.turn);
      expect(cap.gable![0]).toBe(5);
      expect(cap.position[1] + cap.gable![1]).toBeCloseTo(ridge);
    }
  });

  it('uses the authored slate, window and doorway in the Terrace House façade', () => {
    const plan = structuredClone(house) as Building;
    const pieces = assembleArchitectureShell(plan, kit);
    const doorway = pieces.find(({ id }) => id === 'door_arch');
    expect(doorway).toMatchObject({
      sprite: true,
      exteriorOnly: true,
    });
    // The art's transparent bottom texel row drops below the threshold.
    expect(doorway!.position.slice(0, 2)).toEqual([3.5, -1 / 16]);
    // Stone fills the corners above the arch at the wall face, so the opening itself is arched.
    expect(pieces.find(({ id, shoulders }) => id === 'door_arch' && shoulders))
      .toMatchObject({ shoulders: 'stone_dressed', exteriorOnly: true });
    // The door sits back in the wall, one compact texture pixel in front of its inner face.
    expect(doorway!.position[2]).toBeCloseTo(-(0.4 - 5 / 32) + 0.002);
    expect(pieces.find(({ id }) => id === 'gable_roof')).toMatchObject({ material: 'roof_slate_coarse' });
    expect(pieces.find(({ id }) => id === 'roof_ridge')).toMatchObject({ material: 'roof_slate_coarse' });
    const rakeBoards = pieces.filter(({ id }) => id === 'timber_beam');
    expect(rakeBoards).toHaveLength(4);
    expect(rakeBoards[0]).toMatchObject({ roof: true });
    expect(rakeBoards[0].roll).toBeGreaterThan(0);
    expect(rakeBoards[1].roll).toBe(-rakeBoards[0].roll!);
    expect(pieces.find(({ id }) => id === 'window_arch_glazed')).toMatchObject({
      sprite: true,
      exteriorOnly: true,
    });
    const step = pieces.find(({ material, position }) => material === 'ashlar_foundation' && position[1] < 0);
    expect(step?.position[0]).toBe(3.5);
    expect(step?.position[2]).toBeGreaterThan(0);
    const contact = pieces.filter(({ contactShadow }) => contactShadow);
    expect(contact.filter(({ roll }) => !roll).map(({ position }) => position[0])).toEqual([3.5, 3.5, 3.5, 1.5, 1.5, 3]);
    // The step riser is shaded under its nosing, and a flat shadow darkens the threshold.
    expect(contact.filter(({ flat }) => flat)).toHaveLength(1);
    expect(pieces.find(({ id }) => id === 'floor_slab')).toMatchObject({ edgeMaterial: 'ashlar_foundation' });
    // Door reveals, door surround, window reveals and corner posts cast shadows sideways.
    expect(contact.filter(({ roll }) => roll).map(({ roll }) => Math.sign(roll!)))
      .toEqual([1, -1, -1, 1, 1, -1, 1, -1]);
    expect(contact.every(({ exteriorOnly }) => exteriorOnly)).toBe(true);
    plan.floors[0].openings[0].x = 2;
    expect(
      assembleArchitectureShell(plan, kit).find(({ id }) => id === 'door_arch')?.position[0],
    ).toBe(2.5);
  });

  it('rejects material repeats that do not match the art pixel grid', () => {
    const invalidKit = structuredClone(manifest);
    const material = invalidKit.materials[0];
    material.repeatTiles[0] = 4;
    expect(() => parseArchitectureKit(kitDocument.source, invalidKit)).toThrow(
      `Material ${material.id} must have 16 texture pixels per tile.`,
    );
  });

  it('builds two rooms with distinct floors, a partition door and open windows', () => {
    const plan = farmhouse();
    plan.chimney = undefined;
    plan.roof = { kind: 'front-gable' };
    plan.floors[0].rooms[0].floor = 'terracotta_floor';
    plan.floors[0].rooms[1].floor = 'wood_floor';
    expect(architecturePlanProblems(plan, kit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, kit);
    const floorMaterials = pieces
      .filter(({ id }) => id === 'floor_slab')
      .map(({ material }) => material);
    expect(new Set(floorMaterials)).toEqual(new Set(['terracotta_floor', 'wood_floor']));
    expect(
      pieces.some(
        ({ id, turn, position }) =>
          id === 'interior_wall' &&
          turn === 1 &&
          position[0] === 4.5 &&
          position[1] === 2.2 &&
          position[2] === -2.5,
      ),
    ).toBe(true);
    expect(
      pieces.some(
        ({ id, position, exteriorOnly }) =>
          id === 'exterior_wall' && !exteriorOnly && position[0] === 2.5 && position[1] > 2,
      ),
    ).toBe(true);
    expect(pieces.filter(({ roof }) => roof)).toHaveLength(8);
    const narrowWindow = plan.floors[0].openings[2];
    if (narrowWindow.kind !== 'window') throw new Error('Expected the window beside the entrance.');
    narrowWindow.size = 'large';
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Openings window-2 and entrance overlap on the south wall.',
    );
  });

  it('rejects a room finish absent from the selected 3D kit', () => {
    const plan = structuredClone(house) as Building;
    plan.floors[0].rooms[0].floor = 'missing_floor';
    expect(validateBuildingPlan(plan, kit)).toEqual([
      'Room room uses the floor missing_floor, which the kit does not have.',
    ]);
  });

  it('raises the roof and leaves a shaft above the villa-style stair with a solid landing', () => {
    const plan = twoStoreyFarmhouse();
    plan.chimney = undefined;
    plan.roof.kind = 'front-gable';
    for (const floor of plan.floors)
      for (const room of floor.rooms) room.floor = 'limestone_paving';
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, kit);
    const slab = kit.geometry.find(({ id }) => id === 'floor_slab')!;
    const stairs = kit.geometry.find(({ id }) => id === 'stairs')!;
    const stair = pieces.find(({ id }) => id === 'stairs')!;
    const upperSlabs = pieces.filter(({ id, floor }) => id === 'floor_slab' && floor === 1);
    const covers = (x: number, z: number) =>
      upperSlabs.some(
        ({ position, scale }) =>
          Math.abs(x - position[0]) < (slab.sizeTiles[0] * scale![0]) / 2 &&
          Math.abs(z - position[2]) < (slab.sizeTiles[2] * scale![2]) / 2,
      );
    expect(stair.position).toEqual([2.5, 0, -2]);
    // Between storeys the slab edge continues the wall rather than the stone base.
    expect(upperSlabs.every(({ edgeMaterial }) => edgeMaterial === 'plaster_cream')).toBe(true);
    expect(stairs.sizeTiles[1] * stair.scale![1]).toBeCloseTo(3.2);
    expect(pieces.find(({ gable }) => gable)?.position[1]).toBeCloseTo(6.2);
    expect(covers(2.5, -1.5)).toBe(false);
    expect(covers(2.5, -2.5)).toBe(false);
    expect(covers(2.5, -3.5)).toBe(true);
    plan.floors[1].innerWalls.push({ x: 2, y: 4, direction: 'east', length: 1 });
    expect(() => assembleArchitectureShell(plan, kit)).toThrow(
      'keep the stair opening and its north landing clear',
    );
  });
});
