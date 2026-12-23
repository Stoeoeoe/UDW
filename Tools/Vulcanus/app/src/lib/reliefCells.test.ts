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

  it('converts a map’s levels per tile to the same cells, leaving the rest of the map alone', () => {
    const relief = { levels: [0, 2, -3, 1, 1, 0], slopes: [0, 0, 0, 0, 0, 0], ladders: [] };
    const map = { id: 'test:old', width: 3, height: 2, relief, entities: [] };
    const converted = convertReliefCells(map)!;
    expect(Object.keys(converted.relief)).toEqual(['levelCells', 'slopes', 'ladders']);
    expect(decodeLevelCells(converted.relief.levelCells, 3, 2, map.id)).toEqual(levelCellsOf(relief.levels, 3, 2));
    expect(converted.entities).toBe(map.entities);
    expect(convertReliefCells(converted)).toBeNull();
  });
});
