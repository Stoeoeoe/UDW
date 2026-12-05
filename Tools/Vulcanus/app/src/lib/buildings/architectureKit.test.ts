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
import { validateBuildingPlan } from './validate';
import { farmhouse } from './farmhouse.fixture';

const kit = parseArchitectureKit(kitDocument.source, manifest);

describe('the Mediterranean terrace house', () => {
  it('moves the same door in mesh space and on the map, without rescaling the bay', () => {
    const plan = structuredClone(house) as Building;
    const placed = { id: 'terrace-house', buildingId: plan.id, x: 45, y: 9 };
    const lintel = () =>
      assembleArchitectureShell(plan, kit).find(
        ({ id, position }) => id === 'exterior_wall' && position[1] === 2.2,
      );
    expect(lintel()?.position[0]).toBe(3.5);
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 48, y: 13 });
    plan.floors[0].openings[0].x = 2;
    expect(lintel()?.position[0]).toBe(2.5);
    expect(placementOrigin(plan, { x: 47, y: 13 })).toEqual({ x: 45, y: 9 });
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 47, y: 13 });
    expect(footprintCollisionCells(plan, placed)).toContainEqual({ x: 48, y: 13 });
    plan.floors[0].openings[0].x = 0;
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Opening entrance needs a wall cell away from corners.',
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
        ({ id, position }) => id === 'exterior_wall' && position[0] === 2.5 && position[1] === 2.15,
      ),
    ).toBe(true);
    expect(pieces.filter(({ roof }) => roof)).toHaveLength(3);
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
});
