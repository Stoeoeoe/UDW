import { levelCellsOf } from './reliefCells';
import { describe, expect, it } from 'vitest';
import { deserializeMap, serializeMap } from './mapMigration';
import { brushRockHeights, brushRockVegetation, groundTexels, levelRockHeights, smoothRockHeights, storeRockHeights } from './rockHeights';
import { createElevationLayer, createFlatRelief } from './mapElevation';
import { testMap } from './buildings/mapPlacement.fixture';
import type { Map as GameMap } from '../types/schema';

// Two by one tiles: 8 by 4 cells.
function rocky(): GameMap {
  const map = { ...testMap('test:rocky', []), width: 2, height: 1 };
  map.layers = [createElevationLayer([])];
  map.relief = { ...createFlatRelief(2, 1), rockHeights: new Array(32).fill(0) };
  // A rock two levels high on the east tile's north-west cell, and one a texel high beside it.
  map.relief.rockHeights![4] = 32;
  map.relief.rockHeights![5] = 1;
  map.relief.rockTypes = map.relief.rockHeights!.map((height) => (height ? 'test:rock' : ''));
  map.relief.rockTypes[5] = 'test:tall-rock';
  return map;
}

describe('rock heights', () => {
  it('saves as runs and loads back cell for cell', () => {
    const saved = JSON.parse(JSON.stringify(serializeMap(rocky())));
    expect(saved.relief.rockHeights).toEqual({ cellsPerTile: 4, rle: [0, 4, 32, 1, 1, 1, 0, 26] });
    expect(saved.relief.rockTypes).toEqual({ cellsPerTile: 4, ids: ['test:rock', 'test:tall-rock'], rle: [0, 4, 1, 1, 2, 1, 0, 26] });
    const loaded = deserializeMap(saved).relief!;
    expect(loaded.rockHeights).toEqual(rocky().relief!.rockHeights);
    expect(loaded.rockTypes).toEqual(rocky().relief!.rockTypes);
  });

  it('leaves the field out of a map without rock', () => {
    const map = rocky();
    map.relief!.rockHeights!.fill(0);
    expect(serializeMap(map).relief).not.toHaveProperty('rockHeights');
    expect(serializeMap(map).relief).not.toHaveProperty('rockTypes');
  });

  it('keeps painted plants, and nothing of them once natural growth is painted back', () => {
    const map = rocky();
    const relief = map.relief!;
    relief.rockVegetation = new Array<number>(32).fill(1);
    const paint = (value: 0 | 1 | 2) => brushRockVegetation(relief.rockVegetation!, relief.rockHeights!, groundTexels(relief, 2, 1), 8,
      { centre: { x: 4.5, y: 0.5 }, radius: 1, hardness: 0 }, value);
    expect(paint(0)).toBe(true);
    expect(deserializeMap(JSON.parse(JSON.stringify(serializeMap(map)))).relief!.rockVegetation).toEqual(relief.rockVegetation);
    expect(paint(1)).toBe(true);
    expect(serializeMap(map).relief).not.toHaveProperty('rockVegetation');
  });

  it.each([
    ['too few heights', (rle: number[]) => (rle[rle.length - 1] -= 2), '30 rock heights, not 32'],
    ['a height above the highest', (rle: number[]) => (rle[2] = 513), 'rock height 513 at cell 4,0'],
    ['a fraction of a texel', (rle: number[]) => (rle[4] = 0.5), 'rock height 0.5 at cell 5,0'],
  ])('refuses %s', (_, defect, message) => {
    const saved = JSON.parse(JSON.stringify(serializeMap(rocky())));
    defect(saved.relief.rockHeights.rle);
    expect(() => deserializeMap(saved)).toThrow(message);
  });

  it.each([
    ['rock without a type', (wire: { rle: number[] }) => (wire.rle[4] = 0), 'no rock type at cell 5 with rock height 1'],
    ['a type without rock', (wire: { rle: number[] }) => wire.rle.splice(0, 2, 0, 3, 1, 1), 'a rock type at cell 3 with rock height 0'],
    ['an unlisted type', (wire: { rle: number[] }) => (wire.rle[2] = 3), 'rock type 3, not one of its 2 listed types'],
    ['an id without a namespace', (wire: { ids: string[] }) => (wire.ids[0] = 'rock'), "rock type 'rock'"],
  ])('refuses %s', (_, defect, message) => {
    const saved = JSON.parse(JSON.stringify(serializeMap(rocky())));
    defect(saved.relief.rockTypes);
    expect(() => deserializeMap(saved)).toThrow(message);
  });

  it('refuses rock heights without types', () => {
    const saved = JSON.parse(JSON.stringify(serializeMap(rocky())));
    delete saved.relief.rockTypes;
    expect(() => deserializeMap(saved)).toThrow('needs rock types with its rock heights');
  });

  it('grows from the ground, full across the hard core and fading to none at the edge', () => {
    // Two tiles, the west at level 0 and the east at level 1: 8 by 4 cells.
    const relief = { ...createFlatRelief(2, 1), rockHeights: new Array(32).fill(0), rockTypes: new Array<string>(32).fill('') };
    relief.levelCells = levelCellsOf([0, 1], 2, 1);
    const ground = groundTexels(relief, 2, 1);
    expect([ground[0], ground[4]]).toEqual([0, 16]);
    const exact = Float32Array.from(relief.rockHeights);
    // A brush four cells across, half of it hard, centred on the corner between the two tiles' middle rows.
    expect(brushRockHeights(exact, ground, 8, { centre: { x: 4, y: 2 }, radius: 2, hardness: 0.5 }, 8, relief.rockTypes, 'test:rock')).toBe(true);
    expect(storeRockHeights(exact, relief.rockHeights, relief.rockTypes)).toBe(true);
    const row = (y: number) => relief.rockHeights.slice(y * 8, y * 8 + 8);
    // The cells next to the centre get the whole step, from their ground (16 on the east tile); the next ring out only
    // part, from its ground too; beyond, none.
    expect(row(1)).toEqual([0, 0, 3, 8, 24, 19, 0, 0]);
    expect(row(0)).toEqual([0, 0, 0, 3, 19, 0, 0, 0]);
    // Every raised cell takes the brush's type.
    expect(relief.rockTypes.every((type, cell) => type === (relief.rockHeights[cell] ? 'test:rock' : ''))).toBe(true);
  });

  it('retypes rock across the stronger half of the brush only', () => {
    const relief = { ...createFlatRelief(2, 1), rockHeights: new Array(32).fill(8), rockTypes: new Array<string>(32).fill('test:rock') };
    const exact = Float32Array.from(relief.rockHeights);
    brushRockHeights(exact, groundTexels(relief, 2, 1), 8, { centre: { x: 4, y: 2 }, radius: 2, hardness: 0.5 }, 1, relief.rockTypes, 'test:tall-rock');
    const row = (y: number) => relief.rockTypes.slice(y * 8, y * 8 + 8).map((type) => (type === 'test:rock' ? 'r' : 't')).join('');
    // The cells next to the centre are at full reach; the next ring out, less than half, keeps its type.
    expect(row(1)).toBe('rrrttrrr');
  });

  it('lowers rock and takes it away once it reaches the ground', () => {
    const relief = { ...createFlatRelief(1, 1), rockHeights: new Array(16).fill(0), rockTypes: new Array<string>(16).fill('') };
    relief.levelCells = levelCellsOf([1], 1, 1);
    relief.rockHeights[5] = 20;
    relief.rockTypes[5] = 'test:rock';
    const ground = groundTexels(relief, 1, 1);
    const exact = Float32Array.from(relief.rockHeights);
    brushRockHeights(exact, ground, 4, { centre: { x: 1.5, y: 1.5 }, radius: 1, hardness: 0.9 }, -3, relief.rockTypes, '');
    storeRockHeights(exact, relief.rockHeights, relief.rockTypes);
    expect(relief.rockHeights[5]).toBe(17);
    brushRockHeights(exact, ground, 4, { centre: { x: 1.5, y: 1.5 }, radius: 1, hardness: 0.9 }, -3, relief.rockTypes, '');
    storeRockHeights(exact, relief.rockHeights, relief.rockTypes);
    expect(relief.rockHeights[5]).toBe(0);
    expect(relief.rockTypes[5]).toBe('');
    expect(storeRockHeights(exact, relief.rockHeights, relief.rockTypes)).toBe(false);
  });

  describe('levelling and smoothing', () => {
    // One row of cells on a tile at level 0 and one at level 1, all within the brush's hard core.
    const brush = { centre: { x: 4, y: 0.5 }, radius: 100, hardness: 0.9 };
    const ground = Float32Array.from([0, 0, 0, 0, 16, 16, 16, 16]);
    const typesOf = (exact: Float32Array) => Array.from(exact, (height) => (height ? 'test:rock' : ''));

    it('flattens rock up and down to the target, and leaves bare ground alone', () => {
      const exact = Float32Array.from([0, 30, 40, 60, 0, 50, 44, 20]);
      const types = typesOf(exact);
      levelRockHeights(exact, ground, 8, brush, 10, 40, types, null);
      expect([...exact]).toEqual([0, 40, 40, 50, 0, 40, 40, 30]);
      expect(types).toEqual(typesOf(exact));
    });

    it('sets a level on bare ground too, as the new type, and keeps the type of rock already there', () => {
      const exact = Float32Array.from([0, 30, 0, 0, 0, 60, 0, 0]);
      const types = typesOf(exact);
      levelRockHeights(exact, ground, 8, brush, 100, 32, types, 'test:tall-rock');
      expect([...exact]).toEqual(new Array(8).fill(32));
      expect(types.map((type) => (type === 'test:rock' ? 'r' : 't')).join('')).toBe('trtttrtt');
    });

    it('takes rock away when the level is not above the ground', () => {
      const exact = Float32Array.from([0, 30, 0, 0, 0, 60, 0, 0]);
      levelRockHeights(exact, ground, 8, brush, 100, 16, typesOf(exact), 'test:rock');
      expect([...exact]).toEqual([16, 16, 16, 16, 0, 0, 0, 0]);
    });

    it('smooths towards the rock around, without pulling its edge down to bare ground', () => {
      const exact = Float32Array.from([0, 40, 40, 70, 40, 40, 0, 0]);
      smoothRockHeights(exact, ground, 8, brush, 1);
      expect(exact[0]).toBe(0);
      expect(exact[1]).toBe(50);
      expect(exact[3]).toBeCloseTo(46);
      expect(exact[6]).toBe(0);
    });
  });
});
