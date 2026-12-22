import { describe, expect, it } from 'vitest';
import type { Building, RoomKind } from '../../types/building';
import type { ObjectFurnishing } from '../../types/object';
import { asDrawn, furnishBuilding, furnishFloor, objectFootprint, type FurnishingObject } from './furnish';

/**
 * A 7 × 6 house: one room of 5 × 4 floor cells, x 1–5 and y 1–4, with a door in the middle of the south wall. A wider
 * house has more floor to the east.
 */
const house = (changes: Partial<Building['floors'][number]> = {}, kind = 'bedroom', width = 7): Building => ({
  formatVersion: 1, id: 'test:house', name: 'House', kit: 'test:kit', roof: {},
  floors: [{
    footprint: [{ x: 0, y: 0, width, depth: 6 }],
    innerWalls: [],
    rooms: [{ id: 'room-1', at: { x: 1, y: 1 }, name: 'Room', floor: 'boards', kind }],
    openings: [{ id: 'entrance', kind: 'door', x: 3, y: 5 }],
    ...changes,
  }],
}) as Building;

const object = (id: string, tags: string[], width = 1, depth = 1, furnishing?: ObjectFurnishing): FurnishingObject =>
  ({ id, tags, size: { width, depth }, footprint: { x: 0, y: 0, width, depth }, furnishing });

const kinds = (...rules: RoomKind['rules']): RoomKind[] => [{ id: 'bedroom', name: 'Bedroom', rules }];
const rule = (tag: string, count: [number, number] = [1, 1], perTiles?: number, perWall?: number) =>
  ({ id: tag, tag, count, perTiles, perWall });

const cells = (placed: { x: number; y: number }[], width = 1, depth = 1) =>
  placed.flatMap(({ x, y }) => Array.from({ length: width * depth }, (_, n) => `${x + (n % width)},${y + Math.floor(n / width)}`));

describe('stances', () => {
  it('stands a back-corner object in a north corner, against the north wall and a side wall', () => {
    // The room's floor runs from x 1 to 7 in a house 9 wide; a bed 2 wide fits the corners at x 1 and x 6.
    const bed = object('test:bed', ['bed'], 2, 2, { stance: 'back-corner' });
    const xs = new Set<number>();
    for (let seed = 0; seed < 8; seed++) {
      const { placed: [spot] } = furnishFloor({ ...house({}, 'bedroom', 9), id: `test:house-${seed}` }, 0,
        kinds(rule('bed')), [bed]);
      expect(spot.y).toBe(1);
      xs.add(spot.x);
    }
    expect([...xs].every((x) => [1, 6].includes(x))).toBe(true);
  });
});

describe('object footprints', () => {
  const tiles = [{ x: 0, y: 0, tileIndex: 1 }, { x: 1, y: 0, tileIndex: 2 }, { x: 0, y: 1, tileIndex: 3 },
    { x: 1, y: 1, tileIndex: 4 }, { x: 0, y: 2, tileIndex: 5 }, { x: 1, y: 2, tileIndex: 6 }];

  it('takes the floor under the tiles the object blocks', () => {
    expect(objectFootprint({ tiles }, (index) => index >= 3)).toEqual({ x: 0, y: 1, width: 2, depth: 2 });
  });

  it('takes the bottom row when the object blocks nothing', () => {
    expect(objectFootprint({ tiles }, () => false)).toEqual({ x: 0, y: 2, width: 2, depth: 1 });
  });
});

describe('furnishing a floor', () => {
  it('shares a rule’s limits across rooms and floors, with matching preview and bake results', () => {
    const building = house({
      footprint: [{ x: 0, y: 0, width: 13, depth: 6 }],
      innerWalls: [{ x: 6, y: 1, direction: 'south', length: 4 }],
      stairsUp: { x: 4, y: 3 },
      rooms: [
        { id: 'west', at: { x: 2, y: 2 }, name: 'West bedroom', floor: 'boards', kind: 'bedroom' },
        { id: 'east', at: { x: 9, y: 2 }, name: 'East bedroom', floor: 'boards', kind: 'bedroom' },
      ],
    });
    const [ground] = building.floors;
    building.floors.push({ ...ground, stairsUp: undefined, openings: [] });
    const objects = [object('test:jar', ['jar'])];
    const rules = kinds({ ...rule('jar', [1, 1]), maxPerFloor: 1, maxPerBuilding: 2 });
    const floors = furnishBuilding(building, rules, objects);
    expect(floors.map(({ placed, unplaced }) => [placed.length, unplaced.length])).toEqual([[1, 0], [1, 0]]);
    expect(furnishFloor(building, 1, rules, objects)).toEqual(floors[1]);

    rules[0].rules[0].maxPerBuilding = 1;
    const capped = furnishBuilding(building, rules, objects);
    expect(capped.map(({ placed, unplaced }) => [placed.length, unplaced.length])).toEqual([[1, 0], [0, 0]]);
    expect(furnishFloor(building, 1, rules, objects)).toEqual(capped[1]);

    rules[0].rules[0].maxPerFloor = 0;
    expect(furnishBuilding(building, rules, objects)).toEqual([
      { placed: [], unplaced: [] }, { placed: [], unplaced: [] },
    ]);
  });

  it('keeps the building allowance available after a lower floor cannot fit the object', () => {
    const building = house({
      innerWalls: [{ x: 6, y: 1, direction: 'south', length: 4 }],
      stairsUp: { x: 4, y: 3 },
    }, 'bedroom', 12);
    building.floors.push(house({}, 'bedroom', 12).floors[0]);
    const rules = kinds({ ...rule('bench'), maxPerBuilding: 1 });
    const result = furnishBuilding(building, rules, [object('test:bench', ['bench'], 6, 1, { stance: 'back-wall' })]);
    expect(result[0].unplaced).toMatchObject([{ missing: 1, reason: 'no-room' }]);
    expect(result[1].placed).toHaveLength(1);
  });

  it('stands back-wall objects against the north wall and corner objects where two walls meet', () => {
    const { placed } = furnishFloor(house(), 0, kinds(rule('bed'), rule('jar', [2, 2])), [
      object('test:bed', ['bed'], 2, 1, { stance: 'back-wall' }), object('test:jar', ['jar'], 1, 1, { stance: 'corner' }),
    ]);
    const bed = placed.find(({ objectId }) => objectId === 'test:bed')!;
    expect(bed.y).toBe(1);
    const jars = placed.filter(({ objectId }) => objectId === 'test:jar');
    expect(jars).toHaveLength(2);
    for (const { x, y } of jars) expect([[1, 1], [5, 1], [1, 4], [5, 4]]).toContainEqual([x, y]);
  });

  it('stands wall objects against the north, west or east wall and free objects clear of every wall', () => {
    const { placed } = furnishFloor(house(), 0, kinds(rule('chest', [3, 3]), rule('table')), [
      object('test:chest', ['chest'], 1, 1, { stance: 'wall' }), object('test:table', ['table'], 1, 1, { stance: 'free' }),
    ]);
    for (const { x, y } of placed.filter(({ objectId }) => objectId === 'test:chest'))
      expect(x === 1 || x === 5 || y === 1).toBe(true);
    const table = placed.find(({ objectId }) => objectId === 'test:table')!;
    expect(table.x).toBeGreaterThanOrEqual(2);
    expect(table.x).toBeLessThanOrEqual(4);
    expect([2, 3]).toContain(table.y);
  });

  it("keeps an object's clearance walkable", () => {
    const oven = object('test:oven', ['oven'], 1, 1, { stance: 'back-wall', clearance: [{ x: 0, y: 1, width: 1, depth: 1 }] });
    const { placed } = furnishFloor(house(), 0, kinds(rule('oven'), rule('crate', [20, 20])), [oven, object('test:crate', ['crate'])]);
    const { x, y } = placed.find(({ objectId }) => objectId === 'test:oven')!;
    expect(cells(placed.filter(({ objectId }) => objectId === 'test:crate'))).not.toContain(`${x},${y + 1}`);
  });

  it('leans an object without a stance into a corner away from the door', () => {
    const { placed } = furnishFloor(house(), 0, kinds(rule('crate')), [object('test:crate', ['crate'])]);
    expect([[1, 1], [5, 1]]).toContainEqual([placed[0].x, placed[0].y]);
  });

  it('keeps the cell inside the door, the stairs, their landing and their foot clear', () => {
    const { placed } = furnishFloor(house({ stairsUp: { x: 5, y: 3 } }), 0, kinds(rule('crate', [20, 20])),
      [object('test:crate', ['crate'])]);
    const taken = cells(placed);
    for (const cell of ['3,4', '5,3', '5,2', '5,1', '5,4']) expect(taken).not.toContain(cell);
  });

  it('never cuts the free floor in two, and reports what found no room', () => {
    const { placed, unplaced } = furnishFloor(house(), 0, kinds(rule('crate', [20, 20])), [object('test:crate', ['crate'])]);
    const taken = new Set(cells(placed));
    const free = [];
    for (let y = 1; y <= 4; y++) for (let x = 1; x <= 5; x++) if (!taken.has(`${x},${y}`)) free.push([x, y]);
    // Every free cell reaches the door's inside cell.
    const seen = new Set(['3,4']);
    const open = [[3, 4]];
    while (open.length) {
      const [x, y] = open.pop()!;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]])
        if (free.some(([fx, fy]) => fx === nx && fy === ny) && !seen.has(`${nx},${ny}`)) {
          seen.add(`${nx},${ny}`);
          open.push([nx, ny]);
        }
    }
    expect(seen.size).toBe(free.length);
    expect(unplaced).toEqual([{ room: 'room-1', rule: 'crate', missing: 20 - placed.length, reason: 'no-room' }]);
  });

  it('reports a rule whose tag no object has, and leaves rooms without a kind alone', () => {
    expect(furnishFloor(house(), 0, kinds(rule('lute')), [object('test:jar', ['jar'])]).unplaced)
      .toEqual([{ room: 'room-1', rule: 'lute', missing: 1, reason: 'no-object' }]);
    expect(furnishFloor(house({}, ''), 0, kinds(rule('jar')), [object('test:jar', ['jar'])]).placed).toEqual([]);
  });

  it('furnishes the same building the same way every time, and places the object by its footprint', () => {
    const shelf: FurnishingObject = {
      id: 'test:shelf', tags: ['shelf'], size: { width: 1, depth: 2 }, footprint: { x: 0, y: 1, width: 1, depth: 1 }, furnishing: { stance: 'back-wall' },
    };
    const furnish = () => furnishFloor(house(), 0, kinds(rule('shelf', [1, 3])), [shelf]).placed;
    const first = furnish();
    expect(furnish()).toEqual(first);
    // The art reaches a row above the tile the shelf stands on.
    for (const { y } of first) expect(y).toBe(0);
  });

  it('fills slots: objects beside stand on the floor near their point, objects on stand exactly on theirs', () => {
    // A 2 × 1 table with a stool at its west end and a bowl on its top.
    const table = object('test:table', ['table'], 2, 1, { stance: 'free', slots: [
      { id: 'west', tag: 'stool', kind: 'beside', x: -0.4, y: 1 },
      { id: 'top', tag: 'bowl', kind: 'on', x: 1.25, y: 0.5 },
    ] });
    const { placed } = furnishFloor(house({}, 'bedroom', 9), 0, kinds(rule('table')),
      [table, object('test:stool', ['stool']), object('test:bowl', ['bowl'])]);
    const at = placed.find(({ objectId }) => objectId === 'test:table')!;
    expect(placed.find(({ objectId }) => objectId === 'test:stool')).toEqual(
      { objectId: 'test:stool', room: 'room-1', rule: 'table-west', x: expect.closeTo(at.x - 0.9), y: at.y });
    expect(placed.find(({ objectId }) => objectId === 'test:bowl')).toEqual(
      { objectId: 'test:bowl', room: 'room-1', rule: 'table-top', x: expect.closeTo(at.x + 0.75), y: at.y - 0.5, on: true });
  });

  it('spreads the objects that bring a group over the room', () => {
    const table = object('test:table', ['table'], 1, 1, { slots: [{ id: 'top', tag: 'bowl', kind: 'on', x: 0.5, y: 0.5 }] });
    const { placed } = furnishFloor(house({}, 'bedroom', 13), 0, kinds(rule('table', [2, 2])),
      [table, object('test:bowl', ['bowl'])]);
    const [first, second] = placed.filter(({ objectId }) => objectId === 'test:table');
    expect(Math.abs(first.x - second.x) + Math.abs(first.y - second.y)).toBeGreaterThanOrEqual(6);
  });

  it('keeps the objects of a spread rule away from what already stands, instead of next to it', () => {
    const objects = [object('test:crate', ['crate']), object('test:plant', ['plant'], 1, 1, { stance: 'wall' })];
    const plantFrom = (spread: boolean) => {
      const { placed } = furnishFloor(house(), 0, kinds(rule('crate'), { ...rule('plant'), spread }), objects);
      const [crate, plant] = ['test:crate', 'test:plant'].map((id) => placed.find(({ objectId }) => objectId === id)!);
      return Math.abs(crate.x - plant.x) + Math.abs(crate.y - plant.y);
    };
    expect(plantFrom(false)).toBe(1);
    expect(plantFrom(true)).toBeGreaterThanOrEqual(4);
  });

  it("prefers objects sharing the room's or the building's tags, and applies rules only in rooms with their tag", () => {
    const crates = [object('test:crate', ['crate'], 1, 1, { weight: 1000 }), object('test:fish-crate', ['crate', 'fish'])];
    const barrel = object('test:barrel', ['barrel']);
    const rules = kinds(rule('crate'), { ...rule('barrel'), onlyIn: 'fish' });
    const furnished = (building: Building) => furnishFloor(building, 0, rules, [...crates, barrel]).placed.map(({ objectId }) => objectId);
    const plain = house();
    expect(furnished(plain)).toEqual(['test:crate']);
    const fishRoom = house({ rooms: [{ ...plain.floors[0].rooms[0], tags: ['fish'] }] });
    expect(furnished(fishRoom)).toEqual(['test:fish-crate', 'test:barrel']);
    expect(furnished({ ...plain, tags: ['fish'] })).toEqual(['test:fish-crate', 'test:barrel']);
  });

  it("fills slots with objects sharing the room's tags first", () => {
    const table = object('test:table', ['table'], 1, 1, { stance: 'free',
      slots: [{ id: 'top', kind: 'on', tag: 'tabletop', x: 8, y: 8 }] });
    const food = [object('test:bowl', ['tabletop'], 1, 1, { weight: 1000 }), object('test:fish', ['tabletop', 'fish'])];
    const onTable = (building: Building) =>
      furnishFloor(building, 0, kinds(rule('table')), [table, ...food]).placed.find(({ on }) => on)?.objectId;
    expect(onTable(house())).toBe('test:bowl');
    expect(onTable({ ...house(), tags: ['fish'] })).toBe('test:fish');
  });

  it("keeps objects sharing an area's tag, and rules only for it, inside the area", () => {
    const crates = [object('test:crate', ['crate'], 1, 1, { weight: 1000 }), object('test:fish-crate', ['crate', 'fish'])];
    const barrel = object('test:barrel', ['barrel']);
    const building = house({ areas: [{ id: 'fish-corner', x: 4, y: 2, width: 2, depth: 2, tags: ['fish'] }] });
    const { placed } = furnishFloor(building, 0, kinds(rule('crate', [3, 3]), { ...rule('barrel', [2, 2]), onlyIn: 'fish' }),
      [...crates, barrel]);
    const inArea = ({ x, y }: { x: number; y: number }) => x >= 4 && x <= 5 && y >= 2 && y <= 3;
    const fish = placed.filter(({ objectId }) => objectId === 'test:fish-crate');
    expect(fish).toHaveLength(3);
    const barrels = placed.filter(({ objectId }) => objectId === 'test:barrel');
    expect(barrels).toHaveLength(1);
    for (const spot of [...fish, ...barrels]) expect(inArea(spot)).toBe(true);
  });

  it('places a rule again for every so many floor tiles', () => {
    const { placed } = furnishFloor(house(), 0, kinds(rule('jar', [1, 1], 5)), [object('test:jar', ['jar'])]);
    expect(placed).toHaveLength(4);
  });

  it('furnishes another way with another seed', () => {
    const furnish = (furnishingSeed: number) =>
      furnishFloor({ ...house(), furnishingSeed }, 0, kinds(rule('jar', [3, 3])), [object('test:jar', ['jar'])]).placed;
    expect([1, 2, 3, 4].map(furnish).some((placed) => JSON.stringify(placed) !== JSON.stringify(furnish(0)))).toBe(true);
  });

  it('stands in another object with the tag when the one chosen does not fit', () => {
    // The 5 × 4 room has no space for a 6 wide bed, but always for a bedroll.
    for (const furnishingSeed of [0, 1, 2, 3])
      expect(furnishFloor({ ...house(), furnishingSeed }, 0, kinds(rule('bed')),
        [object('test:big-bed', ['bed'], 6, 1), object('test:bedroll', ['bed'], 2, 1)]).placed)
        .toMatchObject([{ objectId: 'test:bedroll' }]);
  });

  it('chooses among the objects with a tag by their weight', () => {
    const beds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((furnishingSeed) =>
      furnishFloor({ ...house(), furnishingSeed }, 0, kinds(rule('bed')), [
        object('test:bed', ['bed'], 1, 1, { weight: 1000 }), object('test:bedroll', ['bed'], 1, 1, { weight: 0.001 }),
      ]).placed[0].objectId);
    expect(new Set(beds)).toEqual(new Set(['test:bed']));
  });

  it('hangs wall-hung objects on the north wall, clear of windows and of what stands in front', () => {
    // Windows over x 2 and 4; a 1 × 2 cupboard stands against the back wall before anything is hung.
    const windows = [2, 4].map((x) => ({ id: `window-${x}`, kind: 'window' as const, size: 'small' as const, x, y: 0 }));
    const plan = house({ openings: [...house().floors[0].openings, ...windows] });
    const cupboard: FurnishingObject = { ...object('test:cupboard', ['cupboard'], 1, 1, { stance: 'back-wall' }),
      size: { width: 1, depth: 2 }, footprint: { x: 0, y: 1, width: 1, depth: 1 } };
    const painting = object('test:painting', ['decor'], 1, 1, { stance: 'wall-hung', hang: 0.5 });
    for (const furnishingSeed of [0, 1, 2, 3]) {
      const { placed } = furnishFloor({ ...plan, furnishingSeed }, 0, kinds(rule('cupboard'), rule('decor', [3, 3])),
        [cupboard, painting]);
      const { x: cupboardX } = placed.find(({ objectId }) => objectId === 'test:cupboard')!;
      const paintings = placed.filter(({ objectId }) => objectId === 'test:painting');
      const free = [1, 3, 5].filter((column) => column !== cupboardX);
      expect(paintings.map(({ x }) => x).sort()).toEqual(free);
      for (const { y } of paintings) expect(y).toBe(-0.5);
    }
  });

  it('places a rule again for every so many tiles of north wall', () => {
    const shelf = object('test:shelf', ['decor'], 1, 1, { stance: 'wall-hung' });
    expect(furnishFloor(house(), 0, kinds(rule('decor', [1, 1], undefined, 2)), [shelf]).placed).toHaveLength(3);
  });

  it('lays a rug under an object by its slot, a door mat inside the door and free rugs on open floor, none overlapping', () => {
    const table = object('test:table', ['table'], 2, 1, {
      stance: 'free', slots: [{ id: 'rug', tag: 'round-rug', kind: 'under', x: 1, y: 2 }],
    });
    const { placed } = furnishFloor(house(), 0, kinds(rule('table'), rule('mat'), rule('rug', [10, 10])), [
      table, object('test:round-rug', ['round-rug'], 2, 2, { stance: 'rug' }),
      object('test:mat', ['mat'], 2, 1, { stance: 'doormat' }), object('test:rug', ['rug'], 2, 1, { stance: 'rug' }),
    ]);
    const at = (id: string) => placed.filter(({ objectId }) => objectId === id);
    const [standing] = at('test:table');
    expect(at('test:round-rug')).toEqual([expect.objectContaining({ x: standing.x, y: standing.y, under: true })]);
    const [mat] = at('test:mat');
    expect(cells([mat], 2)).toContain('3,4');
    const rugs = at('test:rug');
    expect(rugs.length).toBeGreaterThan(0);
    for (const rug of rugs) expect(cells([rug], 2)).not.toContain(`${standing.x},${standing.y}`);
    const covered = [...cells(at('test:round-rug'), 2, 2), ...cells([mat], 2), ...cells(rugs, 2)];
    expect(new Set(covered).size).toBe(covered.length);
    for (const cell of covered) {
      const [x, y] = cell.split(',').map(Number);
      expect(x >= 1 && x <= 5 && y >= 1 && y <= 4).toBe(true);
    }
  });
  it('keeps an object of a rule near a tag close to what has the tag', () => {
    // A 13 wide room: the bed stands in the north-west corner, so the chest keeps to the west, not the far east.
    const objects = [object('test:bed', ['bed'], 2, 2, { stance: 'corner' }), object('test:chest', ['chest'], 1, 1, { stance: 'wall' })];
    for (let seed = 0; seed < 6; seed++) {
      const { placed } = furnishFloor({ ...house({}, 'bedroom', 15), furnishingSeed: seed }, 0,
        kinds(rule('bed'), { ...rule('chest'), near: 'bed' }), objects);
      const bed = placed.find(({ objectId }) => objectId === 'test:bed')!;
      const chest = placed.find(({ objectId }) => objectId === 'test:chest')!;
      expect(Math.abs(chest.x - bed.x) + Math.abs(chest.y - bed.y)).toBeLessThanOrEqual(4);
    }
  });

  it('stands only free objects in the open, the rest against a wall or an object that is, one deep', () => {
    const { placed } = furnishFloor(house({}, 'bedroom', 9), 0, kinds(rule('chest', [8, 8])),
      [object('test:chest', ['chest'])]);
    const walled = (x: number, y: number) => x === 1 || x === 7 || y === 1;
    const against = new Set(placed.filter(({ x, y }) => walled(x, y)).map(({ x, y }) => `${x},${y}`));
    expect(placed).toHaveLength(8);
    for (const { x, y } of placed)
      expect(walled(x, y)
        || [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].some(([nx, ny]) => against.has(`${nx},${ny}`))).toBe(true);
  });

  it('stands wall objects against the west and east walls before the back wall', () => {
    // A 13 wide room, 4 deep: the barrels take the side walls, not the long north wall.
    for (let seed = 0; seed < 4; seed++) {
      const { placed } = furnishFloor({ ...house({}, 'bedroom', 15), furnishingSeed: seed }, 0,
        kinds(rule('barrel', [3, 3])), [object('test:barrel', ['barrel'], 1, 1, { stance: 'wall' })]);
      for (const { x } of placed) expect([1, 13]).toContain(x);
    }
  });

  it('is half as likely to choose an object again each time it stands in the room', () => {
    // Weighted 3 to 1 the first jar would win nearly always; halved per use the second turns up too.
    const jars = [object('test:big-jar', ['jar'], 1, 1, { weight: 3 }), object('test:small-jar', ['jar'])];
    const { placed } = furnishFloor(house({}, 'bedroom', 9), 0, kinds(rule('jar', [8, 8])), jars);
    expect(placed.filter(({ objectId }) => objectId === 'test:small-jar').length).toBeGreaterThanOrEqual(2);
  });
  it('hangs an object of a rule near a tag over what has the tag', () => {
    // A 13 wide room: the painting hangs over the cupboard, wherever along the back wall it stands.
    const cupboard = object('test:cupboard', ['cupboard'], 1, 1, { stance: 'back-wall' });
    // It hangs a tile up, clear of the cupboard lifted against the wall.
    const painting = object('test:painting', ['decor'], 1, 1, { stance: 'wall-hung', hang: 1 });
    for (let seed = 0; seed < 6; seed++) {
      const { placed } = furnishFloor({ ...house({}, 'bedroom', 15), furnishingSeed: seed }, 0,
        kinds(rule('cupboard'), { ...rule('decor'), near: 'cupboard' }), [cupboard, painting]);
      const under = placed.find(({ objectId }) => objectId === 'test:cupboard')!;
      expect(placed.find(({ objectId }) => objectId === 'test:painting')!.x).toBe(under.x);
    }
  });

  it('lifts what stands against the outer north wall a row to meet its face, and what stands on it with it', () => {
    // An inner wall at y 2 parts the floor: room-1 under the outer north wall, room-2 under the inner wall.
    const building = house({
      innerWalls: [{ x: 1, y: 2, direction: 'east', length: 5 }],
      rooms: [
        { id: 'room-1', at: { x: 1, y: 1 }, name: 'North', floor: 'boards', kind: 'bedroom' },
        { id: 'room-2', at: { x: 1, y: 3 }, name: 'South', floor: 'boards', kind: 'bedroom' },
      ],
    });
    const cupboard = object('test:cupboard', ['cupboard'], 1, 1,
      { stance: 'back-wall', slots: [{ id: 'top', tag: 'jar', kind: 'on', x: 0.5, y: 0.25 }] });
    const { placed } = furnishFloor(building, 0, kinds(rule('cupboard')), [cupboard, object('test:jar', ['jar'])]);
    const inRoom = (room: string) => placed.filter((item) => item.room === room);
    expect(inRoom('room-1').map(({ y, lift }) => [y, lift])).toEqual([[1, 1], [0.25, 1]]);
    expect(inRoom('room-2').map(({ y, lift }) => [y, lift])).toEqual([[3, undefined], [2.25, undefined]]);
    // Drawn, the lifted ones move up a row; the plan's cells stay.
    expect(asDrawn(inRoom('room-1')).map(({ y }) => y)).toEqual([0, -0.75]);
  });

  it('hangs an object over furniture below it while it still fits on the wall', () => {
    // A cupboard two tiles tall, lifted against the north wall, reaches 2 tiles up the wall above the floor's top
    // edge; a picture over it hangs higher, clear of it, if the wall is tall enough.
    const cupboard: FurnishingObject = { id: 'test:cupboard', tags: ['cupboard'], size: { width: 1, depth: 2 },
      footprint: { x: 0, y: 1, width: 1, depth: 1 }, furnishing: { stance: 'back-wall' } };
    const painting = object('test:painting', ['decor'], 1, 1, { stance: 'wall-hung' });
    const furnish = (height: number) => furnishFloor(house({}, 'bedroom', 15), 0,
      kinds(rule('cupboard'), { ...rule('decor'), near: 'cupboard' }), [cupboard, painting], { height, thickness: 0.4 }).placed;
    const tall = furnish(3);
    const under = tall.find(({ objectId }) => objectId === 'test:cupboard')!;
    expect(tall.find(({ objectId }) => objectId === 'test:painting')).toMatchObject({ x: under.x, y: -2.125 });
    // On a wall 2.5 tiles high its top would rise above the wall, so it hangs beside instead.
    const low = furnish(2.5);
    expect(low.find(({ objectId }) => objectId === 'test:painting')!.x)
      .not.toBe(low.find(({ objectId }) => objectId === 'test:cupboard')!.x);
  });

  it('sometimes drops what tall stands along the outer south wall onto its cut top, never in front of a door', () => {
    // Jars two tiles tall stand on their lower tile; a cup one tile tall is too short to stand on the wall.
    const jar: FurnishingObject = { id: 'test:jar', tags: ['jar'], size: { width: 1, depth: 2 },
      footprint: { x: 0, y: 1, width: 1, depth: 1 }, furnishing: { stance: 'wall' } };
    const cup = object('test:cup', ['jar'], 1, 1, { stance: 'wall' });
    const furnish = (objects: FurnishingObject[]) => Array.from({ length: 6 }, (_, seed) =>
      furnishFloor({ ...house(), furnishingSeed: seed }, 0, kinds(rule('jar', [10, 10])), objects,
        { height: 2.5, thickness: 0.4 }).placed).flat();
    const placed = furnish([jar]);
    const dropped = placed.filter(({ lift }) => lift !== undefined && lift < 0);
    expect(dropped.length).toBeGreaterThan(0);
    // Only the floor's bottom row, y 4, runs along the south wall; the door is at x 3. They drop as far as it is thick.
    for (const { x, y, lift } of dropped) expect([y + 1, x === 3, lift]).toEqual([4, false, -0.4]);
    expect(placed.some(({ x, y, lift }) => y + 1 === 4 && x !== 3 && lift === undefined)).toBe(true);
    expect(asDrawn(dropped).every(({ y }) => Math.abs(y - 3.4) < 1e-9)).toBe(true);
    expect(furnish([cup]).some(({ lift }) => lift !== undefined && lift < 0)).toBe(false);
  });

  it('never stands back-wall furniture right beside a copy of itself', () => {
    const { placed } = furnishFloor(house({}, 'bedroom', 9), 0, kinds(rule('wardrobe', [3, 3])),
      [object('test:wardrobe', ['wardrobe'], 1, 1, { stance: 'back-wall' })]);
    const xs = placed.map(({ x }) => x).sort((a, b) => a - b);
    expect(xs).toHaveLength(3);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(2);
  });
});
