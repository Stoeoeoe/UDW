import { describe, expect, it } from 'vitest';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import kitDocument from '../../../../../../Assets/Vulcan/0204project/kits/mediterranean.kit.json';
import type { Map as GameMap } from '../../types/schema';
import { assembleInteriorCutaway, parseArchitectureKit } from './architectureKit';
import { appearanceSchema } from './kitAppearance';
import { buildGrid } from './grid';
import { floorPlan } from './plan';
import { farmhouse, twoStoreyFarmhouse } from './farmhouse.fixture';
import { testMap } from './mapPlacement.fixture';
import {
  BAKED,
  bakeInteriorMap,
  buildingPassages,
  withBuildingDoors,
  INTERIOR_CUT_HEIGHT,
  interiorFrame,
  sliceInteriorTiles,
  wallCollisions,
  wallPivot,
  type Pixels,
} from './interiorBake';

const kit = { ...parseArchitectureKit(kitDocument.source, manifest), appearance: appearanceSchema.parse(kitDocument.appearance) };
const wallHeight = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[1];

describe('the cutaway', () => {
  it('keeps the north walls of rooms full height and cuts the others down', () => {
    const building = farmhouse();
    const pieces = assembleInteriorCutaway(building, kit, 0, INTERIOR_CUT_HEIGHT);
    const top = ({ id, position, scale }: (typeof pieces)[number]) =>
      position[1] + scale![1] * kit.geometry.find((piece) => piece.id === id)!.sizeTiles[1];
    const walls = pieces.filter(({ id }) => id === 'exterior_wall');
    const north = walls.filter(({ turn, position }) => !turn && position[2] < 1 - building.depth);
    const others = walls.filter((wall) => !north.includes(wall));
    expect(Math.max(...north.map(top))).toBeCloseTo(wallHeight);
    expect(Math.max(...others.map(top))).toBeCloseTo(INTERIOR_CUT_HEIGHT);
    // The inner wall runs north to south, so it is cut too.
    expect(Math.max(...pieces.filter(({ id }) => id === 'interior_wall').map(top))).toBeCloseTo(INTERIOR_CUT_HEIGHT);
  });
});

describe('the interior frame and wall pivots', () => {
  it('adds the rows the north walls rise into and pivots wall tiles on their wall cell', () => {
    const building = farmhouse();
    const frame = interiorFrame(building, kit);
    expect(frame).toEqual({ width: 9, height: 8 + Math.ceil(wallHeight), margin: Math.ceil(wallHeight) });
    const grid = buildGrid(floorPlan(building, 0));
    expect(wallPivot(grid, frame, 2, frame.margin)).toBeUndefined();
    expect(wallPivot(grid, frame, 2, frame.margin - 1)).toBe(2);
    expect(wallPivot(grid, frame, 2, 0)).toBe(frame.margin + 1);
  });
});

const pixels = (columns: number, rows: number, colorAt: (column: number, row: number) => number[]): Pixels => {
  const image = { width: columns * 2, height: rows * 2, data: new Uint8ClampedArray(columns * rows * 16) };
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) image.data.set(colorAt(x >> 1, y >> 1), (y * image.width + x) * 4);
  return image;
};

describe('sliceInteriorTiles', () => {
  it('stores each distinct tile once, keeps pivots apart and leaves transparent tiles empty', () => {
    const red = [255, 0, 0, 255];
    const floor = pixels(2, 1, () => red);
    const walls = pixels(2, 1, (column) => (column ? red : [0, 0, 0, 0]));
    const sliced = sliceInteriorTiles([
      { floor: 'floor_1', part: 'floor', image: floor },
      { floor: 'floor_1', part: 'walls', image: walls, pivot: () => 3 },
    ], 2);
    expect(sliced.layers).toEqual([[[0, 0]], [[null, 1]]]);
    expect(sliced.tileCount).toBe(2);
    expect(sliced.definitions).toEqual({ 1: { pivotY: 3 } });
    expect(sliced.sheet).toMatchObject({ width: 4, height: 2 });
  });
});

describe('wallCollisions', () => {
  it('makes wall runs solid, leaves doors between rooms open and keeps the door out closed', () => {
    const building = farmhouse();
    const frame = interiorFrame(building, kit);
    const collisions = wallCollisions(building, frame, 16);
    const at = (x: number, y: number) => collisions.some(({ position: [left, top], size: [width] = [0] }) =>
      top === (y + frame.margin) * 16 && left <= x * 16 && x * 16 < left + width);
    expect(at(6, 7)).toBe(true);
    expect(at(4, 5)).toBe(false);
    expect(at(4, 4)).toBe(true);
    expect(collisions.find(({ position }) => position[1] === (7 + frame.margin) * 16)?.size).toEqual([9 * 16, 16]);
    expect(collisions.every(({ tags, floor }) => tags?.includes(BAKED) && floor === 'floor_1')).toBe(true);
  });
});

describe('bakeInteriorMap', () => {
  const none = { anchors: [], triggers: [], links: [] };
  const layers = (data: number) => ['floor_1', 'floor_2'].flatMap((floor) =>
    (['floor', 'walls'] as const).map((part) => ({ floor, part, data: [[data]] })));

  it('creates an indoor map with a floor per building floor and its baked layers', () => {
    const building = twoStoreyFarmhouse();
    const frame = interiorFrame(building, kit);
    const map = bakeInteriorMap({ building, frame, tilesetId: 'test:farmhouse_interior_tiles', layers: layers(0), collisions: [], passages: none });
    expect(map).toMatchObject({
      id: 'test:farmhouse_interior',
      name: 'Farmhouse interior',
      width: frame.width,
      height: frame.height,
      tilesetRefs: ['test:farmhouse_interior_tiles'],
      floors: [{ id: 'floor_1', name: 'Ground floor' }, { id: 'floor_2', name: 'Floor 2' }],
      metadata: { locationType: 'Indoor' },
    });
    expect(map.layers.map(({ id, floor }) => [id, floor])).toEqual([
      ['baked-floor_1-floor', 'floor_1'], ['baked-floor_1-walls', 'floor_1'],
      ['baked-floor_2-floor', 'floor_2'], ['baked-floor_2-walls', 'floor_2'],
    ]);
  });

  it('rebakes only baked content and keeps hand work, renamed floors and other tilesets', () => {
    const building = twoStoreyFarmhouse();
    const frame = interiorFrame(building, kit);
    const tilesetId = 'test:farmhouse_interior_tiles';
    const first = bakeInteriorMap({ building, frame, tilesetId, layers: layers(0), collisions: [], passages: none });
    const existing: GameMap = {
      ...first,
      tilesetRefs: ['test:props', tilesetId],
      floors: [{ id: 'floor_1', name: 'Shop' }, { id: 'floor_2', name: 'Flat' }],
      layers: [...first.layers, {
        id: 'rugs', name: 'Rugs', kind: 'visual', visible: true, locked: false, opacity: 1, zOrder: 9,
        floor: 'floor_1', data: [[0 << 16 | 4, null]],
      }],
      spatialPrimitives: { collisions: [
        { id: 'old', shape: 'rectangle', position: [0, 0], size: [16, 16], tags: [BAKED] },
        { id: 'counter', shape: 'rectangle', position: [32, 32], size: [16, 16] },
      ] },
    };
    const wall = { id: 'new', shape: 'rectangle' as const, position: [0, 0] as [number, number], tags: [BAKED] };
    const map = bakeInteriorMap({ building, existing, frame, tilesetId, layers: layers(1), collisions: [wall], passages: none });
    expect(map.floors).toEqual(existing.floors);
    expect(map.tilesetRefs).toEqual([tilesetId, 'test:props']);
    expect(map.layers.map(({ id }) => id)).toEqual([
      'baked-floor_1-floor', 'baked-floor_1-walls', 'baked-floor_2-floor', 'baked-floor_2-walls', 'rugs',
    ]);
    expect(map.layers[0].data).toEqual([[1]]);
    const rugs = map.layers[4];
    // The rug keeps its tile from the props tileset, which moved to the second place, and fits the map's size.
    expect(rugs.data![0][0]).toBe(1 << 16 | 4);
    expect([rugs.data!.length, rugs.data![0].length]).toEqual([frame.height, frame.width]);
    expect(map.spatialPrimitives!.collisions!.map(({ id }) => id)).toEqual(['counter', 'new']);
  });
});

describe('buildingPassages', () => {
  const T = 16;
  const centre = (x: number, y: number) => [(x + 0.5) * T, (y + 0.5) * T];

  it('leads through the door of a placed building both ways and opens it', () => {
    const building = farmhouse();
    const frame = interiorFrame(building, kit);
    const placement = { map: { id: 'test:village' }, instance: { id: 'farm', buildingId: building.id, x: 10, y: 20 } };
    const { inside, outside, openDoors } = buildingPassages(building, frame, T, 'test:farmhouse_interior', placement);
    expect(openDoors).toEqual(['entrance']);
    // The plan door is at (6, 7) on the south wall; the massing door at (4, 3) facing south.
    const arrival = inside.anchors.find(({ id }) => id === 'baked-door-entrance-arrival')!;
    expect(arrival).toMatchObject({ position: centre(6, 6 + frame.margin), facing: [0, -1], floor: 'floor_1' });
    expect(inside.triggers[0]).toMatchObject({ position: [6 * T, (7 + frame.margin) * T], floor: 'floor_1' });
    expect(inside.links[0]).toMatchObject({ targetMapId: 'test:village', targetAnchorId: outside!.anchors[0].id });
    expect(outside!.anchors[0]).toMatchObject({ position: centre(14, 24), facing: [0, 1] });
    expect(outside!.triggers[0]).toMatchObject({ position: [14 * T, 23 * T] });
    expect(outside!.links[0]).toMatchObject({ targetMapId: 'test:farmhouse_interior', targetAnchorId: arrival.id });
    expect(wallCollisions(building, frame, T, openDoors).some(({ position: [x, y] }) =>
      x <= 6 * T && y === (7 + frame.margin) * T && x === 6 * T)).toBe(false);
  });

  it('keeps the doors closed for a building placed nowhere, and links the floors by the stairs', () => {
    const building = twoStoreyFarmhouse();
    const frame = interiorFrame(building, kit);
    const { inside, outside, openDoors } = buildingPassages(building, frame, T, 'test:farmhouse_interior');
    expect([outside, openDoors]).toEqual([undefined, []]);
    // The flight starts at (2, 6) and rises north to (2, 5); its landing upstairs is (2, 4).
    expect(inside.triggers.map(({ id, floor, position, size }) => [id, floor, position, size])).toEqual([
      ['baked-stairs-0-up', 'floor_1', [2 * T, (5 + frame.margin) * T], [T, T]],
      ['baked-stairs-0-down', 'floor_2', [2 * T, (5 + frame.margin) * T], [T, 2 * T]],
    ]);
    expect(inside.anchors.map(({ id, floor, position }) => [id, floor, position])).toEqual([
      ['baked-stairs-0-landing', 'floor_2', centre(2, 4 + frame.margin)],
      ['baked-stairs-0-foot', 'floor_1', centre(2, 7 + frame.margin)],
    ]);
    expect(inside.links.map(({ triggerId, targetMapId, targetAnchorId }) => [triggerId, targetMapId, targetAnchorId]))
      .toEqual([
        ['baked-stairs-0-up', 'test:farmhouse_interior', 'baked-stairs-0-landing'],
        ['baked-stairs-0-down', 'test:farmhouse_interior', 'baked-stairs-0-foot'],
      ]);
  });

  it("replaces only the building's own doors on the map it stands on", () => {
    const building = farmhouse();
    const frame = interiorFrame(building, kit);
    const placement = { map: { id: 'test:village' }, instance: { id: 'farm', buildingId: building.id, x: 1, y: 1 } };
    const { outside } = buildingPassages(building, frame, T, 'test:farmhouse_interior', placement);
    const hand = { id: 'well', name: 'Well', position: [0, 0] as [number, number], tags: [] };
    const village = { ...testMap('test:village'), spatialPrimitives: { anchors: [hand] } };
    const once = withBuildingDoors(village, building, outside!);
    const twice = withBuildingDoors(once, building, outside!);
    expect(twice.spatialPrimitives!.anchors!.map(({ id }) => id)).toEqual(['well', outside!.anchors[0].id]);
    expect(twice.locationLinks).toHaveLength(1);
  });
});
