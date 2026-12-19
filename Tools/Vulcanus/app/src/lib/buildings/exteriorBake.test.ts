import { describe, expect, it } from 'vitest';
import { CAMERA_DISTANCE, normalImage, outlineFaces, screenUv, type BakeView } from './exteriorBake';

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
