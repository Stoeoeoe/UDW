import { describe, expect, it } from 'vitest';
import { buildMapGameMesh, SEA_SURFACE } from './mapGameMesh';
import { testMap } from './buildings/mapPlacement.fixture';
import type { Layer } from '../types/schema';

// Three tiles in a row: sea, sand at level 0, then grass one level up, half blended with sand in its first cell.
function threeTiles() {
  const sand = new Array<number>(3 * 16 * 4).fill(0);
  const grass = new Array<number>(3 * 16 * 4).fill(0);
  for (let row = 0; row < 4; row++)
    for (let column = 0; column < 12; column++) {
      const index = row * 12 + column;
      if (column >= 4 && column < 8) sand[index] = 255;
      if (column >= 8) grass[index] = 255;
    }
  // The north-west cell of the grass tile is half sand.
  sand[8] = 128;
  grass[8] = 127;
  const ground: Layer = {
    id: 'ground', name: 'Ground', kind: 'terrain', visible: true, locked: false, opacity: 1, zOrder: 0,
    groundWeights: { materials: [{ terrainId: 'sand', weights: sand }, { terrainId: 'grass', weights: grass }] },
  };
  const map = { ...testMap('test:row', [ground]), width: 3, height: 1 };
  map.relief = { levels: [-1, 0, 1], slopes: [0, 0, 0], ladders: [] };
  return map;
}

const terrainTypes = [
  { id: 'sand', displayName: 'Sand', color: '#ff0000' },
  { id: 'grass', displayName: 'Grass', color: '#0000ff' },
];

describe('the game view mesh', () => {
  it('raises each tile to its level, colours cells by their terrains and walls off the step up', () => {
    const mesh = buildMapGameMesh(threeTiles(), terrainTypes, 16);
    const vertices = mesh.positions.length / 3;
    const vertex = (index: number) => Array.from(mesh.positions.slice(index * 3, index * 3 + 3));
    const color = (index: number) => Array.from(mesh.colors.slice(index * 3, index * 3 + 3));
    // Three tiles of 16 cells, four corners each, then the walls.
    const tops = 3 * 16 * 4;
    expect(vertices).toBeGreaterThan(tops);

    // Cell quads go tile by tile, cell rows from the south. The sea lies at its surface in the sea colour.
    expect(vertex(0)).toEqual([0, SEA_SURFACE, -0]);
    expect(color(0)[2]).toBeGreaterThan(color(0)[0]);
    // The sand tile at level 0 in red; the grass tile a level up in blue.
    expect(vertex(16 * 4)[1]).toBe(0);
    expect(color(16 * 4)).toEqual([1, 0, 0]);
    expect(vertex(2 * 16 * 4)[1]).toBe(1);
    expect(color(2 * 16 * 4)).toEqual([0, 0, 1]);
    // The grass tile's north-west cell, its last cell row's first, blends the two.
    const blended = color(2 * 16 * 4 + 12 * 4);
    expect(blended[0]).toBeCloseTo(128 / 255);
    expect(blended[2]).toBeCloseTo(127 / 255);

    // A wall stands where the sand meets the grass a level up, at x = 2, from level 0 to 1.
    const walls = Array.from({ length: vertices - tops }, (_, i) => vertex(tops + i));
    expect(walls.filter(([x]) => x === 2).map(([, h]) => h).sort()).toEqual([0, 0, 1, 1]);
  });

  it('draws rock over the ground, grey where steep and the ground colour on its broad flat top', () => {
    const map = threeTiles();
    // Rock four levels high over the whole sand tile.
    map.relief!.rockHeights = new Array(3 * 16).fill(0);
    for (let row = 0; row < 4; row++) for (let column = 4; column < 8; column++) map.relief!.rockHeights[row * 12 + column] = 64;
    const mesh = buildMapGameMesh(map, terrainTypes, 16);
    const vertices = mesh.positions.length / 3;
    const vertex = (index: number) => Array.from(mesh.positions.slice(index * 3, index * 3 + 3));
    const color = (index: number) => Array.from(mesh.colors.slice(index * 3, index * 3 + 3));
    // The tiles' own tops stay on the ground; the rock comes after them.
    const tops = 3 * 16 * 4;
    expect(vertex(16 * 4 + 5 * 4)[1]).toBe(0);
    const rock = Array.from({ length: vertices - tops }, (_, i) => tops + i).filter((i) => vertex(i)[1] > 1.5);
    // Four levels high, give or take its crags.
    expect(Math.abs(Math.max(...rock.map((i) => vertex(i)[1])) - 4)).toBeLessThan(0.2);
    // Its flat middle keeps the sand's red, lit by its crags' facing; its steep sides are grey.
    const middle = rock.find((i) => Math.abs(vertex(i)[0] - 1.5) < 0.07 && Math.abs(vertex(i)[2] + 0.5) < 0.07)!;
    expect(color(middle)[0]).toBeGreaterThan(0.6);
    expect(color(middle).slice(1)).toEqual([0, 0]);
    expect(rock.some((i) => color(i)[1] > 0.3 && Math.abs(color(i)[0] / color(i)[1] - 0.8 / 0.78) < 0.01)).toBe(true);
  });
});
