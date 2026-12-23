import { describe, expect, it } from 'vitest';
import { convertReliefCells } from '../../scripts/convert-relief-cells.mjs';
import { cutTiles, decodeLevelCells, encodeLevelCells, levelCellsOf, tileCells, tileLevels } from './reliefCells';

describe('ground level cells', () => {
  it('stores them as runs and restores them', () => {
    const cells = levelCellsOf([0, 2, -1, 1], 2, 2);
    const wire = encodeLevelCells(cells);
    expect(wire.rle.slice(0, 4)).toEqual([-1, 4, 1, 4]);
    expect(decodeLevelCells(wire, 2, 2, 'test:map')).toEqual(cells);
    expect(() => decodeLevelCells(wire, 3, 2, 'test:map')).toThrow('64 ground level cells, not 96');
  });

  it('gives a tile the level most of its cells have, the lower on a tie, and says which tiles a cliff runs through', () => {
    const cells = levelCellsOf([0, 0, 0], 3, 1);
    const [first, second] = [tileCells(3, 1, 0), tileCells(3, 1, 1)];
    for (const cell of first.slice(0, 9)) cells[cell] = 2;
    for (const cell of second.slice(0, 8)) cells[cell] = 2;
    expect(tileLevels({ levelCells: cells }, 3)).toEqual([2, 0, 0]);
    expect([...cutTiles({ levelCells: cells }, 3)]).toEqual([1, 1, 0]);
  });

  it('converts a map’s levels per tile, leaving the rest of the map alone', () => {
    const relief = { levels: [2, 2, 2, 2], slopes: [0, 0, 0, 0], ladders: [] };
    const map = { id: 'test:old', width: 2, height: 2, relief, entities: [] };
    const converted = convertReliefCells(map)!;
    expect(Object.keys(converted.relief)).toEqual(['levelCells', 'slopes', 'ladders']);
    expect(decodeLevelCells(converted.relief.levelCells, 2, 2, map.id)).toEqual(levelCellsOf(relief.levels, 2, 2));
    expect(converted.entities).toBe(map.entities);
    expect(convertReliefCells(converted)).toBeNull();
  });

  it('converts steps of tiles to a diagonal, keeping every tile’s level and the sea', () => {
    const size = 6;
    // Higher ground in steps to the north-west, sea in the south-east corner, and a tile standing alone.
    const levels = Array.from({ length: size * size }, (_, tile) => {
      const [x, y] = [tile % size, Math.floor(tile / size)];
      if (x === 5 && y === 0) return -1;
      return Number(y > x || (x === 4 && y === 2));
    });
    const map = { id: 'test:steps', width: size, height: size, relief: { levels, slopes: levels.map(() => 0), ladders: [] } };
    const cells = decodeLevelCells(convertReliefCells(map)!.relief.levelCells, size, size, map.id);
    expect(tileLevels({ levelCells: cells }, size)).toEqual(levels);
    expect(tileCells(size, size, 5).every((cell) => cells[cell] === -1)).toBe(true);
    // The low tile under a step is filled in half across its corner; its rows run from the north.
    expect(tileCells(size, size, 2 * size + 2).map((cell) => cells[cell])).toEqual([1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
