import { describe, expect, it } from 'vitest';
import { CAMERA_DISTANCE, heightImage, normalImage, standingHeights, outlineFaces, screenUv, type BakeView } from './exteriorBake';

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
