import { screenUv, type BakeView } from './buildings/exteriorBake';

/** How wide and high a baked mountain may be before it is cut into pieces, in tiles: about the game's screen. */
const PIECE_TILES = 32;

/** Part of a baked mountain: its triangles, three coordinates per vertex, and the part of the bake's image they show. */
export interface RockPiece {
  positions: Float32Array;
  view: BakeView;
}

/**
 * Cuts a baked mountain, given as triangles in scene space over `view`, into pieces of about equal size, so the game
 * need not draw or hold ready the parts off its screen. A triangle goes whole to the piece its middle lies in. Pieces'
 * images overlap where their triangles do, so no seam shows between them.
 */
export function cutRock(positions: Float32Array, view: BakeView): RockPiece[] {
  const most = PIECE_TILES / view.pixel;
  const [across, down] = [Math.ceil(view.width / most), Math.ceil(view.height / most)];
  const cells = Array.from({ length: across * down }, () => ({ triangles: [] as number[], left: Infinity, right: 0, top: Infinity, bottom: 0 }));
  for (let start = 0; start < positions.length; start += 9) {
    const corners = [0, 3, 6].map((corner) => {
      const [u, v] = screenUv(view, positions[start + corner], positions[start + corner + 1], positions[start + corner + 2]);
      return [u * view.width, v * view.height];
    });
    const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
    const place = (at: number[], size: number, count: number) =>
      Math.min(count - 1, Math.floor(((at[0] + at[1] + at[2]) / 3 / size) * count));
    const cell = cells[place(ys, view.height, down) * across + place(xs, view.width, across)];
    cell.triangles.push(start);
    cell.left = Math.min(cell.left, ...xs); cell.right = Math.max(cell.right, ...xs);
    cell.top = Math.min(cell.top, ...ys); cell.bottom = Math.max(cell.bottom, ...ys);
  }
  return cells.filter(({ triangles }) => triangles.length).map(({ triangles, ...edges }) => {
    // A pixel more on each side, so a triangle's edge never reads past the image.
    const [left, top] = [Math.max(0, Math.floor(edges.left) - 1), Math.max(0, Math.floor(edges.top) - 1)];
    const [right, bottom] = [Math.min(view.width, Math.ceil(edges.right) + 1), Math.min(view.height, Math.ceil(edges.bottom) + 1)];
    const own = new Float32Array(triangles.length * 9);
    triangles.forEach((start, i) => own.set(positions.subarray(start, start + 9), 9 * i));
    return {
      positions: own,
      view: { left: view.left + left * view.pixel, top: view.top - top * view.pixel, pixel: view.pixel, width: right - left, height: bottom - top },
    };
  });
}

/** The part of an RGBA image over `whole` that a piece's view shows. */
export function cropImage(image: Uint8ClampedArray, whole: BakeView, { left, top, pixel, width, height }: BakeView) {
  const [column, row] = [Math.round((left - whole.left) / pixel), Math.round((whole.top - top) / pixel)];
  const cropped = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = ((row + y) * whole.width + column) * 4;
    cropped.set(image.subarray(start, start + width * 4), y * width * 4);
  }
  return cropped;
}
