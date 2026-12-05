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

const kit = parseArchitectureKit(kitDocument.source, manifest);

describe('the Mediterranean terrace house', () => {
  it('moves the same door in mesh space and on the map, without rescaling the bay', () => {
    const plan = structuredClone(house) as Building;
    const placed = { id: 'terrace-house', buildingId: plan.id, x: 45, y: 9 };
    const bay = () => assembleArchitectureShell(plan, kit).find(({ id }) => id === 'doorway');
    expect(bay()).toEqual({ id: 'doorway', position: [3.5, 0, -0.20000000298023224] });
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 48, y: 13 });
    plan.floors[0].openings[0].x = 2;
    expect(bay()?.position[0]).toBe(2.5);
    expect(placementOrigin(plan, { x: 47, y: 13 })).toEqual({ x: 45, y: 9 });
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 47, y: 13 });
    expect(footprintCollisionCells(plan, placed)).toContainEqual({ x: 48, y: 13 });
    plan.floors[0].openings[0].x = 1;
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Move the entrance so its full doorway bay fits between the side walls.',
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
