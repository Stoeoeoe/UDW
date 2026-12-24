import { describe, expect, it } from 'vitest';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import kitDocument from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/mediterranean.kit.json';
import type { Map as GameMap } from '../../types/schema';
import { assembleInteriorCutaway, parseArchitectureKit, stairOpening } from './architectureKit';
import { appearanceSchema } from './kitAppearance';
import { buildGrid, type Grid } from './grid';
import { floorPlan, planSize } from './plan';
import { farmhouse, twoStoreyFarmhouse } from './farmhouse.fixture';
import { testMap } from './mapPlacement.fixture';
import { libraryMaterials } from './materialLibrary.fixture';
import {
  BAKED,
  bakedProps,
  bakeInteriorMap,
  buildingPassages,
  withBuildingDoors,
  INTERIOR_CUT_HEIGHT,
  interiorFrame,
  sliceInteriorTiles,
  wallCollisions,
  wallPivot,
  withWallShadows,
  interiorDrawOrder,
  overVoid,
  withOuterBound,
  withPropShadows,
  wallTops,
  withDaylightWindows,
  withDoorNotches,
  withInnerDoorways,
  withStairwell,
  withoutSouthFaces,
  withWallBorder,
  withSideWallTops,
  withStairEdges,
  withStairsShown,
  withWallOutline,
  type Pixels,
} from './interiorBake';

const kit = { ...parseArchitectureKit(kitDocument.source, manifest, libraryMaterials), appearance: appearanceSchema.parse(kitDocument.appearance) };
const wallHeight = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[1];
/** The cutaway's north walls stand to the kit's inside back wall height. */
const backWall = Math.min(wallHeight, kit.appearance.interior.backWallHeight);

describe('the cutaway', () => {
  it('keeps the north walls of rooms and inner walls up to a door to the back wall height and cuts the others down', () => {
    const building = farmhouse();
    const pieces = assembleInteriorCutaway(building, kit, 0, INTERIOR_CUT_HEIGHT);
    const top = ({ id, position, scale }: (typeof pieces)[number]) =>
      position[1] + scale![1] * kit.geometry.find((piece) => piece.id === id)!.sizeTiles[1];
    const { frame, wainscot } = kit.appearance.pieces;
    const walls = pieces.filter(({ id, material }) => id === 'exterior_wall' && material !== frame && material !== wainscot);
    const north = walls.filter(({ turn, position }) => !turn && position[2] < 1 - planSize(building).depth);
    const others = walls.filter((wall) => !north.includes(wall));
    expect(Math.max(...north.map(top))).toBeCloseTo(backWall);
    expect(Math.max(...others.map(top))).toBeCloseTo(INTERIOR_CUT_HEIGHT);
    // The inner wall stands whole from the north wall to its door at y 5 and is cut south of it.
    const inner = pieces.filter(({ id }) => id === 'interior_wall');
    const northOfDoor = inner.filter(({ position }) => position[2] < 5 - planSize(building).depth);
    expect(Math.max(...northOfDoor.map(top))).toBeCloseTo(backWall);
    expect(Math.max(...inner.filter((wall) => !northOfDoor.includes(wall)).map(top))).toBeCloseTo(INTERIOR_CUT_HEIGHT);
  });
});

describe('the inside framing', () => {
  it('panels each visible north wall face below a rail and frames it with a beam, end posts and a skirting', () => {
    const building = farmhouse();
    const appearance = {
      ...kit.appearance,
      pieces: { ...kit.appearance.pieces, wainscot: 'base:wood_vertical' },
      members: { ...kit.appearance.members, insideBeam: { thickness: 5, projection: 1 } },
    };
    const pieces = assembleInteriorCutaway(building, { ...kit, appearance }, 0, INTERIOR_CUT_HEIGHT);
    const { interior, members } = appearance;
    // The kit's timber has a drawn border, so the frame is laid as trim boxes in one surface.
    const frames = pieces.filter(({ material }) => material === appearance.pieces.frame);
    expect(frames.map(({ id }) => id)).toEqual(['interior-trim']);
    const vertices = frames[0].surface!.vertices;
    const heights = new Set(vertices.filter((_, i) => i % 3 === 1).map((y) => y.toFixed(4)));
    const pixel = 1 / kit.pixelsPerTile;
    // Beam under the back wall's top, posts down from it to the floor, the rail's top and foot, the skirting's top.
    const railTop = interior.wainscotHeight;
    for (const y of [backWall, backWall - members.insideBeam.thickness * pixel, 0, railTop,
      railTop - members.rail.thickness * pixel, members.skirting.thickness * pixel])
      expect(heights).toContain(y.toFixed(4));
    const panels = pieces.filter(({ material }) => material === 'base:wood_vertical');
    expect(panels.length).toBeGreaterThan(0);
    for (const panel of panels) expect(panel.scale![1] * wallHeight).toBeCloseTo(interior.wainscotHeight);
  });

  it("lines the north wall face of a room with the room's wall material, up to the back wall", () => {
    const appearance = { ...kit.appearance, pieces: { ...kit.appearance.pieces, wainscot: '' } };
    const plain = farmhouse();
    const [first, ...rest] = plain.floors[0].rooms;
    const lined = { ...plain, floors: [{ ...plain.floors[0], rooms: [{ ...first, wall: 'base:wood_vertical' }, ...rest] }] };
    const lining = (building: typeof plain) => assembleInteriorCutaway(building, { ...kit, appearance }, 0, INTERIOR_CUT_HEIGHT)
      .filter(({ material }) => material === 'base:wood_vertical');
    expect(lining(plain)).toHaveLength(0);
    const pieces = lining(lined);
    expect(pieces.length).toBeGreaterThan(0);
    const depth = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[2];
    for (const piece of pieces) expect(piece.scale![2] * depth).toBeCloseTo(0.5 / kit.pixelsPerTile);
    expect(Math.max(...pieces.map(({ position, scale }) => position[1] + scale![1] * wallHeight))).toBeCloseTo(backWall);
  });
});

describe('the interior frame and wall pivots', () => {
  it('adds the rows the north walls rise into and pivots wall tiles on their wall cell', () => {
    const building = farmhouse();
    const frame = interiorFrame(building, kit);
    // The entrance in the south wall adds a row below the plan for its notch.
    expect(frame).toEqual({ width: 9, height: 8 + Math.ceil(wallHeight) + 1, margin: Math.ceil(wallHeight), bottom: 1 });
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

describe('wall shadows', () => {
  it('darkens the floor in steps below the drawn walls and in a thin band beside them, and leaves open floor', () => {
    // Floor everywhere at 8 px tiles; walls drawn across the top two rows and down the first column.
    const width = 16;
    const walls = { width, height: 12, data: new Uint8ClampedArray(width * 12 * 4) };
    for (let y = 0; y < 12; y++)
      for (let x = 0; x < width; x++) if (y < 2 || x === 0) walls.data[(y * width + x) * 4 + 3] = 255;
    // The renderer hands over ImageData, whose size lives on its prototype.
    const image = Object.assign(Object.create({ width, height: 12 }) as Pixels,
      { data: new Uint8ClampedArray(width * 12 * 4).fill(200) });
    const shaded = withWallShadows(image, walls, 8);
    const red = (x: number, y: number) => shaded.data[(y * width + x) * 4];
    // Two pixels at 70 %, then two at 85 %, below the walls; one pixel at 80 % beside the wall column.
    expect([2, 3, 4, 5, 6, 7].map((y) => red(8, y))).toEqual([140, 140, 170, 170, 200, 200]);
    expect([red(1, 9), red(2, 9), red(1, 2)]).toEqual([160, 200, 140]);
    expect(shaded.data[(9 * width + 8) * 4 + 3]).toBe(200);
    expect(image.data[(2 * width + 8) * 4]).toBe(200);
    expect([shaded.width, shaded.height]).toEqual([width, 12]);
  });
});

describe('the wall outline', () => {
  it('inks the floor pixels beside the drawn walls and leaves the rest', () => {
    const floor = pixels(3, 3, () => [200, 200, 200, 255]);
    const walls = pixels(3, 3, (x, y) => (y === 0 ? [100, 100, 100, 255] : [0, 0, 0, 0]));
    const inked = withWallOutline(floor, walls, { outlineColor: '#101010', shadeEdgeMix: 0 });
    const at = (x: number, y: number) => [...inked.data.slice((y * 6 + x) * 4, (y * 6 + x) * 4 + 4)];
    expect(at(0, 2)).toEqual([16, 16, 16, 255]);
    expect(at(0, 3)).toEqual([200, 200, 200, 255]);
    expect(at(0, 1)).toEqual([200, 200, 200, 255]);
  });
});

describe('the void', () => {
  it('lays the floor over black: empty pixels turn black, half-covered ones darken, the floor stays', () => {
    const image = { width: 3, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0, 200, 100, 50, 128, 200, 100, 50, 255]) };
    expect([...overVoid(image).data]).toEqual([0, 0, 0, 255, 100, 50, 25, 255, 200, 100, 50, 255]);
  });
});

describe('the outer bound', () => {
  it('outlines the covered pixels at the border and beside empty ones, then fades a band into the art, on the layer that shows it', () => {
    // Seven by seven pixels: floor everywhere but the empty last column, and a wall pixel in the middle.
    const pixels = (at: (x: number, y: number) => number[]) => new Uint8ClampedArray(
      Array.from({ length: 49 }, (_, n) => at(n % 7, Math.floor(n / 7))).flat());
    const floor = { width: 7, height: 7, data: pixels((x) => (x < 6 ? [200, 200, 200, 255] : [0, 0, 0, 0])) };
    const walls = { width: 7, height: 7, data: pixels((x, y) => (x === 3 && y === 3 ? [100, 100, 100, 255] : [0, 0, 0, 0])) };
    const [ground, upright] = withOuterBound(floor, walls, { boundOutline: '#0a0a0a', boundColor: '#505050', boundPixels: 2 });
    const middleRow = (image: { data: Uint8ClampedArray }) => [0, 1, 2, 3, 4, 5, 6].map((x) => image.data[(21 + x) * 4]);
    // The border pixel and the one beside the empty column are outlined; the band starts next to them, and three
    // steps in it is half band, half art. The wall pixel shows, so it changes on the walls layer.
    expect(middleRow(ground)).toEqual([10, 80, 140, 200, 80, 10, 0]);
    expect(middleRow(upright)).toEqual([0, 0, 0, 90, 0, 0, 0]);
    expect(ground.data[27 * 4 + 3]).toBe(0);
    expect(ground.data[24 * 4 + 3]).toBe(255);
  });
});

it('leaves holes inside the building unframed', () => {
  const pixels = (hole: boolean) => new Uint8ClampedArray(Array.from({ length: 49 }, (_, n) =>
    (hole && n === 24 ? [0, 0, 0, 0] : [200, 200, 200, hole ? 255 : 0])).flat());
  const [ground] = withOuterBound({ width: 7, height: 7, data: pixels(true) }, { width: 7, height: 7, data: pixels(false) },
    { boundOutline: '#0a0a0a', boundColor: '#505050', boundPixels: 1 });
  // The border is outlined and banded; the pixels round the hole in the middle keep their art and the hole stays empty.
  expect([0, 1, 2, 3].map((x) => ground.data[(21 + x) * 4])).toEqual([10, 80, 200, 0]);
  expect(ground.data[24 * 4 + 3]).toBe(0);
});

describe('openings in the cutaway', () => {
  it('fills a window in a north wall with bands of daylight crossed by glazing bars', () => {
    // A hole in rows 2–5 and columns 2–5 of a wall 8 px wide, in the window's cell at 8 px tiles.
    const walls = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(200) };
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) walls.data[(y * 8 + x) * 4 + 3] = 0;
    const floor = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4) };
    const lit = withDaylightWindows(walls, floor, [{ x: 0, y: 0 }], { width: 1, height: 1, margin: 0 }, 8, '#101010');
    const red = (x: number, y: number) => lit.data[(y * 8 + x) * 4];
    // Sky from top to bottom, the bars through the middle row and column, the wall untouched.
    expect([red(2, 2), red(2, 4), red(2, 5)]).toEqual([0x8f, 0xa7, 0xc3]);
    expect([red(2, 3), red(3, 2), red(0, 0)]).toEqual([16, 16, 200]);
  });

  it('shows the flight from below in the stair opening, rimmed and darker towards its south edge', () => {
    // Floor 12 px square at 4 px tiles with an opening over cell 1, 1; the flight from below covers everything.
    const floor = { width: 12, height: 12, data: new Uint8ClampedArray(12 * 12 * 4).fill(200) };
    for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) floor.data[(y * 12 + x) * 4 + 3] = 0;
    const walls = { width: 12, height: 12, data: new Uint8ClampedArray(12 * 12 * 4) };
    const below = { width: 12, height: 12, data: new Uint8ClampedArray(12 * 12 * 4).fill(100) };
    const well = withStairwell(floor, walls, below, [{ x: 1, y: 1 }], { width: 3, height: 3, margin: 0 }, 4, '#101010');
    const red = (x: number, y: number) => well.data[(y * 12 + x) * 4];
    // Rows 4–7 darken in four steps of 0.7 / 4; the pixels along the floor take the rim colour.
    const shaded = (steps: number) => Math.round(100 * (1 - 0.7 * steps / 4));
    expect([red(4, 5), red(5, 4), red(5, 5), red(5, 6), red(0, 0)]).toEqual([16, 16, shaded(1), shaded(2), 200]);
  });

  it('opens the floor above over the flight and the outer wall cells it reaches into', () => {
    const building = twoStoreyFarmhouse();
    building.floors[0].stairsUp = { x: 1, y: 5 };
    const opening = stairOpening(building, 0);
    for (let y = 0; y <= 5; y++) expect(opening).toEqual(expect.arrayContaining([{ x: 1, y }, { x: 0, y }]));
    expect(opening).toHaveLength(12);
    const height = (vertices: number[]) => Math.max(...vertices.filter((_, i) => i % 3 === 1));
    const below = assembleInteriorCutaway(twoStoreyFarmhouse(), kit, 1, INTERIOR_CUT_HEIGHT)
      .find(({ id }) => id === 'stairs_below')!;
    // The flight from below rises uncut to the upper floor, a pixel's side board above it.
    expect(height(below.surface!.vertices)).toBeCloseTo(wallHeight + kit.geometry.find(({ id }) => id === 'floor_slab')!
      .sizeTiles[1] + 1 / kit.pixelsPerTile);
  });
});

describe('the side wall tops', () => {
  it("runs an outer side wall's top up the back wall's face to below its cap", () => {
    // A 3 × 3 room in walls, drawn at 4 px tiles below two margin rows. The back wall's cap is row 0 and its face
    // rows 1–9; the west wall's top, one pixel wide, starts at row 10.
    const grid: Grid = { width: 3, depth: 3, wall: Array.from({ length: 3 }, (_, y) =>
      Array.from({ length: 3 }, (_, x) => x !== 1 || y !== 1)) };
    const frame = { width: 3, height: 5, margin: 2 };
    const data = new Uint8ClampedArray(12 * 20 * 4);
    const paint = (x: number, y: number, value: number) => data.set([value, value, value, 255], (y * 12 + x) * 4);
    for (let x = 0; x < 12; x++) paint(x, 0, 250);
    for (let y = 1; y < 10; y++) for (let x = 0; x < 12; x++) paint(x, y, 150);
    for (let y = 10; y < 20; y++) paint(0, y, 250);
    const tops = withSideWallTops({ width: 12, height: 20, data }, grid, frame, 4);
    const column = (x: number) => Array.from({ length: 20 }, (_, y) => tops.data[(y * 12 + x) * 4]);
    expect(column(0)).toEqual(Array(20).fill(250));
    expect(column(1).slice(0, 10)).toEqual([250, ...Array(9).fill(150)]);
  });
});

describe('the stair edges', () => {
  it('inks the wall round the stairs and shades a band beside them', () => {
    // A wall 8 px wide with stairs in columns 3 and 4 from row 2 down.
    const walls = { width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4).fill(200) };
    const stairs = { width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4) };
    for (let y = 2; y < 4; y++) for (const x of [3, 4]) stairs.data[(y * 8 + x) * 4 + 3] = 255;
    const edged = withStairEdges(walls, stairs, '#101010', 1);
    const red = (x: number, y: number) => edged.data[(y * 8 + x) * 4];
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((x) => red(x, 3))).toEqual([200, 160, 16, 200, 200, 16, 160, 200]);
    expect(red(3, 1)).toBe(16);
    expect(red(2, 1)).toBe(200);
  });
});

it('lays the stairs over the walls where they show, and leaves the walls where something stands in front', () => {
  const image = (red: number[], alpha = 255) => ({ width: 3, height: 1,
    data: new Uint8ClampedArray(red.flatMap((value) => [value, 0, 0, value ? alpha : 0])) });
  const shown = withStairsShown(image([10, 10, 10]), image([10, 50, 90]), image([0, 50, 50]));
  expect(Array.from(shown.data.filter((_, i) => i % 4 === 0))).toEqual([10, 50, 10]);
});

describe('the south faces', () => {
  it('clears the outside face of a cut outer south wall, and the floor under it, down to the plan edge', () => {
    // A 3 × 3 room in walls at 4 px tiles below two margin rows; the south wall is cut to half a tile.
    const grid: Grid = { width: 3, depth: 3, wall: Array.from({ length: 3 }, (_, y) =>
      Array.from({ length: 3 }, (_, x) => x !== 1 || y !== 1)) };
    const full = () => ({ width: 12, height: 20, data: new Uint8ClampedArray(12 * 20 * 4).fill(200) });
    const layers = withoutSouthFaces([full(), full()], grid, { width: 3, height: 5, margin: 2 }, 4, 0.5);
    const alpha = (image: Pixels, y: number) => Array.from({ length: 12 }, (_, x) => image.data[(y * 12 + x) * 4 + 3]);
    for (const image of layers) {
      expect(alpha(image, 17)).toEqual(Array(12).fill(200));
      expect(alpha(image, 18)).toEqual(Array(12).fill(0));
      expect(alpha(image, 19)).toEqual(Array(12).fill(0));
    }
  });
});

describe('the door notches', () => {
  it('runs the wall top down both sides of a door in the south wall and closes it across the bottom', () => {
    // A 3 × 3 room at 4 px tiles below two margin rows, with a door gap in the middle of the south wall; the wall top
    // is one pixel thick, in row 17 (it ends at row 18, half a tile above the plan's edge).
    const grid: Grid = { width: 3, depth: 3, wall: Array.from({ length: 3 }, (_, y) =>
      Array.from({ length: 3 }, (_, x) => x !== 1 || y !== 1)) };
    const empty = () => ({ width: 12, height: 20, data: new Uint8ClampedArray(12 * 20 * 4) });
    const walls = empty();
    const tops = new Uint8Array(12 * 20);
    for (const x of [0, 1, 2, 3, 8, 9, 10, 11]) {
      walls.data[(17 * 12 + x) * 4 + 3] = 255;
      tops[17 * 12 + x] = 1;
    }
    const notch = (plan: Grid) => withDoorNotches([empty(), walls], tops, plan, { width: 3, height: 5, margin: 2 }, 4, 0.5);
    const [, notched, notchTops] = notch(grid);
    const row = (y: number) => Array.from({ length: 12 }, (_, x) => (notched.data[(y * 12 + x) * 4 + 3] ? 1 : 0));
    expect(row(18)).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0]);
    expect(row(19)).toEqual([0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0]);
    expect(notchTops[19 * 12 + 5]).toBe(1);
    // A door the plan's grid marks as floor is notched the same way.
    const opened = { ...grid, wall: grid.wall.map((row, y) => row.map((wall, x) => wall && !(x === 1 && y === 2))) };
    expect([...notch(opened)[1].data]).toEqual([...notched.data]);
  });

  it('reaches a tile below the plan into the bottom row, with the doorway floor repeated there and fading into shadow', () => {
    const grid: Grid = { width: 3, depth: 3, wall: Array.from({ length: 3 }, (_, y) =>
      Array.from({ length: 3 }, (_, x) => x !== 1 || y !== 1)) };
    const empty = () => ({ width: 12, height: 24, data: new Uint8ClampedArray(12 * 24 * 4) });
    const [floor, walls] = [empty(), empty()];
    const tops = new Uint8Array(12 * 24);
    for (const x of [0, 1, 2, 3, 8, 9, 10, 11]) {
      walls.data[(17 * 12 + x) * 4 + 3] = 255;
      tops[17 * 12 + x] = 1;
    }
    // The doorway's floor, in its cell's rows 16–19, each row its own shade.
    for (let y = 16; y < 20; y++) for (let x = 4; x < 8; x++) floor.data.set([y, y, y, 255], (y * 12 + x) * 4);
    const [ground, notched] = withDoorNotches([floor, walls], tops, grid,
      { width: 3, height: 6, margin: 2, bottom: 1 }, 4, 0.5);
    const solid = (y: number) => Array.from({ length: 12 }, (_, x) => (notched.data[(y * 12 + x) * 4 + 3] ? 1 : 0));
    expect(solid(22)).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0]);
    expect(solid(23)).toEqual([0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0]);
    // Rows 20–22 repeat the doorway's rows 16–18, darkened as the floor fades from row 18 down to the notch's bottom.
    expect([20, 21, 22].map((y) => ground.data[(y * 12 + 5) * 4])).toEqual([16 * 0.55, 17 * 0.4, 18 * 0.4].map(Math.round));
    expect(ground.data[(18 * 12 + 5) * 4]).toBeLessThan(18);
  });
});

describe('doorways between rooms', () => {
  it('clears the cut wall top that rises into a doorway in a wall running north–south', () => {
    // Rooms west and east of a wall in column 1, with a door at 1, 1; 4 px tiles below a margin of one row.
    const grid: Grid = { width: 3, depth: 4, wall: Array.from({ length: 4 }, (_, y) =>
      Array.from({ length: 3 }, (_, x) => x === 1 || y === 0 || y === 3)) };
    const frame = { width: 3, height: 5, margin: 1 };
    // The door's tile spans rows 8–11; the wall south of it rises into rows 10 and 11, under a clear row 9.
    const walls = { width: 12, height: 20, data: new Uint8ClampedArray(12 * 20 * 4).fill(200) };
    for (let x = 0; x < 12; x++) walls.data[(9 * 12 + x) * 4 + 3] = 0;
    const tops = new Uint8Array(12 * 20).fill(1);
    const [opened, openTops] = withInnerDoorways(walls, tops, [{ x: 1, y: 1 }, { x: 1, y: 3 }], grid, frame, 4);
    const column = (x: number) => Array.from({ length: 20 }, (_, y) => (opened.data[(y * 12 + x) * 4 + 3] ? 1 : 0));
    // Rows 10 and 11 of the doorway are cleared; row 8 above the clear row stays. The door in the outer wall is left.
    expect(column(5)).toEqual(Array.from({ length: 20 }, (_, y) => (y >= 9 && y <= 11 ? 0 : 1)));
    expect(column(3)).toEqual(Array.from({ length: 20 }, (_, y) => (y === 9 ? 0 : 1)));
    expect([openTops[10 * 12 + 5], openTops[12 * 12 + 5]]).toEqual([0, 1]);
  });
});

describe('the wall border', () => {
  it('finds the upward faces in runs of four pixels or more', () => {
    const facing = { width: 1, height: 8, data: new Uint8ClampedArray(32) };
    for (const y of [0, 1, 2, 3, 5, 6, 7]) facing.data.set([128, 255, 128, 255], y * 4);
    expect([...wallTops(facing)]).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
  });

  it('draws the tops as wooden beams, lines them against the room, outlines them against the dark and rounds outer corners', () => {
    // Wall tops in rows 0–4 over a wall face in row 5 and floor in rows 6–7; outside the image is dark.
    const size = 8;
    const walls = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
    const floor = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) (y < 6 ? walls : floor).data.set([200, 200, 200, 255], (y * size + x) * 4);
    const tops = new Uint8Array(size * size).map((_, pixel) => (pixel < 5 * size ? 1 : 0));
    const [, bordered] = withWallBorder(floor, walls, tops,
      { borderColor: '#c0c0c0', borderLineColor: '#404040', borderOutlineColor: '#101010' });
    const row = (y: number) => Array.from({ length: size }, (_, x) =>
      bordered.data[(y * size + x) * 4 + 3] ? bordered.data[(y * size + x) * 4] : 'clear');
    const [outline, line, rim, highlight, fill, grain] = [16, 64, 113, 255, 192, 215];
    expect(row(0)).toEqual(['clear', ...Array(6).fill(outline), 'clear']);
    // A dark rim inside the outline on the north and the outer sides, mitres where the side beams meet the top one,
    // grained wood between, a highlight on the south-facing edge and one pixel of line above the face.
    expect(row(1)).toEqual([outline, ...Array(6).fill(rim), outline]);
    expect(row(2)).toEqual([outline, rim, rim, expect.toBeOneOf([fill, grain]), expect.toBeOneOf([fill, grain]), rim, rim, outline]);
    expect(row(3)).toEqual([outline, rim, ...Array(4).fill(highlight), rim, outline]);
    expect(row(4)).toEqual([outline, ...Array(6).fill(line), outline]);
    expect(row(5)).toEqual(Array(size).fill(200));
  });

  it('rounds the corners round the room with the line', () => {
    // Wall tops along the west columns 0–3 and the south rows 4–7 round floor in the north-east; outside is dark.
    const size = 8;
    const walls = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
    const floor = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
    const wall = (x: number, y: number) => x < 4 || y >= 4;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) (wall(x, y) ? walls : floor).data.set([200, 200, 200, 255], (y * size + x) * 4);
    const tops = new Uint8Array(size * size).map((_, pixel) => (wall(pixel % size, Math.floor(pixel / size)) ? 1 : 0));
    const [, bordered] = withWallBorder(floor, walls, tops,
      { borderColor: '#c0c0c0', borderLineColor: '#404040', borderOutlineColor: '#101010' });
    const line = (x: number, y: number) => bordered.data[(y * size + x) * 4 + 3] > 0 && bordered.data[(y * size + x) * 4] === 64;
    // The corner floor pixel at 4, 3 and its neighbours north and east join the border's line; the next ones stay floor.
    expect([line(4, 3), line(4, 2), line(5, 3)]).toEqual([true, true, true]);
    expect([line(5, 2), line(4, 1), line(6, 3)]).toEqual([false, false, false]);
  });
});

describe('furniture shadows', () => {
  it("darkens the floor under an object's offset shape and more just under it, once where they overlap, never lighter", () => {
    const floor = { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(200) };
    floor.data.set([0, 0, 0, 255], (3 * 4 + 3) * 4);
    // A one-pixel object at 1, 1.
    const mask = { width: 1, height: 1, data: new Uint8ClampedArray([9, 9, 9, 255]) };
    const shaded = withPropShadows(floor, [{ x: 1, y: 1, mask }], {
      propShadowColor: '#000000', propShadowOpacity: 0.25, propShadowX: 1, propShadowY: 1, propContactOpacity: 0.5,
    });
    const red = (x: number, y: number) => shaded.data[(y * 4 + x) * 4];
    expect([red(1, 1), red(1, 2), red(2, 2), red(3, 3)]).toEqual([200, 100, 150, 0]);
    const lighter = withPropShadows({ ...floor, data: new Uint8ClampedArray(64) }, [{ x: 1, y: 1, mask }], {
      propShadowColor: '#ffffff', propShadowOpacity: 1, propShadowX: 0, propShadowY: 1, propContactOpacity: 1,
    });
    expect(lighter.data[(2 * 4 + 1) * 4]).toBe(0);
  });

  it('casts nothing under what overhangs, only where the object reaches down to the floor', () => {
    // A plant 7 px wide at 1, 0: leaves fill its rows 0–2, its pot only columns 2–4 down to its foot in row 7.
    const floor = { width: 9, height: 10, data: new Uint8ClampedArray(9 * 10 * 4).fill(200) };
    const mask = { width: 7, height: 8, data: new Uint8ClampedArray(7 * 8 * 4) };
    for (let my = 0; my < 8; my++)
      for (let mx = 0; mx < 7; mx++) if (my < 3 || (mx >= 2 && mx <= 4)) mask.data[(my * 7 + mx) * 4 + 3] = 255;
    const shaded = withPropShadows(floor, [{ x: 1, y: 0, mask }], {
      propShadowColor: '#000000', propShadowOpacity: 0.5, propShadowX: 0, propShadowY: 1, propContactOpacity: 0.5,
    });
    const red = (x: number, y: number) => shaded.data[(y * 9 + x) * 4];
    // Under the leaves' edge the floor stays as it was; under the pot's foot it darkens.
    expect([red(1, 3), red(2, 3), red(6, 3), red(7, 3)]).toEqual([200, 200, 200, 200]);
    expect([red(3, 8), red(4, 8), red(5, 8)]).toEqual([100, 100, 100]);
  });
});

describe('the interior draw order', () => {
  it('draws rugs first, walls and standing objects north to south, a wall before an object on its row, then what stands on objects', () => {
    // Two columns by three rows of 2 px tiles, below one margin row. Column 0 has a wall tile in rows 0 and 2: the
    // first rises from row 1, the second stands on row 2. Column 1 has no walls.
    const frame = { width: 2, height: 3, margin: 1 };
    const data = new Uint8ClampedArray(4 * 6 * 4);
    for (const row of [0, 2]) data[(row * 2 * 4) * 4 + 3] = 255;
    const walls = { image: { width: 4, height: 6, data }, pivot: (_: number, row: number) => (row === 0 ? 2 : undefined) };
    const placed = [
      { objectId: 'pot', y: 0, on: true },
      { objectId: 'bench', y: 0 },
      { objectId: 'rug', y: 0, under: true },
      { objectId: 'crate', y: 1 },
    ];
    expect(interiorDrawOrder(walls, placed, () => 1, frame, 2)).toEqual([
      { object: 2 }, { wall: { column: 0, row: 0 } }, { object: 1 }, { wall: { column: 0, row: 2 } }, { object: 3 }, { object: 0 },
    ]);
  });
});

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
    expect(map.layers.map(({ floorSurface }) => floorSurface)).toEqual([true, undefined, true, undefined]);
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

  it('puts each furnished floor on baked props layers, in map pixels below the wall rows, what stands on furniture over it', () => {
    const building = twoStoreyFarmhouse();
    const frame = interiorFrame(building, kit);
    const props = bakedProps([
      { objectId: 'test:table', room: 'room-1', rule: 'tables', x: 2, y: 1 },
      { objectId: 'test:bowl', room: 'room-1', rule: 'tables-top', x: 2.5, y: 0.75, on: true },
    ], 1, frame, 16, []);
    expect(props.standing).toEqual([{ id: 'baked-floor_2-room-1-tables-0', objectId: 'test:table', x: 32, y: (1 + frame.margin) * 16 }]);
    expect(props.on).toEqual([{ id: 'baked-floor_2-room-1-tables-top-1', objectId: 'test:bowl', x: 40, y: (0.75 + frame.margin) * 16 }]);
    const first = bakeInteriorMap({ building, frame, tilesetId: 'test:tiles', layers: layers(0), collisions: [], passages: none,
      props: [{ floor: 'floor_2', ...props }] });
    expect(first.layers.slice(-2)).toMatchObject([
      { id: 'baked-floor_2-props', kind: 'object', floor: 'floor_2', objectInstances: props.standing },
      { id: 'baked-floor_2-props-on', kind: 'object', floor: 'floor_2', objectInstances: props.on },
    ]);
    // Rebaking without furniture takes the baked props away.
    const again = bakeInteriorMap({ building, existing: first, frame, tilesetId: 'test:tiles', layers: layers(0), collisions: [],
      passages: none });
    expect(again.layers.map(({ id }) => id)).not.toContain('baked-floor_2-props');
  });

  it('lays rugs as tiles from their own tileset on a layer over the floor and under the walls', () => {
    const building = twoStoreyFarmhouse();
    const frame = interiorFrame(building, kit);
    const rug = { id: 'test:rug', tilesetId: 'test:rugs', tiles: [{ x: 0, y: 0, tileIndex: 7 }, { x: 1, y: 0, tileIndex: 8 }] };
    const props = bakedProps([{ objectId: 'test:rug', room: 'room-1', rule: 'rugs', x: 1, y: 2, under: true }], 0, frame, 16, [rug]);
    expect(props.standing).toEqual([]);
    const map = bakeInteriorMap({ building, frame, tilesetId: 'test:tiles', layers: layers(0), collisions: [], passages: none,
      props: [{ floor: 'floor_1', ...props }] });
    expect(map.tilesetRefs).toEqual(['test:tiles', 'test:rugs']);
    expect(map.layers.map(({ id, zOrder }) => [id, zOrder])).toEqual([
      ['baked-floor_1-floor', 0], ['baked-floor_1-rugs', 1], ['baked-floor_1-walls', 2],
      ['baked-floor_2-floor', 3], ['baked-floor_2-walls', 4],
    ]);
    const row = map.layers[1].data![2 + frame.margin];
    expect(row.slice(1, 3)).toEqual([1 << 16 | 7, 1 << 16 | 8]);
    expect(map.layers[1].data!.flat().filter((tile) => tile !== null)).toHaveLength(2);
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
    // The stairs start at (2, 5) and cover the column up to the north wall; upstairs they arrive west of their top.
    expect(inside.triggers.map(({ id, floor, position, size }) => [id, floor, position, size])).toEqual([
      ['baked-stairs-0-up', 'floor_1', [2 * T, (5 + frame.margin) * T], [T, T]],
      ['baked-stairs-0-down', 'floor_2', [2 * T, (1 + frame.margin) * T], [T, 5 * T]],
    ]);
    expect(inside.anchors.map(({ id, floor, position }) => [id, floor, position])).toEqual([
      ['baked-stairs-0-landing', 'floor_2', centre(1, 1 + frame.margin)],
      ['baked-stairs-0-foot', 'floor_1', centre(2, 6 + frame.margin)],
    ]);
    expect(inside.links.map(({ triggerId, targetMapId, targetAnchorId }) => [triggerId, targetMapId, targetAnchorId]))
      .toEqual([
        ['baked-stairs-0-up', 'test:farmhouse_interior', 'baked-stairs-0-landing'],
        ['baked-stairs-0-down', 'test:farmhouse_interior', 'baked-stairs-0-foot'],
      ]);
    // Past their start the stairs are solid.
    expect(wallCollisions(building, frame, T).find(({ id }) => id === 'baked-floor_1-stairs'))
      .toMatchObject({ floor: 'floor_1', position: [2 * T, (1 + frame.margin) * T], size: [T, 4 * T] });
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
