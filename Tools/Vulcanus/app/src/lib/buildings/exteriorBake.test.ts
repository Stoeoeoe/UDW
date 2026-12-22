import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_LIGHT, type GameLight } from '../gameLight';
import {
  CAMERA_DISTANCE,
  gameLit,
  heightImage,
  normalImage,
  outlineFaces,
  pixelDistances,
  screenUv,
  standingExtent,
  standingHeights,
  type BakeView,
} from './exteriorBake';

// Four pixels across and two down, a quarter tile each, the top-left corner at screen (1, 2).
const view: BakeView = { left: 1, top: 2, pixel: 0.25, width: 4, height: 2 };

describe('screenUv', () => {
  it('maps a point to its pixel on the image, from the top left', () => {
    // Up the screen is height less southing: (2, 1.5, -0.5) is 2 up, the image's top edge.
    expect(screenUv(view, 2, 1.5, -0.5)).toEqual([1, 0]);
    expect(screenUv(view, 1, 1.5, 0)).toEqual([0, 1]);
  });
});

describe('outlineFaces', () => {
  it('lays a face for an inked pixel beside the surface, at that surface pixel\'s distance', () => {
    // The surface is the left pixel of the top row; the silhouette ink drew the pixel to its right.
    const surface = new Uint8ClampedArray([1, 0, 0, 0, 0, 0, 0, 0]);
    const inked = new Uint8ClampedArray([1, 1, 0, 0, 0, 0, 0, 0]);
    const depth = new Float32Array(8).fill(CAMERA_DISTANCE - 3);
    const faces = outlineFaces(view, surface, inked, depth);
    expect(faces).toHaveLength(18);
    for (let vertex = 0; vertex < 6; vertex++) {
      const [x, y, z] = faces.slice(3 * vertex, 3 * vertex + 3);
      // On the pixel's square of the screen, at the surface's distance (height and southing sum to 3).
      expect(x).toBeGreaterThanOrEqual(1.25);
      expect(x).toBeLessThanOrEqual(1.5);
      expect(y - z).toBeGreaterThanOrEqual(1.75 - 1e-6);
      expect(y - z).toBeLessThanOrEqual(2 + 1e-6);
      expect(y + z).toBeCloseTo(3);
    }
  });

  it('lays none for pixels away from the surface or not inked', () => {
    const surface = new Uint8ClampedArray([1, 0, 0, 0, 0, 0, 0, 0]);
    const inked = new Uint8ClampedArray([1, 0, 0, 1, 0, 0, 0, 0]);
    expect(outlineFaces(view, surface, inked, new Float32Array(8))).toHaveLength(0);
  });
});

describe('normalImage', () => {
  it('writes each shown pixel\'s normal as east, north and up', () => {
    // A south-facing wall (scene +z) and an outline pixel with no surface.
    const normal = new Float32Array([0, 0, 1, 0, 0, 0]);
    const image = normalImage(normal, new Uint8ClampedArray([1, 1]), 2, 1);
    expect([...image.slice(0, 4)]).toEqual([128, 0, 128, 255]);
    // The outline faces the camera: south and up.
    expect([...image.slice(4, 8)]).toEqual([128, 37, 218, 255]);
  });

  it('leaves pixels that show nothing clear', () => {
    expect([...normalImage(new Float32Array(3), new Uint8ClampedArray([0]), 1, 1)]).toEqual([0, 0, 0, 0]);
  });
});

describe('heightImage', () => {
  it('stores top heights in 256ths and bottoms in eighths of a tile where something stands', () => {
    const top = new Float32Array([2.5, NaN, 1, 0]);
    const bottom = new Float32Array([2, NaN, 0, NaN]);
    const image = heightImage(top, bottom, 2, 2);
    // 2.5 tiles are 640 steps: 2 * 256 + 128; a bottom of 2 tiles is 16 eighths.
    expect([...image.slice(0, 4)]).toEqual([2, 128, 16, 255]);
    expect(image[4 + 3]).toBe(0);
    expect([...image.slice(8, 12)]).toEqual([1, 0, 0, 255]);
    expect(image[12 + 3]).toBe(0);
  });
});

describe('standingHeights', () => {
  // A level square at the given height over the tile at (0, 0), whose north edge lies a tile north of the origin,
  // where the area's corner lies.
  const corner = { x: 0, z: -1 };
  const square = (at: number, x0 = 0, x1 = 1) => new Float32Array([
    x0, at, -1, x1, at, 0, x1, at, -1,
    x0, at, -1, x0, at, 0, x1, at, 0,
  ]);
  const texel = (heights: { top: Float32Array; bottom: Float32Array }, index: number) =>
    [heights.top[index], heights.bottom[index]];

  it('stands a roof over its own walls, and other pieces, on the ground', () => {
    const walled = standingHeights([{ positions: square(3), roof: true }], 2, 2, 2, corner, [{ x: 0, y: 0, top: 3 }]);
    expect(texel(walled, 0)).toEqual([3, 0]);
    const column = standingHeights([{ positions: square(2), roof: false }], 2, 2, 2, corner, []);
    expect(texel(column, 3)).toEqual([2, 0]);
  });

  it('makes a thin sheet of an eave over open ground or over a lower roof', () => {
    const open = standingHeights([{ positions: square(3), roof: true }], 2, 2, 2, corner, []);
    expect(texel(open, 0)).toEqual([3, 2.875]);
    const over = standingHeights([{ positions: square(5), roof: true }, { positions: square(2), roof: true }],
      2, 2, 2, corner, [{ x: 0, y: 0, top: 5 }]);
    expect(texel(over, 0)).toEqual([5, 4.875]);
    // The lower block's roof is cut away under the eave, but the eave stands above the tile's own ridge.
    const taller = standingHeights([{ positions: square(5), roof: true }], 2, 2, 2, corner, [{ x: 0, y: 0, top: 2 }]);
    expect(texel(taller, 0)).toEqual([5, 4.875]);
  });

  it('reaches down through surfaces close under each other', () => {
    const box = standingHeights([{ positions: square(3), roof: true }, { positions: square(2.75), roof: true }],
      2, 2, 2, corner, []);
    expect(texel(box, 0)).toEqual([3, 2.75]);
  });

  it('counts texels and walled tiles from the corner', () => {
    // The square over the tile at (1, 0) lies in the second tile of an area starting a tile further west.
    const shifted = standingHeights([{ positions: square(3, 1, 2), roof: true }], 4, 2, 2, { x: 0, z: -1 },
      [{ x: 1, y: 0, top: 3 }]);
    expect(texel(shifted, 2)).toEqual([3, 0]);
    expect(texel(shifted, 0)).toEqual([NaN, NaN]);
  });

  it('leaves texels that nothing crosses empty', () => {
    const half = standingHeights([{ positions: square(3, 0, 0.5), roof: false }], 2, 2, 2, corner, []);
    expect(texel(half, 0)).toEqual([3, 0]);
    expect(texel(half, 1)).toEqual([NaN, NaN]);
  });
});

describe('pixelDistances', () => {
  it('gives surface pixels their own distance and inked pixels beside them that of a neighbour', () => {
    // The surface is the left pixel of the top row and the one below it; ink drew the pixel to the right of each.
    const surface = new Uint8ClampedArray([1, 0, 0, 0, 1, 0, 0, 0]);
    const inked = new Uint8ClampedArray([1, 1, 0, 1, 1, 1, 0, 0]);
    const depth = new Float32Array([10, 0, 0, 0, 20, 0, 0, 0]);
    const distances = pixelDistances(4, 2, surface, inked, depth);
    expect([...distances.slice(0, 2)]).toEqual([10, 10]);
    expect([...distances.slice(4, 6)]).toEqual([20, 20]);
    // Ink with no surface beside it, and pixels nothing drew, have none.
    for (const index of [2, 3, 6, 7]) expect(distances[index]).toBeNaN();
  });
});

describe('gameLit', () => {
  // A one-pixel-per-tile view, three tiles across and four up, its top-left corner at screen (0, 2).
  const wide: BakeView = { left: 0, top: 2, pixel: 1, width: 3, height: 4 };
  // Half linear intensity maps sRGB 200 to 147 on a wall. Three applications on a flat roof give 76.
  const light: GameLight = { ...DEFAULT_GAME_LIGHT, shadowEast: 0, shadowNorth: 1, shadeEast: 0, shadeNorth: 1,
    awayTint: '#808080', shadowTint: '#808080' };
  // A column two tiles tall standing on the tile at x 1, z 0, four texels per tile.
  const tower = (): Parameters<typeof gameLit>[4] => {
    const [top, bottom] = [new Float32Array(16).fill(2), new Float32Array(16)];
    return { data: heightImage(top, bottom, 4, 4), width: 4, height: 4, pixelsPerTile: 4, corner: { x: 1, z: 0 } };
  };
  const grey = () => new Uint8ClampedArray(3 * 4 * 4).fill(200);
  const facingUp = () => {
    const normal = new Uint8ClampedArray(3 * 4 * 4);
    for (let index = 0; index < 12; index++) normal.set([128, 128, 255, 255], 4 * index);
    return normal;
  };

  it('darkens ground north of the column, as black as the shadow tint darkens, and clears the rest', () => {
    const lit = gameLit(grey(), facingUp(), new Float32Array(12).fill(NaN), wide, tower(), light);
    const alpha = (column: number, row: number) => lit[4 * (row * 3 + column) + 3];
    // Ground north of the column (one row up the screen at x 1) lies in its shadow.
    expect(alpha(1, 1)).toBe(67);
    expect(alpha(0, 1)).toBe(0);
    expect(alpha(1, 3)).toBe(0);
  });

  it('tints faces turned away from the sun and lit faces in a cast shadow, and keeps lit faces', () => {
    // Every pixel shows a flat top whose height and southing sum to 1.
    const distances = new Float32Array(12).fill(CAMERA_DISTANCE - 1);
    const normal = facingUp();
    // The top-right pixel faces north, away from a sun in the south.
    normal.set([128, 255, 128, 255], 4 * 2);
    const lit = gameLit(grey(), normal, distances, wide, tower(), light);
    const red = (column: number, row: number) => lit[4 * (row * 3 + column)];
    expect(red(2, 0)).toBe(147);
    // At screen up 0.5 the top lies at height 0.75 and z 0.25, over the column's tile and below its top: shadowed.
    expect(red(1, 1)).toBe(76);
    // West of the column the march meets nothing.
    expect(red(0, 1)).toBe(200);
  });
  it('looks for shadows on surfaces from the lift above them, and leaves the ground shadow whole', () => {
    const distances = new Float32Array(12).fill(CAMERA_DISTANCE - 1);
    const render = (lift: number) => gameLit(grey(), facingUp(), distances, wide, tower(), light, lift)[4 * 4];
    expect(render(0)).toBe(76);
    // The column rises only 1.25 above the top, less than the lift.
    expect(render(1.5)).toBe(200);
    const ground = gameLit(grey(), facingUp(), new Float32Array(12).fill(NaN), wide, tower(), light, 1.5);
    expect(ground[4 * 4 + 3]).toBe(67);
  });

  it('shades faces by the shading light, not by the sun casting the shadows', () => {
    const distances = new Float32Array(12).fill(CAMERA_DISTANCE - 1);
    const normal = facingUp();
    // The top-left pixel faces south, the top-right north.
    normal.set([128, 0, 128, 255], 0);
    normal.set([128, 255, 128, 255], 4 * 2);
    // Shadows drop south, as from a sun in the north, while faces are shaded from the south.
    const red = (lit: Uint8ClampedArray, column: number) => lit[4 * column];
    const fromFront = gameLit(grey(), normal, distances, wide, tower(), { ...light, shadowNorth: -1 });
    expect(red(fromFront, 0)).toBe(200);
    expect(red(fromFront, 2)).toBe(147);
    // Shaded from the north instead, the south face turns away.
    const fromBehind = gameLit(grey(), normal, distances, wide, tower(), { ...light, shadowNorth: -1, shadeNorth: -1 });
    expect(red(fromBehind, 0)).toBe(147);
  });

  it('keeps the colour of lit faces turned from the light that casts shadows', () => {
    const distances = new Float32Array(12).fill(CAMERA_DISTANCE - 1);
    const normal = facingUp();
    // At screen up -0.5 over the column (height 0.25, z 0.75), the pixel faces south.
    normal.set([128, 0, 128, 255], 4 * 7);
    // Shadows drop south, so the column's own body lies between the south face and that light.
    const lit = gameLit(grey(), normal, distances, wide, tower(), { ...light, shadowNorth: -1 });
    expect(lit[4 * 7]).toBe(200);
    // A top in the same place faces that light and takes the column's shadow.
    const top = gameLit(grey(), facingUp(), distances, wide, tower(), { ...light, shadowNorth: -1 });
    expect(top[4 * 7]).toBe(76);
  });

  it('separates the Hall’s shallow gables and reverses them with the shade light, preserving the front', () => {
    const normals = facingUp();
    normals.set([97, 127, 251, 255, 128, 0, 128, 255, 158, 127, 251, 255]);
    const render = (shadeEast: number) => {
      const lit = gameLit(grey(), normals, new Float32Array(12).fill(CAMERA_DISTANCE - 6), wide, tower(),
        { ...DEFAULT_GAME_LIGHT, shadeEast });
      return [lit[0], lit[4], lit[8]];
    };
    const west = render(0.6);
    expect(west[0]).toBeGreaterThan(200);
    expect(west[1]).toBe(200);
    expect(west[2]).toBeLessThan(200);
    expect(render(-0.6)).toEqual(west.reverse());
  });

  it('shadows the front behind a projecting tower, fading at its side and leaving the exposed wall unchanged', () => {
    // Three south-facing samples at height 1.25, a quarter tile north of the tower.
    const view = { left: 1.25, top: 1.75, pixel: 0.5, width: 3, height: 1 };
    const normals = new Uint8ClampedArray(12);
    for (let i = 0; i < 3; i++) normals.set([128, 0, 128, 255], 4 * i);
    const lit = gameLit(grey().slice(0, 12), normals, new Float32Array(3).fill(CAMERA_DISTANCE - 1),
      view, tower(), { ...light, shadowNorth: -1 });
    expect(lit[0]).toBe(147);
    expect(lit[4]).toBeGreaterThan(147);
    expect(lit[4]).toBeLessThan(200);
    expect(lit[8]).toBe(200);
  });

  it('shows the tower shadow ending on the lower roof while keeping its full reach on the ground', () => {
    // Three roof samples at height 1, immediately east of a two-level tower.
    const strip = { left: 2, top: 0.625, pixel: 0.25, width: 3, height: 1 };
    const east = { ...light, shadowEast: 1, shadowNorth: 0 };
    const render = (top: number, distance: number) => gameLit(grey().slice(0, 12), facingUp().slice(0, 12),
      new Float32Array(3).fill(distance), { ...strip, top }, tower(), east);
    const roof = render(strip.top, CAMERA_DISTANCE - 1.5);
    expect(roof[0]).toBe(76);
    expect(roof[8]).toBe(200);
    expect(render(-0.375, NaN)[11]).toBe(67);
  });
});

describe('standingExtent', () => {
  it('spans every tile something stands over, counted from the footprint, past the footprint where pieces reach', () => {
    // Two texels per tile, the image's corner a tile west and two tiles north of the scene's origin, whose footprint
    // edge lies three tiles north of it: texels stand in the image's first column and its last row.
    const [width, height] = [8, 6];
    const image = new Uint8ClampedArray(width * height * 4);
    image[4 * (0 * width + 0) + 3] = 255;
    image[4 * (5 * width + 7) + 3] = 255;
    expect(standingExtent(image, width, height, 2, { x: -1, z: -2 }, 3)).toEqual({ x: -1, y: 1, width: 4, depth: 3 });
    expect(() => standingExtent(new Uint8ClampedArray(16), 2, 2, 2, { x: 0, z: 0 }, 1)).toThrow(/Nothing stands/);
  });
});
