import { levelCellsOf, tileLevels } from './reliefCells';
import { describe, expect, it } from 'vitest';
import type { Map as GameMap } from '../types/schema';
import { cellColors } from './mapGameMesh';
import { MapGroundTexture, srgbBytes } from './mapGroundTexture';
import { testPalette } from './groundPalette.fixture';
import { loadTestRockTypes, rockTypesFor } from './rockType.fixture';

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

  it('takes over a saved ground and paints only what changed since', () => {
    const painted = new MapGroundTexture(WIDTH, HEIGHT);
    painted.update(coast(), palette, 16);
    const { content, saved } = painted.toSave()!;
    expect(painted.toSave()).toBeNull();

    const ground = new MapGroundTexture(WIDTH, HEIGHT);
    const look = ground.look(coast(), palette, 16);
    expect(look.content).toEqual(content);
    expect(ground.look(coast([[8, 4, 1]]), palette, 16).content).not.toEqual(content);
    ground.restore(look, structuredClone(saved));
    // Everything on it is new to the view, though nothing had to be painted.
    expect(ground.update(coast(), palette, 16)).toEqual([0, 0, WIDTH, HEIGHT]);
    expect(ground.toSave()).toBeNull();
    const changed = coast([[8, 4, 1]]);
    ground.update(changed, palette, 16);
    expect(pixels(ground)).toEqual(paintedWhole(changed));
  });

  it('repaints the shadows of rock that grew, moved or went', () => {
    loadTestRockTypes();
    const withRock = (height: number, x?: number) => {
      const map = coast();
      const rockHeights = new Array<number>(WIDTH * HEIGHT * 16).fill(0);
      for (const row of [16, 17]) for (const column of [24, 25]) rockHeights[row * WIDTH * 4 + column] = height;
      const rockPieces = x === undefined ? [] : [{ id: 'piece', shape: 'stack', x, y: 4.5, radius: 1, height: 3, rotation: 0, seed: 1 }];
      return { ...map, relief: { ...map.relief, rockHeights, rockTypes: rockTypesFor(rockHeights), rockPieces } } as unknown as GameMap;
    };
    const ground = new MapGroundTexture(WIDTH, HEIGHT);
    for (const map of [withRock(0), withRock(40), withRock(40, 5), withRock(40, 8.5), withRock(0)]) {
      ground.update(map, palette, 16);
      expect(pixels(ground)).toEqual(paintedWhole(map));
    }
    expect(paintedWhole(withRock(0, 5))).not.toEqual(paintedWhole(withRock(0)));
  });

  it('repaints a road all along between points far apart', () => {
    // A road of dirt over ground without any terrain.
    const terrain = 'dirt';
    const withRoad = () => ({ ...coast(), spatialPrimitives: { paths: [{ id: 'road', width: 1.5,
      tags: ['island-road', `surface:${terrain}`], points: [[3, 1], [11, 7]] }] } }) as unknown as GameMap;
    const ground = new MapGroundTexture(WIDTH, HEIGHT);
    for (const map of [coast(), withRoad(), coast()]) {
      ground.update(map, palette, 16);
      expect(pixels(ground)).toEqual(paintedWhole(map));
    }
    expect(paintedWhole(withRoad())).not.toEqual(paintedWhole(coast()));
  });
});
