import { describe, expect, it } from 'vitest';
import { screenUv, type BakeView } from './buildings/exteriorBake';
import { cropImage, cutRock } from './rockPieces';

/** Flat ground of the given size in tiles, two triangles a tile, from the scene's origin to the east and north. */
function flat(wide: number, high: number) {
  const positions: number[] = [];
  for (let n = 0; n < high; n++)
    for (let e = 0; e < wide; e++)
      positions.push(e, 0, -n, e + 1, 0, -n, e + 1, 0, -n - 1, e, 0, -n, e + 1, 0, -n - 1, e, 0, -n - 1);
  return new Float32Array(positions);
}

/** A view of that ground with a tile round it, two pixels a tile. */
const viewOf = (wide: number, high: number): BakeView => ({ left: -1, top: high + 1, pixel: 0.5, width: (wide + 2) * 2, height: (high + 2) * 2 });

/** An image whose every pixel has its own colour. */
function numbered({ width, height }: BakeView) {
  const image = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) image.set([i & 255, (i >> 8) & 255, i >> 16, 255], 4 * i);
  return image;
}

describe('cutRock', () => {
  it('leaves a small mountain whole', () => {
    const pieces = cutRock(flat(5, 4), viewOf(5, 4));
    expect(pieces).toHaveLength(1);
    expect(pieces[0].positions).toEqual(flat(5, 4));
  });

  it('cuts a wide one into pieces that together hold every triangle once', () => {
    const [positions, view] = [flat(70, 4), viewOf(70, 4)];
    const pieces = cutRock(positions, view);
    expect(pieces).toHaveLength(3);
    const triangles = (of: Float32Array) => Array.from({ length: of.length / 9 }, (_, i) => of.slice(9 * i, 9 * i + 9).join());
    expect(pieces.flatMap((piece) => triangles(piece.positions)).sort()).toEqual(triangles(positions).sort());
    for (const piece of pieces) expect(piece.view.width).toBeLessThan(view.width / 2);
  });

  it('shows on each piece the pixels the whole image showed there', () => {
    const [positions, whole] = [flat(70, 4), viewOf(70, 4)];
    const image = numbered(whole);
    const pixelAt = (of: Uint8ClampedArray, view: BakeView, x: number, y: number, z: number) => {
      const [u, v] = screenUv(view, x, y, z);
      const at = (Math.floor(v * view.height) * view.width + Math.floor(u * view.width)) * 4;
      return [...of.subarray(at, at + 4)];
    };
    for (const { positions: own, view } of cutRock(positions, whole)) {
      const cropped = cropImage(image, whole, view);
      for (let start = 0; start < own.length; start += 9) {
        const [x, y, z] = [0, 1, 2].map((axis) => (own[start + axis] + own[start + 3 + axis] + own[start + 6 + axis]) / 3);
        expect(pixelAt(cropped, view, x, y, z)).toEqual(pixelAt(image, whole, x, y, z));
      }
    }
  });
});
