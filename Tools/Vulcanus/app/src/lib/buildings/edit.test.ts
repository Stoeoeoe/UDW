import { describe, expect, it } from 'vitest';
import {
  addOpening,
  addWall,
  eraseWall,
  openingRefusal,
  reconcile,
  planAtOrigin,
  resize,
  turnBuilding,
  wallLine,
} from './edit';
import { farmhouse as farmhouseBuilding, twoStoreyFarmhouse } from './farmhouse.fixture';
import { floorPlan, planSize } from './plan';

const farmhouse = () => floorPlan(farmhouseBuilding(), 0);
import { validateBuildingPlan } from './validate';
import { exteriorProblems } from './exterior';
import type { Building } from '../../types/building';
import { stampFeature } from './features';

describe('editing a building', () => {
  it('draws a wall along the axis the drag moved most, inside the outer walls only', () => {
    const building = farmhouse();
    expect(wallLine(building, { x: 0, y: 3 }, { x: 3, y: 4 })).toEqual([
      { x: 1, y: 3 },
      { x: 2, y: 3 },
      { x: 3, y: 3 },
    ]);
    expect(wallLine(building, { x: 6, y: 5 }, { x: 7, y: 0 })).toHaveLength(5);
  });

  it('gives a new floor area its own room and keeps the first room where areas merge', () => {
    const split = addWall(
      farmhouse(),
      wallLine(farmhouse(), { x: 5, y: 3 }, { x: 7, y: 3 }),
      'floor_boards',
    );
    expect(split.innerWalls.at(-1)).toEqual({ x: 5, y: 3, direction: 'east', length: 3 });
    expect(split.rooms.map((room) => [room.id, room.at])).toEqual([
      ['kitchen', { x: 2, y: 3 }],
      ['bedroom', { x: 6, y: 2 }],
      ['room-1', { x: 5, y: 4 }],
    ]);

    const merged = eraseWall(
      farmhouse(),
      [
        { x: 4, y: 2 },
        { x: 4, y: 3 },
      ],
      'floor_boards',
    );
    expect(merged.innerWalls).toEqual([
      { x: 4, y: 1, direction: 'south', length: 1 },
      { x: 4, y: 4, direction: 'south', length: 3 },
    ]);
    expect(merged.rooms.map((room) => room.id)).toEqual(['kitchen']);
  });

  it('removes openings whose wall is erased', () => {
    const building = eraseWall(farmhouse(), [{ x: 4, y: 5 }], 'floor_boards');
    expect(building.openings.map((opening) => opening.id)).toEqual([
      'entrance',
      'window-1',
      'window-2',
    ]);
  });

  it('refuses openings where the rules do not allow them, saying why', () => {
    const building = farmhouse();
    expect(openingRefusal(building, 'door', 2, 3, true)).toBe('Doors go in a wall.');
    expect(openingRefusal(building, 'window', 8, 7, true)).toBe('Not on a corner.');
    expect(openingRefusal(building, 'window', 6, 7, true)).toBe(
      'There is already an opening here.',
    );
    expect(openingRefusal(building, 'window', 0, 3, true)).toBeNull();
    expect(openingRefusal(building, 'door', 2, 0, true)).toBe(
      'Only the south wall has a door to the outside.',
    );
    expect(openingRefusal(building, 'door', 4, 2, true)).toBeNull();
    expect(openingRefusal(building, 'window', 3, 7, true)).toBeNull();
    expect(openingRefusal(building, 'window', 3, 0, true)).toBeNull();
    expect(openingRefusal(building, 'door', 3, 7, false)).toBe(
      'Only the ground floor has a door to the outside.',
    );
  });

  it('names the first south door the entrance and numbers the rest', () => {
    const withoutEntrance = { ...farmhouse(), openings: [] };
    const first = addOpening(withoutEntrance, 'door', 3, 7);
    expect(first.openings[0].id).toBe('entrance');
    expect(addOpening(first, 'window', 2, 7).openings[1]).toEqual({
      id: 'window-1',
      kind: 'window',
      size: 'medium',
      x: 2,
      y: 7,
    });
  });

  it('resizes every floor, moving south-wall openings along and listing what no longer fits', () => {
    const { building, removed } = resize(farmhouseBuilding(), 6, 9, 'floor_boards');
    const ground = building.floors[0];
    expect(ground.openings.map((o) => [o.id, o.x, o.y])).toEqual([
      ['window-1', 2, 8],
      ['inner-door', 4, 5],
    ]);
    expect(removed).toEqual(['door entrance', 'window window-2', 'room bedroom']);
    expect(ground.innerWalls).toEqual([{ x: 4, y: 1, direction: 'south', length: 6 }]);
    // The inner wall now stands against the east wall: only the kitchen's area is left.
    expect(ground.rooms.map((room) => room.id)).toEqual(['kitchen']);

    expect(resize(twoStoreyFarmhouse(), 4, 8, 'floor_boards').removed).toEqual([
      'part of the inner wall at (4, 1) on the ground floor',
      'door entrance on the ground floor',
      'window window-2 on the ground floor',
      'door inner-door on the ground floor',
      'room bedroom on the ground floor',
      'window window-1 on floor 2',
    ]);
  });

  it('moves the plan to start at the origin with everything on it when a footprint reaches past it', () => {
    const building = twoStoreyFarmhouse();
    expect(planAtOrigin(building)).toBe(building);
    const { width, depth } = planSize(building);
    const ground = building.floors[0];
    // A wing painted two tiles west of the plan, on the ground floor only.
    const painted = planAtOrigin({ ...building, floors: [
      { ...ground, footprint: [{ x: 0, y: 0, width, depth }, { x: -2, y: 2, width: 3, depth: 3 }] },
      building.floors[1],
    ] });
    expect(planSize(painted)).toEqual({ width: width + 2, depth });
    const [shiftedGround, upper] = painted.floors;
    expect(shiftedGround.footprint).toEqual([{ x: 2, y: 0, width, depth }, { x: 0, y: 2, width: 3, depth: 3 }]);
    expect(shiftedGround.openings).toEqual(ground.openings.map((opening) => ({ ...opening, x: opening.x + 2 })));
    expect(shiftedGround.rooms.map(({ at }) => at)).toEqual(ground.rooms.map(({ at }) => ({ ...at, x: at.x + 2 })));
    expect(shiftedGround.innerWalls).toEqual(ground.innerWalls.map((wall) => ({ ...wall, x: wall.x + 2 })));
    expect(shiftedGround.stairsUp).toEqual({ ...ground.stairsUp!, x: ground.stairsUp!.x + 2 });
    expect(upper.footprint).toEqual([{ x: 2, y: 0, width, depth }]);
  });

  it('sizes the plan to the footprints of all its floors', () => {
    const building = twoStoreyFarmhouse();
    const narrower = { ...building, floors: building.floors.map((floor) =>
      ({ ...floor, footprint: [{ x: 0, y: 0, width: 8, depth: 8 }] })) };
    expect(planSize(narrower)).toEqual({ width: 8, depth: 8 });
    // A floor whose footprint fills the plan is a plain rectangular plan.
    expect(floorPlan(building, 0).footprint).toBeUndefined();
    const winged = { ...building, floors: [building.floors[0], { ...building.floors[1], footprint: [{ x: 0, y: 0, width: 11, depth: 8 }] }] };
    expect(floorPlan(winged, 0)).toMatchObject({ width: 11, footprint: [{ x: 0, y: 0, width: 9, depth: 8 }] });
  });

  it('leaves a valid building as it is', () => {
    expect(reconcile(farmhouse(), 'floor_boards')).toEqual(farmhouse());
    expect(validateBuildingPlan(farmhouseBuilding())).toEqual([]);
  });
});

describe('turning a building', () => {
  const turn = (building: Building) => {
    const turned = turnBuilding(building);
    if (typeof turned === 'string') throw new Error(turned);
    return turned;
  };

  it('turns the plan and massing a quarter clockwise', () => {
    const turned = turn(farmhouseBuilding());
    expect(planSize(turned)).toEqual({ width: 8, depth: 9 });
    const [ground] = turned.floors;
    expect(ground.innerWalls).toEqual([{ x: 1, y: 4, direction: 'east', length: 6 }]);
    expect(ground.rooms.find(({ id }) => id === 'kitchen')!.at).toEqual({ x: 4, y: 2 });
    expect(ground.openings.find(({ id }) => id === 'inner-door')).toMatchObject({ x: 2, y: 4 });
    expect(turned.massing!.blocks[0]).toMatchObject({ x: 4, y: 0, width: 4, depth: 6, roof: { kind: 'gable', ridge: 'y' } });
    expect(turned.massing!.windows![0]).toMatchObject({ x: 4, y: 1, side: 'west' });
  });

  it('moves the entrance back to the middle of the south wall, inside and out, and stays valid', () => {
    const turned = turn(farmhouseBuilding());
    expect(turned.floors[0].openings.find(({ id }) => id === 'entrance')).toMatchObject({ x: 3, y: 8 });
    expect(turned.massing!.entrance).toMatchObject({ y: 5, side: 'south' });
    expect([5, 6]).toContain(turned.massing!.entrance.x);
    expect(validateBuildingPlan(turned)).toEqual([]);
    expect(exteriorProblems(turned)).toEqual([]);
  });

  it('comes back to the same shape after four turns', () => {
    const building = farmhouseBuilding();
    const back = turn(turn(turn(turn(building))));
    expect(planSize(back)).toEqual(planSize(building));
    expect(back.massing!.blocks).toEqual(building.massing!.blocks);
    expect(back.floors[0].innerWalls).toEqual(building.floors[0].innerWalls);
  });

  it('turns lean-tos with the building and drops archetype width ranges', () => {
    const building = farmhouseBuilding();
    building.massing!.blocks = [{ ...building.massing!.blocks[0], roof: { kind: 'shed', side: 'east', rise: 1 }, widthRange: [5, 7] }];
    const [block] = turn(building).massing!.blocks;
    expect(block.roof).toEqual({ kind: 'shed', side: 'south', rise: 1 });
    expect(block.widthRange).toBeUndefined();
  });

  it('refuses buildings with stairs and plans too narrow to stand deep enough', () => {
    expect(turnBuilding(twoStoreyFarmhouse())).toMatch(/Stairs/);
    const narrow = farmhouseBuilding();
    narrow.floors[0].footprint = [{ x: 0, y: 0, width: 4, depth: 8 }];
    expect(turnBuilding(narrow)).toMatch(/at least 5 tiles wide/);
  });
});

it('turns a building with features into plain blocks and windows', () => {
  const module = { id: 'belfry', name: 'Belfry', width: 2, depth: 2, storeys: 2, height: 6,
    roof: { kind: 'gable' as const, ridge: 'y' as const, rise: 1 },
    windows: [{ id: 'front', x: 1, y: 1, side: 'south' as const, size: 'small' as const, bottom: 4 }] };
  const house = farmhouseBuilding();
  const withModule = { ...house, massing: stampFeature(house.massing!, module, { id: 'belfry', module: 'belfry', x: 1, y: 6 }) };
  const turned = turnBuilding(withModule);
  expect(typeof turned).toBe('object');
  const { massing } = turned as Building;
  expect(massing!.features).toBeUndefined();
  expect(massing!.blocks.some(({ feature }) => feature)).toBe(false);
  expect(massing!.windows!.some(({ feature }) => feature)).toBe(false);
});
