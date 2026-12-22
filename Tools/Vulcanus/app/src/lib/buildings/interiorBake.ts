import type { Building, CompassSide } from '../../types/building';
import type {
  Anchor, BuildingInstance, Layer, LocationLink, Map as GameMap, MapCollision, MapFloor, MapObjectInstance, MapTrigger,
  TileDefinition, Tileset,
} from '../../types/schema';
import { exteriorSide, type ArchitectureKit } from './architectureKit';
import { buildGrid, isFloor, isWall, type Grid } from './grid';
import { courtyardWallTurn, floorName, floorPlan, planSize } from './plan';
import { stairFlight, stairLanding } from './stairs';
import type { ObjectDefinition } from '../../types/object';
import type { CutawayWalls, PlacedObject } from './furnish';

/** A tile of a rug on the interior map, from the rug object's tileset. */
export interface RugTile {
  x: number;
  y: number;
  tilesetId: string;
  tileIndex: number;
}

/**
 * A floor's furnishing on the interior map: the objects standing on the floor and those standing on other objects,
 * as object instances in map pixels, and the tiles of the rugs lying under everything.
 */
export function bakedProps(
  placed: PlacedObject[],
  floor: number,
  frame: InteriorFrame,
  tileSize: number,
  objects: Pick<ObjectDefinition, 'id' | 'tilesetId' | 'tiles'>[],
) {
  const instances = placed.map(({ objectId, room, rule, x, y }, index): MapObjectInstance => ({
    id: `${BAKED}-${interiorFloorId(floor)}-${room}-${rule}-${index}`,
    objectId,
    x: Math.round(x * tileSize),
    y: Math.round((y + frame.margin) * tileSize),
  }));
  const kind = (index: number) => (placed[index].under ? 'under' : placed[index].on ? 'on' : 'standing');
  return {
    standing: instances.filter((_, index) => kind(index) === 'standing'),
    on: instances.filter((_, index) => kind(index) === 'on'),
    rugs: placed.filter(({ under }) => under).flatMap(({ objectId, x, y }): RugTile[] => {
      const { tilesetId, tiles } = objects.find(({ id }) => id === objectId)!;
      return tiles.map((tile) => ({ x: x + tile.x, y: y + frame.margin + tile.y, tilesetId, tileIndex: tile.tileIndex }));
    }),
  };
}

/** The kit's cutaway walls: as high as its inside back wall, as thick as its outer wall. */
export function cutawayWalls(kit: ArchitectureKit): CutawayWalls {
  const [, height, thickness] = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles;
  return { height: Math.min(height, kit.appearance.interior.backWallHeight), thickness };
}

/** Height, in tiles, that the game camera's cutaway leaves of the walls other than a room's north wall. */
export const INTERIOR_CUT_HEIGHT = 0.5;

/** Baked layers carry this ID prefix and baked collisions this tag; a rebake replaces them and keeps the rest. */
export const BAKED = 'baked';

export const interiorMapId = (building: Pick<Building, 'id'>) => `${building.id}_interior`;
export const interiorTilesetId = (building: Pick<Building, 'id'>) => `${building.id}_interior_tiles`;
export const interiorFloorId = (index: number) => `floor_${index + 1}`;
const bakedLayerId = (floor: string, part: 'floor' | 'walls' | 'rugs' | 'props' | 'props-on') => `${BAKED}-${floor}-${part}`;

/**
 * The interior map's size: the plan's cells plus the rows above it that the tallest north wall rises into (no higher
 * than the kit's inside back wall height) and, when
 * the ground floor has a door in its south wall, a `bottom` row below it for the door's notch. Ground row `y` of the
 * plan is map row `y + margin`.
 */
export function interiorFrame(building: Building, kit: ArchitectureKit) {
  const stock = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[1];
  const tallest = Math.max(...building.floors.flatMap((floor) => [
    floor.height ?? stock,
    ...floor.footprint.map((area) => area.height ?? floor.height ?? stock),
  ]));
  const margin = Math.ceil(Math.min(tallest, kit.appearance.interior.backWallHeight));
  const { width, depth } = planSize(building);
  const ground = buildGrid(floorPlan(building, 0));
  const bottom = floorPlan(building, 0).openings
    .some((opening) => opening.kind === 'door' && exteriorSide(ground, opening) === 'south') ? 1 : 0;
  return { width, height: depth + margin + bottom, margin, bottom };
}
export type InteriorFrame = ReturnType<typeof interiorFrame>;

/** How high a floor's ground stands above the ground floor's, in tiles: the walls and slabs below it. */
export function floorBase(building: Building, kit: ArchitectureKit, index: number) {
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles[1];
  return building.floors.slice(0, index)
    .reduce((height, floor) => height + (floor.height ?? size('exterior_wall')) + size('floor_slab'), 0);
}

/** Rows from a walls tile down to the wall cell it stands on, plus one; undefined for the default of one. */
export function wallPivot(grid: Grid, frame: InteriorFrame, column: number, row: number) {
  for (let below = 0; below <= frame.margin; below++)
    if (isWall(grid, column, row + below - frame.margin)) return below ? below + 1 : undefined;
}

/** Pixels in the layout of `ImageData`. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/**
 * Darkens the floor below and beside the drawn walls in pixel steps, so the walls stand on it rather than float. Light
 * falls from above: each floor pixel the walls leave visible darkens by how near the walls are straight above it, in
 * two bands of a quarter tile, the darker first, and in a thin band right beside a wall to its west or east. Where
 * bands meet, the darker shows.
 */
export function withWallShadows(floor: Pixels, walls: Pixels, tileSize: number): Pixels {
  const data = new Uint8ClampedArray(floor.data);
  const { width, height } = floor;
  const wall = (x: number, y: number) => x >= 0 && x < width && walls.data[(y * width + x) * 4 + 3] > 0;
  const side = Math.max(1, Math.round(tileSize / 8));
  for (let x = 0; x < width; x++) {
    let below = Infinity;
    for (let y = 0; y < height; y++) {
      if (wall(x, y)) {
        below = 0;
        continue;
      }
      below++;
      const beside = Array.from({ length: side }, (_, n) => n + 1).some((n) => wall(x - n, y) || wall(x + n, y));
      const shade = Math.min(below <= tileSize / 4 ? 0.7 : below <= tileSize / 2 ? 0.85 : 1, beside ? 0.8 : 1);
      if (shade === 1) continue;
      for (let channel = 0; channel < 3; channel++) data[(y * width + x) * 4 + channel] *= shade;
    }
  }
  return { width, height, data };
}

/**
 * Runs the tops of the outer side walls up the back wall to its top. The cutaway leaves side walls half a tile high
 * while the wall behind them rises full height, so its face would cover the start of their tops: the strip would
 * begin halfway down the room's edge, in the face's colour above it. Each strip is the walls' opaque pixels across the
 * middle of the first side wall cell south of a corner; it is copied up to the corner's top, below the wall's cap,
 * which is as thick as the strip is wide.
 */
export function withSideWallTops(walls: Pixels, grid: Grid, frame: InteriorFrame, tileSize: number): Pixels {
  const data = new Uint8ClampedArray(walls.data);
  const outside = (x: number, y: number) => !isWall(grid, x, y) && !isFloor(grid, x, y);
  const opaque = (column: number, row: number) => data[(row * walls.width + column) * 4 + 3] > 0;
  for (let y = 1; y < grid.depth; y++)
    for (let x = 0; x < grid.width; x++) {
      const corner = isWall(grid, x, y - 1) && outside(x, y - 2);
      const side = isWall(grid, x, y) && (outside(x - 1, y) || outside(x + 1, y));
      if (!corner || !side) continue;
      const middle = (y + frame.margin) * tileSize + Math.floor(tileSize / 2);
      const strip = Array.from({ length: tileSize }, (_, n) => x * tileSize + n).filter((column) => opaque(column, middle));
      for (const column of strip) {
        let cap = 0;
        while (cap < middle && !opaque(column, cap)) cap++;
        const from = (middle * walls.width + column) * 4;
        for (let row = cap + strip.length; row < middle; row++)
          data.copyWithin((row * walls.width + column) * 4, from, from + 4);
      }
    }
  return { width: walls.width, height: walls.height, data };
}

/** How the bake grounds furniture: a drop shadow of each object's shape, and a darker line just under it. */
export interface PropShadowLook {
  propShadowColor: string;
  propShadowOpacity: number;
  propShadowX: number;
  propShadowY: number;
  propContactOpacity: number;
}

/** A standing object's shape: its art's pixels in map pixels, with its top-left at `x`, `y`. */
export interface PropShape {
  x: number;
  y: number;
  mask: Pixels;
}

/** How far, in pixels, above an object's foot a column of its art may end and still touch the floor. */
const GROUND_REACH = 3;

/**
 * Grounds standing objects on the floor, even where light would not: where an object touches the floor, its shape,
 * offset by the kit's shadow offset, darkens the floor towards the shadow colour, and the floor just under each opaque
 * pixel of its shape darkens more. It touches the floor in the columns of its art that reach down to its foot, so what
 * overhangs, such as a plant's leaves over its pot, casts nothing. Where shadows overlap, the floor darkens once; nothing gets lighter, such as the black round the rooms.
 */
export function withPropShadows(floor: Pixels, shapes: PropShape[], look: PropShadowLook): Pixels {
  const data = new Uint8ClampedArray(floor.data);
  const strength = new Float32Array(floor.width * floor.height);
  const cast = (x: number, y: number, opacity: number) => {
    if (x < 0 || y < 0 || x >= floor.width || y >= floor.height) return;
    strength[y * floor.width + x] = Math.max(strength[y * floor.width + x], opacity);
  };
  for (const { x, y, mask } of shapes) {
    const opaque = (mx: number, my: number) => mask.data[(my * mask.width + mx) * 4 + 3] > 0;
    // The lowest drawn pixel of each column; only the columns reaching down to the object's foot touch the floor.
    const lowest = Array.from({ length: mask.width }, (_, mx) => {
      let my = mask.height - 1;
      while (my >= 0 && !opaque(mx, my)) my--;
      return my;
    });
    const foot = Math.max(...lowest);
    for (let mx = 0; mx < mask.width; mx++) {
      if (lowest[mx] < 0 || foot - lowest[mx] > GROUND_REACH) continue;
      for (let my = 0; my <= lowest[mx]; my++) {
        if (!opaque(mx, my)) continue;
        cast(x + mx + look.propShadowX, y + my + look.propShadowY, look.propShadowOpacity);
        cast(x + mx, y + my + 1, look.propContactOpacity);
      }
    }
  }
  const shadow = rgb(look.propShadowColor);
  for (let pixel = 0; pixel < strength.length; pixel++) {
    if (!strength[pixel]) continue;
    for (let channel = 0; channel < 3; channel++)
      data[pixel * 4 + channel] = Math.min(data[pixel * 4 + channel],
        Math.round(data[pixel * 4 + channel] + (shadow[channel] - data[pixel * 4 + channel]) * strength[pixel]));
  }
  return { width: floor.width, height: floor.height, data };
}

/**
 * Inks the floor where it meets the walls, as the exterior is inked round its silhouette: each visible floor pixel
 * beside a drawn wall pixel takes the kit's outline colour, with a little of the wall's colour mixed in.
 */
export function withWallOutline(floor: Pixels, walls: Pixels, grade: { outlineColor: string; shadeEdgeMix: number }): Pixels {
  const data = new Uint8ClampedArray(floor.data);
  const { width, height } = floor;
  const ink = rgb(grade.outlineColor);
  const wall = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && walls.data[(y * width + x) * 4 + 3] > 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (wall(x, y) || !data[(y * width + x) * 4 + 3]) continue;
      const beside = [[x, y - 1], [x - 1, y], [x + 1, y], [x, y + 1]].find(([nx, ny]) => wall(nx, ny));
      if (!beside) continue;
      const from = (beside[1] * width + beside[0]) * 4;
      for (let channel = 0; channel < 3; channel++)
        data[(y * width + x) * 4 + channel] = ink[channel] + walls.data[from + channel] * grade.shadeEdgeMix;
    }
  return { width, height, data };
}

/**
 * Lays the stairs over `walls`, drawn without them: each pixel of `drawn`, the walls drawn with the stairs, that shows
 * the stairs as `stairs`, drawn alone, has them. So passes that copy wall pixels, such as {@link withSideWallTops},
 * run on the walls alone and never copy the stairs.
 */
export function withStairsShown(walls: Pixels, drawn: Pixels, stairs: Pixels): Pixels {
  const data = new Uint8ClampedArray(walls.data);
  for (let at = 0; at < data.length; at += 4)
    if (stairs.data[at + 3] && [0, 1, 2, 3].every((channel) => drawn.data[at + channel] === stairs.data[at + channel]))
      data.set(stairs.data.subarray(at, at + 4), at);
  return { width: walls.width, height: walls.height, data };
}

/**
 * Sets the stairs off the wall they climb: the wall pixels touching the stairs take the outline colour, and a band of
 * `sidePixels` beside them is shaded, as the exterior shades beside what stands proud of a wall.
 */
export function withStairEdges(walls: Pixels, stairs: Pixels, outlineColor: string, sidePixels: number): Pixels {
  const data = new Uint8ClampedArray(walls.data);
  const { width, height } = walls;
  const ink = rgb(outlineColor);
  const stair = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && stairs.data[(y * width + x) * 4 + 3] > 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (!data[at + 3] || stair(x, y)) continue;
      if (stair(x - 1, y) || stair(x + 1, y) || stair(x, y - 1) || stair(x, y + 1)) data.set(ink, at);
      else if (Array.from({ length: sidePixels }, (_, n) => n + 2).some((n) => stair(x - n, y) || stair(x + n, y)))
        for (let channel = 0; channel < 3; channel++) data[at + channel] *= 0.8;
    }
  return { width, height, data };
}

/**
 * Leaves the dark below each cut outer south wall, as a cutaway drawn by hand does: the wall's outside face, and the
 * floor and slab edge under it, are cleared from its top down to the map's bottom. Door gaps, which have no top, keep
 * their floor.
 */
export function withoutSouthFaces(
  [floor, walls]: [Pixels, Pixels], grid: Grid, frame: InteriorFrame, tileSize: number, cutHeight: number,
): [Pixels, Pixels] {
  const layers = [floor, walls].map((image) => new Uint8ClampedArray(image.data));
  const { width } = walls;
  const opaque = (column: number, row: number) => layers[1][(row * width + column) * 4 + 3] > 0;
  for (let y = 0; y < grid.depth; y++)
    for (let x = 0; x < grid.width; x++) {
      if (!isWall(grid, x, y) || isWall(grid, x, y + 1) || isFloor(grid, x, y + 1)) continue;
      const from = Math.round((y + 1 + frame.margin - cutHeight) * tileSize);
      const to = walls.height;
      if (from <= 0 || from >= to) continue;
      for (let column = x * tileSize; column < (x + 1) * tileSize; column++) {
        if (!opaque(column, from - 1)) continue;
        for (let row = from; row < to; row++)
          for (const data of layers) data[(row * width + column) * 4 + 3] = 0;
      }
    }
  return [{ width, height: walls.height, data: layers[0] }, { width, height: walls.height, data: layers[1] }];
}

/**
 * Opens each door between rooms in a wall running north–south: the cut wall south of the door rises into the
 * doorway's tile, as the camera sees it, and would leave only a sliver of its floor. Its top is cleared there, from the
 * door's south edge up to the first row with no wall in the door's columns, so the doorway shows a whole tile of floor
 * and the wall top south of it starts at the door's south edge.
 */
export function withInnerDoorways(
  walls: Pixels, tops: Uint8Array, doors: readonly { x: number; y: number }[], grid: Grid, frame: InteriorFrame,
  tileSize: number,
): [Pixels, Uint8Array] {
  const data = new Uint8ClampedArray(walls.data);
  const opened = new Uint8Array(tops);
  for (const { x, y } of doors) {
    const between = isWall(grid, x, y + 1) && isFloor(grid, x - 1, y + 1) && isFloor(grid, x + 1, y + 1);
    if (!between) continue;
    const columns = Array.from({ length: tileSize }, (_, n) => x * tileSize + n);
    const opaque = (row: number) => columns.some((column) => data[(row * walls.width + column) * 4 + 3] > 0);
    for (let row = (y + 1 + frame.margin) * tileSize - 1; row >= (y + frame.margin) * tileSize && opaque(row); row--)
      for (const column of columns) {
        data[(row * walls.width + column) * 4 + 3] = 0;
        opened[row * walls.width + column] = 0;
      }
  }
  return [{ width: walls.width, height: walls.height, data }, opened];
}

/** How dark the floor of a door's notch gets at its bottom, reached in this many steps. */
const EXIT_SHADOW = 0.6;
const EXIT_SHADOW_STEPS = 4;

/**
 * Wraps each door in an outer south wall in a notch, as a hand-drawn cutaway does: the wall top runs down both sides
 * of the doorway, as thick as the wall top beside it, and closes a tile below the plan's edge. The notch is
 * added to the walls and to `tops`, so the border, shadows and outline treat it as wall. The wall top beside the
 * doorway is closed up to the door's cell, and the notch's floor fades into shadow towards its bottom.
 */
export function withDoorNotches(
  [floor, walls]: [Pixels, Pixels], tops: Uint8Array, grid: Grid, frame: InteriorFrame, tileSize: number,
  cutHeight: number,
): [Pixels, Pixels, Uint8Array] {
  const { width, height } = walls;
  const ground = new Uint8ClampedArray(floor.data);
  const upright = new Uint8ClampedArray(walls.data);
  const notched = new Uint8Array(tops);
  const opaque = (column: number, row: number) => upright[(row * width + column) * 4 + 3] > 0;
  const wall = (column: number, row: number) => {
    if (column < 0 || column >= width || row < 0 || row >= height) return;
    upright.set([0, 0, 0, 255], (row * width + column) * 4);
    notched[row * width + column] = 1;
  };
  for (let y = 0; y < grid.depth; y++)
    for (let x = 0; x < grid.width; x++) {
      // A door is a floor cell on the plan's south edge, or a wall cell whose top has a gap.
      if (isWall(grid, x, y + 1) || isFloor(grid, x, y + 1) || (!isWall(grid, x, y) && !isFloor(grid, x, y))) continue;
      const from = Math.round((y + 1 + frame.margin - cutHeight) * tileSize);
      const [left, right] = [x * tileSize, (x + 1) * tileSize];
      if (from <= 0 || from >= height || (isWall(grid, x, y) && opaque(left + tileSize / 2, from - 1))) continue;
      // The wall top's thickness at the nearest column of it within a tile west or east of the doorway; the doorway's
      // own surround may stand right beside it.
      const beside = Array.from({ length: tileSize }, (_, n) => [left - 1 - n, right + n]).flat()
        .find((column) => column >= 0 && column < width && tops[(from - 1) * width + column]);
      let thickness = 0;
      while (beside !== undefined && from - 1 - thickness >= 0 && tops[(from - 1 - thickness) * width + beside]) thickness++;
      if (!thickness) continue;
      // The notch reaches a tile below the plan's edge, into the frame's bottom row; its floor there repeats the
      // doorway's floor a tile up.
      const edge = (y + 1 + frame.margin) * tileSize;
      const end = Math.min(height, edge + tileSize);
      for (let row = edge; row < end; row++)
        ground.copyWithin((row * width + left) * 4, ((row - tileSize) * width + left) * 4, ((row - tileSize) * width + right) * 4);
      // Towards the bottom the floor fades into shadow, so the notch reads as the way out.
      const floorEnd = end - thickness;
      for (let row = from; row < floorEnd; row++) {
        const light = 1 - EXIT_SHADOW * Math.ceil(((row - from + 1) / (floorEnd - from)) * EXIT_SHADOW_STEPS) / EXIT_SHADOW_STEPS;
        for (let column = left; column < right; column++)
          for (let channel = 0; channel < 3; channel++) ground[(row * width + column) * 4 + channel] *= light;
      }
      // The wall top beside the doorway runs on to the door's cell, so the notch's sides continue it straight.
      for (let row = from - thickness; row < from; row++)
        for (const [start, step] of [[left - 1, -1], [right, 1]]) {
          for (let column = start; column >= 0 && column < width && Math.abs(column - start) < tileSize / 2 &&
            !tops[row * width + column]; column += step) wall(column, row);
        }
      for (let row = from; row < end; row++)
        for (let n = 1; n <= thickness; n++) {
          wall(left - n, row);
          wall(right - 1 + n, row);
        }
      for (let row = Math.max(from, end - thickness); row < end; row++)
        for (let column = left - thickness; column < right + thickness; column++) wall(column, row);
    }
  return [{ width, height, data: ground }, { width, height, data: upright }, notched];
}

/**
 * The wall tops in a render coloured by facing (each channel half of the normal's axis plus a half): pixels that face
 * up, in runs of at least four pixels down a column, so the thin tops of trim standing proud of a wall do not count.
 */
export function wallTops(facing: Pixels): Uint8Array {
  const { width, height, data } = facing;
  const up = (x: number, y: number) => data[(y * width + x) * 4 + 3] > 0 && data[(y * width + x) * 4 + 1] >= 230;
  const tops = new Uint8Array(width * height);
  for (let x = 0; x < width; x++)
    for (let y = 0; y < height;) {
      let end = y;
      while (end < height && up(x, end)) end++;
      if (end - y >= 4) for (let row = y; row < end; row++) tops[row * width + x] = 1;
      y = Math.max(end, y + 1);
    }
  return tops;
}

/** How the bake draws the wall tops: one border round the rooms. */
export interface WallBorder {
  borderColor: string;
  borderLineColor: string;
  borderOutlineColor: string;
}

/**
 * Draws the wall tops as one border round the rooms, each top a wooden beam with a line where it meets the room (floor
 * or a wall's face) and an outline where it meets the dark. Corners that stick out into the dark lose their corner
 * pixel, and corners round the room gain three, which rounds both.
 */
export function withWallBorder(floor: Pixels, walls: Pixels, tops: Uint8Array, look: WallBorder): [Pixels, Pixels] {
  const { width, height } = walls;
  const ground = new Uint8ClampedArray(floor.data);
  const upright = new Uint8ClampedArray(walls.data);
  const border = Uint8Array.from(tops);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  const top = (x: number, y: number) =>
    inside(x, y) && border[y * width + x] === 1 && upright[(y * width + x) * 4 + 3] > 0;
  const dark = (x: number, y: number) => !inside(x, y) ||
    (ground[(y * width + x) * 4 + 3] === 0 && upright[(y * width + x) * 4 + 3] === 0);
  // Inner corners, where the border turns round the room, are rounded: the room pixel in the corner and the one beside
  // it along each of the two tops join the border.
  const rounding = new Set<number>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (top(x, y) || dark(x, y)) continue;
      for (const dx of [-1, 1])
        for (const dy of [-1, 1])
          if (top(x + dx, y) && top(x, y + dy))
            for (const [cx, cy] of [[x, y], [x - dx, y], [x, y - dy]])
              if (!top(cx, cy) && !dark(cx, cy)) rounding.add(cy * width + cx);
    }
  for (const pixel of rounding) {
    border[pixel] = 1;
    upright[pixel * 4 + 3] = 255;
  }
  const corners: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (top(x, y) && (dark(x, y - 1) || dark(x, y + 1)) && (dark(x - 1, y) || dark(x + 1, y)))
        corners.push(y * width + x);
  for (const pixel of corners) ground[pixel * 4 + 3] = upright[pixel * 4 + 3] = 0;
  const [fill, line, outline] = [look.borderColor, look.borderLineColor, look.borderOutlineColor].map(rgb);
  const scale = (color: number[], amount: number) => color.map((value) => Math.min(255, Math.round(value * amount)));
  const [rim, highlight, grain] = [scale(fill, 0.59), scale(fill, 1.34), scale(fill, 1.12)];
  const sides = [[0, -1], [-1, 0], [1, 0], [0, 1]] as const;
  const hash = (a: number, b: number) => (Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) >>> 0;
  /** Grain streaks along a beam: broken runs of a lighter wood, `along` the beam and `across` it. */
  const streak = (along: number, across: number) => {
    const shifted = along + (hash(across, 7) % 6);
    return hash(across, Math.floor(shifted / 6)) % 3 === 0 && shifted % 6 < 4;
  };
  // Each top is drawn as a wooden beam lit from the south: a one-pixel outline against the dark and a one-pixel line
  // against the room; inside them a highlight on south-facing edges and on a side beam's room side, a dark rim on
  // north-facing edges and on a side beam's outer side; grained wood between, with a mitre where two beams meet.
  const colors: number[][] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!top(x, y)) continue;
      const edges = sides.map(([dx, dy]) => {
        let steps = 1;
        while (steps < 4 && top(x + dx * steps, y + dy * steps)) steps++;
        const ends = !top(x + dx * steps, y + dy * steps);
        const against = dark(x + dx * steps, y + dy * steps);
        return { steps: ends ? steps : 9, dark: against };
      });
      const [north, west, east, south] = edges;
      // A rounded inner corner touches the room only diagonally, and the line runs round it too.
      const room = (dx: number, dy: number) => !top(x + dx, y + dy) && !dark(x + dx, y + dy);
      const edge = edges.find(({ steps }) => steps === 1) ??
        ([[-1, -1], [1, -1], [-1, 1], [1, 1]].some(([dx, dy]) => room(dx, dy)) ? { dark: false } : undefined);
      const across = Math.min(north.steps, south.steps);
      const along = Math.min(west.steps, east.steps);
      // In a corner both are near; the nearer decides which beam the pixel belongs to, and a tie is the mitre.
      const horizontal = across < along;
      const color = edge ? (edge.dark ? outline : line)
        : across === along && across < 9 ? rim
          : horizontal && north.steps === 2 ? rim
            : horizontal && south.steps === 2 ? highlight
              : !horizontal && (west.steps === 2 || east.steps === 2) ? ((west.steps === 2 ? west : east).dark ? rim : highlight)
                : (horizontal ? streak(x, y) : streak(y, x)) ? grain : fill;
      colors[y * width + x] = color;
    }
  colors.forEach((color, pixel) => upright.set([...color, 255], pixel * 4));
  return [{ width, height, data: ground }, { width, height, data: upright }];
}

/** How the bake frames an interior's outer edge: a one-pixel outline, then a band fading into the walls. */
export interface OuterBound {
  boundOutline: string;
  boundColor: string;
  boundPixels: number;
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/**
 * Frames the building where it meets the dark: along every edge of what the floor and walls cover, against the empty
 * pixels the dark round it reaches or the map's border, a one-pixel outline and then a band of `boundPixels` that fades from the band colour into
 * the art. Each pixel changes on the layer that shows it, the walls over the floor.
 */
export function withOuterBound(floor: Pixels, walls: Pixels, bound: OuterBound): [Pixels, Pixels] {
  const { width, height } = floor;
  const layers = [floor, walls].map((image) => new Uint8ClampedArray(image.data));
  const [ground, upright] = layers;
  const covered = (pixel: number) => ground[pixel * 4 + 3] > 0 || upright[pixel * 4 + 3] > 0;
  const dark = outsidePixels(floor, walls);
  const reach = bound.boundPixels + 1;
  // Steps to the nearest empty pixel, counting diagonals, up to the band's reach; beyond the map's border is empty.
  const steps = new Int32Array(width * height).fill(reach + 1);
  const levels: number[][] = Array.from({ length: reach + 1 }, () => []);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const level = dark[pixel] ? 0 : !covered(pixel) ? -1
        : x === 0 || y === 0 || x === width - 1 || y === height - 1 ? 1 : -1;
      if (level < 0) continue;
      steps[pixel] = level;
      levels[level].push(pixel);
    }
  for (let level = 0; level < reach; level++)
    for (const pixel of levels[level]) {
      const x = pixel % width;
      const y = (pixel - x) / width;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const neighbour = ny * width + nx;
          if (steps[neighbour] <= level + 1 || !covered(neighbour)) continue;
          steps[neighbour] = level + 1;
          levels[level + 1].push(neighbour);
        }
    }
  const outline = rgb(bound.boundOutline);
  const band = rgb(bound.boundColor);
  for (let pixel = 0; pixel < steps.length; pixel++) {
    const distance = steps[pixel];
    if (distance < 1 || distance > reach) continue;
    const data = upright[pixel * 4 + 3] > 0 ? upright : ground;
    const art = (distance - 2) / bound.boundPixels;
    for (let channel = 0; channel < 3; channel++)
      data[pixel * 4 + channel] = distance === 1 ? outline[channel]
        : Math.round(band[channel] + (data[pixel * 4 + channel] - band[channel]) * art);
    data[pixel * 4 + 3] = 255;
  }
  return [{ width, height, data: ground }, { width, height, data: upright }];
}

/**
 * The empty pixels, in neither layer, that the dark round the building reaches from the map's border. Holes inside it,
 * such as an opening nothing fills, are not among them.
 */
function outsidePixels(floor: Pixels, walls: Pixels): Uint8Array {
  const { width, height } = floor;
  const empty = (pixel: number) => floor.data[pixel * 4 + 3] === 0 && walls.data[pixel * 4 + 3] === 0;
  const outside = new Uint8Array(width * height);
  const open: number[] = [];
  const reach = (pixel: number) => {
    if (outside[pixel] || !empty(pixel)) return;
    outside[pixel] = 1;
    open.push(pixel);
  };
  for (let x = 0; x < width; x++) [x, (height - 1) * width + x].forEach(reach);
  for (let y = 0; y < height; y++) [y * width, y * width + width - 1].forEach(reach);
  while (open.length) {
    const pixel = open.pop()!;
    const x = pixel % width;
    if (x > 0) reach(pixel - 1);
    if (x < width - 1) reach(pixel + 1);
    if (pixel >= width) reach(pixel - width);
    if (pixel < (height - 1) * width) reach(pixel + width);
  }
  return outside;
}

/** The daylight seen through a window in a back wall, from its top down, and its glazing bars. */
const DAYLIGHT = ['#8fb6c9', '#a7c8d6', '#c3dbe3'];

/**
 * Fills each window in a north wall with daylight: the hole the wall leaves for it, which shows nothing behind,
 * becomes bands of sky, lighter downwards, crossed by glazing bars in `barColor`.
 */
export function withDaylightWindows(
  walls: Pixels, floor: Pixels, windows: readonly { x: number; y: number }[], frame: InteriorFrame, tileSize: number,
  barColor: string,
): Pixels {
  const data = new Uint8ClampedArray(walls.data);
  const outside = outsidePixels(floor, walls);
  const hole = (pixel: number) => !outside[pixel] && floor.data[pixel * 4 + 3] === 0 && walls.data[pixel * 4 + 3] === 0;
  const [sky, bar] = [DAYLIGHT.map(rgb), rgb(barColor)];
  for (const { x, y } of windows) {
    const pixels: number[] = [];
    for (let row = 0; row < (y + 1 + frame.margin) * tileSize; row++)
      for (let column = x * tileSize; column < (x + 1) * tileSize; column++)
        if (hole(row * walls.width + column)) pixels.push(row * walls.width + column);
    if (!pixels.length) continue;
    const rows = pixels.map((pixel) => Math.floor(pixel / walls.width));
    const columns = pixels.map((pixel) => pixel % walls.width);
    const [top, bottom] = [Math.min(...rows), Math.max(...rows)];
    const [left, right] = [Math.min(...columns), Math.max(...columns)];
    const [middleRow, middleColumn] = [Math.floor((top + bottom) / 2), Math.floor((left + right) / 2)];
    for (const pixel of pixels) {
      const [row, column] = [Math.floor(pixel / walls.width), pixel % walls.width];
      const band = Math.min(sky.length - 1, Math.floor((row - top) / (bottom - top + 1) * sky.length));
      data.set([...(row === middleRow || column === middleColumn ? bar : sky[band]), 255], pixel * 4);
    }
  }
  return { width: walls.width, height: walls.height, data };
}

/** How dark the flight in a stair opening gets at the opening's south edge, reached in this many steps. */
const STAIRWELL_SHADOW = 0.7;
const STAIRWELL_SHADOW_STEPS = 4;

/**
 * Shows the flight from the floor below in the opening it rises into: where the floor has its hole over the cells of
 * `opening`, the pixels of `below`, the flight drawn alone, fill it, darkening in steps towards the opening's south
 * edge as the steps fall away. The opening's pixels along the floor round it take `rimColor`.
 */
export function withStairwell(
  floor: Pixels, walls: Pixels, below: Pixels, opening: readonly { x: number; y: number }[], frame: InteriorFrame,
  tileSize: number, rimColor: string,
): Pixels {
  const data = new Uint8ClampedArray(floor.data);
  if (!opening.length) return { width: floor.width, height: floor.height, data };
  const outside = outsidePixels(floor, walls);
  const { width, height } = floor;
  const from = (Math.min(...opening.map(({ y }) => y)) + frame.margin) * tileSize;
  const to = (Math.max(...opening.map(({ y }) => y)) + 1 + frame.margin) * tileSize;
  const hole = (column: number, row: number) => row >= from && row < to && column >= 0 && column < width &&
    !outside[row * width + column] && !floor.data[(row * width + column) * 4 + 3];
  const rim = rgb(rimColor);
  for (let row = Math.max(0, from); row < Math.min(height, to); row++)
    for (let column = 0; column < width; column++) {
      const at = (row * width + column) * 4;
      if (!hole(column, row) || !below.data[at + 3]) continue;
      const edge = [[column - 1, row], [column + 1, row], [column, row - 1], [column, row + 1]]
        .some(([x, y]) => y >= 0 && y < height && x >= 0 && x < width && floor.data[(y * width + x) * 4 + 3] > 0);
      const shade = STAIRWELL_SHADOW * Math.floor((row - from) / (to - from) * STAIRWELL_SHADOW_STEPS) / STAIRWELL_SHADOW_STEPS;
      data.set(edge ? rim : [0, 1, 2].map((channel) => Math.round(below.data[at + channel] * (1 - shade))), at);
      data[at + 3] = 255;
    }
  return { width, height, data };
}

/**
 * The floor laid over black, so whatever is neither floor nor wall reads as darkness round the rooms: outside the
 * walls, and in the corners a footprint leaves out.
 */
export function overVoid(image: Pixels): Pixels {
  const data = new Uint8ClampedArray(image.data);
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3] / 255;
    for (let channel = 0; channel < 3; channel++) data[at + channel] = Math.round(data[at + channel] * alpha);
    data[at + 3] = 255;
  }
  return { width: image.width, height: image.height, data };
}

/** One step of drawing a furnished floor: a tile of its walls, or one of its placed objects. */
export type InteriorDrawStep = { wall: { column: number; row: number } } | { object: number };

/**
 * The order to draw a furnished floor's walls and objects over its floor, as the game sorts them: rugs first, then
 * wall tiles and standing objects from north to south by the row they stand on, a wall before an object on the same
 * row, then what stands on other objects. `bottom` gives the rows from an object's origin to the end of its footprint.
 */
export function interiorDrawOrder(
  walls: Pick<BakedImage, 'image' | 'pivot'>,
  placed: Pick<PlacedObject, 'objectId' | 'y' | 'on' | 'under'>[],
  bottom: (objectId: string) => number,
  frame: InteriorFrame,
  tileSize: number,
): InteriorDrawStep[] {
  const { image, pivot } = walls;
  const sorted: { row: number; wall: boolean; step: InteriorDrawStep }[] = [];
  for (let row = 0; row < frame.height; row++)
    for (let column = 0; column < frame.width; column++) {
      let drawn = false;
      for (let y = 0; y < tileSize && !drawn; y++)
        for (let x = 0; x < tileSize && !drawn; x++)
          drawn = image.data[(((row * tileSize + y) * image.width) + column * tileSize + x) * 4 + 3] > 0;
      if (drawn) sorted.push({ row: row + (pivot?.(column, row) ?? 1) - 1, wall: true, step: { wall: { column, row } } });
    }
  placed.forEach(({ objectId, y, on, under }, index) => {
    if (!on && !under) sorted.push({ row: y + frame.margin + bottom(objectId) - 1, wall: false, step: { object: index } });
  });
  sorted.sort((a, b) => a.row - b.row || Number(b.wall) - Number(a.wall));
  const only = (kind: 'on' | 'under') =>
    placed.flatMap((object, index) => (object[kind] ? [{ object: index }] : []));
  return [...only('under'), ...sorted.map(({ step }) => step), ...only('on')];
}

/** One rendered layer of one floor, the size of the map at the project's tile size. */
export interface BakedImage {
  floor: string;
  part: 'floor' | 'walls';
  image: Pixels;
  /** The tile's pivot rows, for the walls. */
  pivot?: (column: number, row: number) => number | undefined;
}

const SHEET_COLUMNS = 16;

/**
 * Cuts the rendered layers into tiles and stores each distinct tile once. Fully transparent tiles are left empty.
 * Returns the tile sheet, the tile definitions that carry a pivot, and each layer's tile indices by row.
 */
export function sliceInteriorTiles(images: Pick<BakedImage, 'image' | 'pivot'>[], tileSize: number) {
  const tiles: Uint8ClampedArray<ArrayBuffer>[] = [];
  const definitions: Record<number, TileDefinition> = {};
  const known = new Map<string, number>();
  const layers = images.map(({ image, pivot }) => {
    const columns = image.width / tileSize;
    const rows = image.height / tileSize;
    if (!Number.isInteger(columns) || !Number.isInteger(rows))
      throw new Error(`A baked layer of ${image.width} × ${image.height} pixels does not fit whole tiles.`);
    return Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_, column) => {
      const tile = new Uint8ClampedArray(tileSize * tileSize * 4);
      for (let y = 0; y < tileSize; y++) {
        const start = ((row * tileSize + y) * image.width + column * tileSize) * 4;
        tile.set(image.data.subarray(start, start + tileSize * 4), y * tileSize * 4);
      }
      if (!tile.some((value, index) => index % 4 === 3 && value > 0)) return null;
      const pivotY = pivot?.(column, row);
      const key = `${pivotY ?? ''}:${String.fromCharCode(...tile)}`;
      let index = known.get(key);
      if (index === undefined) {
        index = tiles.length;
        tiles.push(tile);
        known.set(key, index);
        if (pivotY !== undefined) definitions[index] = { pivotY };
      }
      return index;
    }));
  });
  const columns = Math.min(SHEET_COLUMNS, Math.max(1, tiles.length));
  const sheetRows = Math.max(1, Math.ceil(tiles.length / columns));
  const sheet: Pixels = {
    width: columns * tileSize,
    height: sheetRows * tileSize,
    data: new Uint8ClampedArray(columns * tileSize * sheetRows * tileSize * 4),
  };
  tiles.forEach((tile, index) => {
    const left = (index % columns) * tileSize;
    const top = Math.floor(index / columns) * tileSize;
    for (let y = 0; y < tileSize; y++)
      sheet.data.set(tile.subarray(y * tileSize * 4, (y + 1) * tileSize * 4), ((top + y) * sheet.width + left) * 4);
  });
  return { sheet, columns, tileCount: tiles.length, definitions, layers };
}

/**
 * Solid rectangles over each floor's wall cells, one per run along a row, and over the cells its stairs cover past
 * their start, in map pixels. Doors between rooms stay open; doors out of the building or onto a court are open when
 * they lead somewhere, as `openDoors` lists.
 */
export function wallCollisions(
  building: Building, frame: InteriorFrame, tileSize: number, openDoors: readonly string[] = [],
): MapCollision[] {
  return building.floors.flatMap((_, index) => {
    const plan = floorPlan(building, index);
    const grid = buildGrid(plan);
    const floor = interiorFloorId(index);
    const solid = (x: number, y: number) => isWall(grid, x, y) && !plan.openings.some((opening) =>
      opening.kind === 'door' && opening.x === x && opening.y === y && (openDoors.includes(opening.id) ||
        !exteriorSide(grid, opening) && courtyardWallTurn(plan.courtyards, x, y) === undefined));
    const runs: MapCollision[] = [];
    for (let y = 0; y < grid.depth; y++)
      for (let x = 0; x < grid.width;) {
        if (!solid(x, y)) {
          x++;
          continue;
        }
        let end = x + 1;
        while (end < grid.width && solid(end, y)) end++;
        runs.push({
          id: `${BAKED}-${floor}-wall-${x}-${y}`,
          floor,
          shape: 'rectangle',
          position: [x * tileSize, (y + frame.margin) * tileSize],
          size: [(end - x) * tileSize, tileSize],
          tags: [BAKED],
        });
        x = end;
      }
    // The flight covers the cells behind the one it is walked onto from.
    const { stairsUp } = building.floors[index];
    const covered = stairsUp ? stairFlight(grid, stairsUp).run.slice(1) : [];
    if (covered.length)
      runs.push({
        id: `${BAKED}-${floor}-stairs`,
        floor,
        shape: 'rectangle',
        position: [stairsUp!.x * tileSize, (covered.at(-1)!.y + frame.margin) * tileSize],
        size: [tileSize, covered.length * tileSize],
        tags: [BAKED],
      });
    return runs;
  });
}

/** The triggers, arrival anchors and links of a map's ways in and out. */
export interface Passages {
  anchors: Anchor[];
  triggers: MapTrigger[];
  links: LocationLink[];
}

const STEP: Record<CompassSide, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };

/** Where a placed building stands: the map and the placement on its building layer. */
export interface Placement {
  map: Pick<GameMap, 'id'>;
  instance: BuildingInstance;
}

/** The prefix of the baked IDs a building's doors use on the map it stands on. */
const outsidePrefix = (building: Building) => `${BAKED}-${building.id.replace(/[^a-z0-9_-]/gi, '_')}-`;

/**
 * The ways through a building. Inside: the stairs between floors and, for a placed building, a trigger on each door
 * out with an arrival anchor a tile inside it. Outside, on the map the building stands on: a trigger on each door
 * tile with an arrival anchor a tile out from it. `openDoors` lists the plan doors that lead out.
 */
export function buildingPassages(
  building: Building, frame: InteriorFrame, tileSize: number, mapId: string, placement?: Placement,
) {
  const inside: Passages = { anchors: [], triggers: [], links: [] };
  const outside: Passages = { anchors: [], triggers: [], links: [] };
  const tile = (x: number, y: number, rows = 1) => ({
    shape: 'rectangle' as const, position: [x * tileSize, y * tileSize] as [number, number],
    size: [tileSize, rows * tileSize] as [number, number],
  });
  const anchor = (id: string, name: string, x: number, y: number, facing: [number, number], floor?: string): Anchor => ({
    id, name, position: [(x + 0.5) * tileSize, (y + 0.5) * tileSize], facing, tags: [BAKED], ...(floor && { floor }),
  });
  const pass = (passages: Passages, id: string, label: string, trigger: ReturnType<typeof tile>, target: string,
    targetAnchorId: string, floor?: string) => {
    passages.triggers.push({ id, label, type: 'locationLinkTrigger', ...trigger, tags: [BAKED], ...(floor && { floor }) });
    passages.links.push({ id, label, linkType: 'open', triggerId: id, targetMapId: target, targetAnchorId, tags: [BAKED] });
  };

  const openDoors: string[] = [];
  const massing = building.massing!;
  if (placement) {
    const ground = interiorFloorId(0);
    const prefix = outsidePrefix(building);
    for (const door of [massing.entrance, ...(massing.doors ?? [])]) {
      const plan = building.floors[0].openings.find(({ id, kind }) => id === door.id && kind === 'door')!;
      const [dx, dy] = STEP[door.side];
      const doorX = placement.instance.x + door.x;
      const doorY = placement.instance.y + door.y;
      const arrival = `${BAKED}-door-${door.id}-arrival`;
      const out = `${prefix}${door.id}-arrival`;
      inside.anchors.push(anchor(arrival, `Inside ${door.id}`, plan.x - dx, plan.y - dy + frame.margin, [0 - dx, 0 - dy], ground));
      pass(inside, `${BAKED}-door-${door.id}-exit`, `Out through ${door.id}`, tile(plan.x, plan.y + frame.margin),
        placement.map.id, out, ground);
      outside.anchors.push(anchor(out, `Outside ${building.name} ${door.id}`, doorX + dx, doorY + dy, [dx, dy]));
      pass(outside, `${prefix}${door.id}-entry`, `Into ${building.name}`, tile(doorX, doorY), mapId, arrival);
      openDoors.push(door.id);
    }
  }
  building.floors.forEach(({ stairsUp }, index) => {
    if (!stairsUp) return;
    const lower = interiorFloorId(index);
    const upper = interiorFloorId(index + 1);
    const { run } = stairFlight(buildGrid(floorPlan(building, index)), stairsUp);
    const top = run.at(-1)!;
    const landing = stairLanding(buildGrid(floorPlan(building, index + 1)), run);
    if (!landing) throw new Error(`The stairs on ${lower} have no landing upstairs.`);
    const landingId = `${BAKED}-stairs-${index}-landing`;
    const footId = `${BAKED}-stairs-${index}-foot`;
    inside.anchors.push(anchor(landingId, `Top of the stairs to ${upper}`, landing.cell.x, landing.cell.y + frame.margin,
      landing.facing, upper));
    inside.anchors.push(anchor(footId, `Foot of the stairs on ${lower}`, stairsUp.x, stairsUp.y + 1 + frame.margin, [0, 1], lower));
    pass(inside, `${BAKED}-stairs-${index}-up`, 'Stairs up', tile(stairsUp.x, stairsUp.y + frame.margin), mapId, landingId,
      lower);
    // Upstairs the flight is an opening in the floor; stepping into it goes down.
    pass(inside, `${BAKED}-stairs-${index}-down`, 'Stairs down', tile(top.x, top.y + frame.margin, run.length), mapId,
      footId, upper);
  });
  return { inside, outside: placement ? outside : undefined, openDoors };
}

/** The map a building stands on, with the building's previous baked doors replaced by `doors`. */
export function withBuildingDoors(map: GameMap, building: Building, doors: Passages): GameMap {
  const prefix = outsidePrefix(building);
  const mine = ({ id }: { id: string }) => id.startsWith(prefix);
  const spatial = map.spatialPrimitives;
  return {
    ...map,
    spatialPrimitives: {
      ...spatial,
      anchors: [...(spatial?.anchors ?? []).filter((entry) => !mine(entry)), ...doors.anchors],
      triggers: [...(spatial?.triggers ?? []).filter((entry) => !mine(entry)), ...doors.triggers],
    },
    locationLinks: [...(map.locationLinks ?? []).filter((entry) => !mine(entry)), ...doors.links],
  };
}

/** Crops or pads a tile grid to a new size; new cells are empty. */
function resized<T>(rows: (T | null)[][], width: number, height: number) {
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => rows[y]?.[x] ?? null));
}

/**
 * The interior map after a bake: one floor per building floor, the baked floor and walls layers of each, and the
 * baked wall collisions. Hand-made layers and content of an existing map stay; floors keep the names given them.
 */
export function bakeInteriorMap({
  building,
  existing,
  frame,
  tilesetId,
  layers,
  collisions,
  passages,
  props = [],
}: {
  building: Building;
  existing?: GameMap;
  frame: InteriorFrame;
  tilesetId: string;
  layers: { floor: string; part: 'floor' | 'walls'; data: (number | null)[][] }[];
  collisions: MapCollision[];
  passages: Passages;
  /** Each furnished floor's objects, standing on the floor and on other objects, and its rug tiles. */
  props?: { floor: string; standing: MapObjectInstance[]; on: MapObjectInstance[]; rugs: RugTile[] }[];
}): GameMap {
  const floors: MapFloor[] = building.floors.map((_, index) => {
    const id = interiorFloorId(index);
    return { id, name: existing?.floors?.find((floor) => floor.id === id)?.name ?? floorName(index) };
  });
  const refs = existing ? existing.tilesetRefs.filter((ref) => ref !== tilesetId) : [];
  const rugRefs = props.flatMap(({ rugs }) => rugs.map((rug) => rug.tilesetId));
  const tilesetRefs = [...new Set([tilesetId, ...refs, ...rugRefs])];
  const shift = (encoded: number | null) => {
    if (encoded === null) return null;
    const ref = existing!.tilesetRefs[encoded >> 16];
    return (tilesetRefs.indexOf(ref) << 16) | (encoded & 0xffff);
  };
  const handLayers = (existing?.layers ?? [])
    .filter((layer) => !layer.id.startsWith(`${BAKED}-`))
    .map((layer): Layer => ({
      ...layer,
      ...(layer.data && { data: resized(layer.data, frame.width, frame.height).map((row) => row.map(shift)) }),
      ...(layer.terrainData && { terrainData: resized(layer.terrainData, frame.width, frame.height) }),
    }));
  // Rugs lie on a floor's floor layer, under its walls, everything standing and the player.
  const tileLayers = layers.flatMap((layer) => {
    const rugs = layer.part === 'floor' ? props.find(({ floor }) => floor === layer.floor)?.rugs ?? [] : [];
    if (!rugs.length) return [layer];
    const data = Array.from({ length: frame.height }, () => Array<number | null>(frame.width).fill(null));
    for (const { x, y, tilesetId: ref, tileIndex } of rugs) data[y][x] = (tilesetRefs.indexOf(ref) << 16) | tileIndex;
    return [layer, { floor: layer.floor, part: 'rugs' as const, data }];
  });
  const baked = tileLayers.map(({ floor, part, data }, index): Layer => ({
    id: bakedLayerId(floor, part),
    name: `${floors.find(({ id }) => id === floor)!.name} ${part}`,
    kind: 'visual',
    visible: true,
    locked: false,
    opacity: 1,
    zOrder: index,
    sortingLayer: 'ground',
    ...(part === 'floor' && { floorSurface: true }),
    floor,
    data,
  }));
  // Furniture stands on the floor and sorts with the walls and the player. What stands on furniture is drawn over it.
  for (const { floor, standing, on } of props)
    for (const [part, label, instances] of [['props', 'props', standing], ['props-on', 'props on top', on]] as const)
      if (instances.length) baked.push({
        id: bakedLayerId(floor, part),
        name: `${floors.find(({ id }) => id === floor)!.name} ${label}`,
        kind: 'object',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: baked.length,
        sortingLayer: 'ground',
        floor,
        objectInstances: [...instances],
      });
  const spatial = existing?.spatialPrimitives;
  return {
    ...existing,
    id: existing?.id ?? interiorMapId(building),
    name: existing?.name ?? `${building.name} interior`,
    version: existing?.version ?? 1,
    width: frame.width,
    height: frame.height,
    baseTilesetId: tilesetId,
    tilesetRefs,
    floors,
    layers: [
      ...baked,
      ...handLayers.map((layer, index) => ({ ...layer, zOrder: baked.length + index })),
    ],
    entities: existing?.entities ?? [],
    spatialPrimitives: {
      ...spatial,
      collisions: [...(spatial?.collisions ?? []).filter(({ tags }) => !tags?.includes(BAKED)), ...collisions],
      anchors: [...(spatial?.anchors ?? []).filter(({ tags }) => !tags.includes(BAKED)), ...passages.anchors],
      triggers: [...(spatial?.triggers ?? []).filter(({ tags }) => !tags?.includes(BAKED)), ...passages.triggers],
    },
    locationLinks: [...(existing?.locationLinks ?? []).filter(({ tags }) => !tags?.includes(BAKED)), ...passages.links],
    metadata: { ...existing?.metadata, locationType: 'Indoor' },
  };
}

/** The tileset of a building's baked interior, over the sheet saved at `spriteSheet`. */
export function interiorTileset(
  building: Building,
  spriteSheet: string,
  { columns, tileCount, definitions }: Pick<ReturnType<typeof sliceInteriorTiles>, 'columns' | 'tileCount' | 'definitions'>,
): Tileset {
  const tiles: Record<number, TileDefinition> = {};
  for (let index = 0; index < tileCount; index++)
    tiles[index] = { spriteIndex: index, collision: { type: 'none' }, ...definitions[index] };
  return {
    version: 1,
    id: interiorTilesetId(building),
    name: `${building.name} interior`,
    spriteSheet,
    columns,
    tileCount,
    tiles,
  };
}
