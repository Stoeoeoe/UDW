import { levelCellsOf, tileLevels } from './reliefCells';
import { describe, expect, it } from 'vitest';
import type { Map as GameMap } from '../types/schema';
import { cellColors } from './mapGameMesh';
import { MapGroundTexture, srgbBytes } from './mapGroundTexture';
import { testPalette } from './groundPalette.fixture';

const WIDTH = 12;
const HEIGHT = 8;
const palette = testPalette();

/** Flat ground with sea on its two western columns, and tiles set to other levels. */
function coast(changed: [x: number, y: number, level: number][] = []): GameMap {
  const levels = Array.from({ length: WIDTH * HEIGHT }, (_, tile) => (tile % WIDTH < 2 ? -1 : 0));
  for (const [x, y, level] of changed) levels[y * WIDTH + x] = level;
  return { id: 'test:coast', width: WIDTH, height: HEIGHT, layers: [],
    relief: { levelCells: levelCellsOf(levels, WIDTH, HEIGHT), slopes: levels.map(() => 0), ladders: [] } } as unknown as GameMap;
}

const pixels = (ground: MapGroundTexture) => Uint8Array.from(ground.texture.image.data as Uint8Array);

function paintedWhole(map: GameMap) {
  const ground = new MapGroundTexture(WIDTH, HEIGHT);
  ground.update(map, palette, 16);
  return pixels(ground);
}

describe('MapGroundTexture', () => {
  it('sketches tiles that became land or sea in flat colours, then paints the whole ground', () => {
    const ground = new MapGroundTexture(WIDTH, HEIGHT);
    ground.update(coast(), palette, 16);
    const before = pixels(ground);
    const changed = coast([[1, 3, 0], [2, 5, -1], [8, 4, 1]]);
    const colors = cellColors(changed, [], 16);
    expect(ground.sketchCoast(tileLevels(changed.relief!, WIDTH), colors)).toBe(true);
    const sketched = pixels(ground);
    const texel = (x: number, y: number) => (y * 16 * WIDTH * 16 + x * 16) * 4;
    for (const [x, y] of [[1, 3], [2, 5]]) {
      const cell = (y * 4 * WIDTH * 4 + x * 4) * 3;
      expect(sketched.slice(texel(x, y), texel(x, y) + 4)).toEqual(srgbBytes([...colors.slice(cell, cell + 3)]));
    }
    // Raised land keeps its ground.
    expect(sketched.slice(texel(8, 4), texel(9, 4))).toEqual(before.slice(texel(8, 4), texel(9, 4)));
    expect(ground.sketchCoast(tileLevels(changed.relief!, WIDTH), colors)).toBe(false);

    expect(ground.update(changed, palette, 16)).toEqual([0, 0, WIDTH, HEIGHT]);
    expect(pixels(ground)).toEqual(paintedWhole(changed));
  });

  it('paints the ground again when a sketched stroke is dropped', () => {
    const ground = new MapGroundTexture(WIDTH, HEIGHT);
    ground.update(coast(), palette, 16);
    const dug = coast([[2, 5, -1]]);
    ground.sketchCoast(tileLevels(dug.relief!, WIDTH), cellColors(dug, [], 16));
    ground.update(coast(), palette, 16);
    expect(pixels(ground)).toEqual(paintedWhole(coast()));
  });
});
