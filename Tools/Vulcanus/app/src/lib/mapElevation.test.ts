import { levelCellsOf, tileCells, tileLevels } from './reliefCells';
import { describe, expect, it } from 'vitest';
import { islandSlope } from './islandRelief';
import { deserializeMap, serializeMap } from './mapMigration';
import { redoEditorChange, undoEditorChange, useEditorStore } from '../store/useEditorStore';
import {
  accessTiles,
  createElevationLayer,
  createFlatRelief,
  eraseElevationAccess,
  ladderFits,
  mapCliffCollisions,
  mapCliffEdges,
  paintCliffLedges,
  paintElevation,
  placeElevationRamp,
} from './mapElevation';

describe('map elevation', () => {
  it('undoes the complete brush stroke on an editable map and leaves the water layer alone', () => {
    const water = {
      id: 'water',
      name: 'Water',
      kind: 'water' as const,
      visible: true,
      locked: false,
      opacity: 1,
      zOrder: 0,
      waterMask: { width: 96, height: 64, rle: [0, 5504, 1, 640] },
      waterBodies: [
        { id: 'river', name: 'River', waterType: 'River_1', isFreshwater: true, flow: [] },
      ],
    };
    const map = {
      id: 'base:terrace',
      name: 'Terrace',
      version: 1,
      width: 6,
      height: 4,
      baseTilesetId: 'base:terrain',
      tilesetRefs: ['base:terrain'],
      layers: [water],
      entities: [],
    };
    useEditorStore.setState({ currentMap: map, maps: [map] });
    try {
      const layer = createElevationLayer(map.layers);
      useEditorStore.getState().addLayer(layer);
      useEditorStore.temporal.getState().clear();
      const previous = useEditorStore.getState().currentMap!.relief!;
      const next = structuredClone(previous);
      paintElevation(next, 6, 4, { x: 1.5, north: 2.5 }, { x: 4.5, north: 2.5 }, 0, 1);
      useEditorStore.getState().commitElevation(map.id, layer.id, previous, next);
      expect(useEditorStore.getState().currentMap!.relief).toEqual(next);
      undoEditorChange();
      expect(useEditorStore.getState().currentMap!.relief).toEqual(previous);
      redoEditorChange();
      expect(useEditorStore.getState().currentMap!.relief).toEqual(next);
      expect(useEditorStore.getState().currentMap!.layers[0]).toEqual(water);
    } finally {
      useEditorStore.setState({ currentMap: null, maps: [] });
      useEditorStore.temporal.getState().clear();
    }
  });

  it('gives the ground it covers the picked rock type, changes it by painting over and drops it at level 0', () => {
    const relief = createFlatRelief(4, 2);
    const paint = (from: number, to: number, level: number, type: string) =>
      paintElevation(relief, 4, 2, { x: from, north: 0.5 }, { x: to, north: 0.5 }, 0, level, undefined, type);
    const types = () => tileCells(4, 2, 0).concat(tileCells(4, 2, 1)).map((cell) => relief.cliffTypes![cell]);
    paint(0.5, 1.5, 2, 'base:basalt');
    expect(types()[5]).toBe('base:basalt');
    const levels = relief.levelCells;
    // Painting the same level over it changes only the type.
    expect(paint(0.5, 1.5, 2, 'base:limestone')).toBe(true);
    expect(relief.levelCells).toBe(levels);
    expect(types()[5]).toBe('base:limestone');

    const map = { id: 'test:types', name: 'Types', version: 1, width: 4, height: 2, baseTilesetId: 'base:terrain',
      tilesetRefs: [], layers: [], entities: [], relief };
    expect(deserializeMap(JSON.parse(JSON.stringify(serializeMap(map)))).relief).toEqual(relief);

    paint(0.5, 1.5, 0, 'base:basalt');
    expect(relief.cliffTypes!.every((type, cell) => !type || relief.levelCells[cell] > 0)).toBe(true);
    expect(types()[5]).toBe('');
    paint(0, 4, 0, '');
    expect(serializeMap(map).relief).not.toHaveProperty('cliffTypes');
  });

  it('leaves painted water alone whether it raises or lowers', () => {
    const relief = createFlatRelief(4, 2);
    // A pond over the second tile from the west in the southern row; the cells run from the south-west.
    const water = new Uint8Array(16 * 8);
    for (let row = 0; row < 4; row++) water.fill(2, row * 16 + 4, row * 16 + 8);
    const paint = (level: number) =>
      paintElevation(relief, 4, 2, { x: 0.5, north: 0.5 }, { x: 3.5, north: 0.5 }, 0, level, water);
    expect(paint(2)).toBe(true);
    expect(tileLevels(relief, 4).slice(0, 4)).toEqual([2, 0, 2, 2]);
    // An earlier cliff through the pond stays as it is.
    relief.levelCells = relief.levelCells.map(() => 1);
    paint(0);
    expect(tileLevels(relief, 4).slice(0, 4)).toEqual([0, 1, 0, 0]);
  });

  it('paints a continuous terrace edge without turning the island shore into land', () => {
    const relief = createFlatRelief(6, 3);
    relief.levelCells = levelCellsOf([0, 0, 0, 0, 0, 0, 0, -2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 6, 3);
    expect(paintElevation(relief, 6, 3, { x: 0.5, north: 1.5 }, { x: 5.5, north: 1.5 }, 0, 1)).toBe(true);
    expect(tileLevels(relief, 6).slice(6, 12)).toEqual([1, -2, 1, 1, 1, 1]);
    expect(tileLevels(relief, 6).slice(12)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('opens the north ramp through a one-level cliff and restores the cliff when erased', () => {
    const width = 3;
    const height = 5;
    const relief = createFlatRelief(width, height);
    relief.levelCells = levelCellsOf(Array.from({ length: width * height }, (_, tile) => Number(tile >= width * 2)), width, height);
    const foot = { x: 1, y: 1 };
    const cliff = 'cliff-n-4';
    const collisions = () => mapCliffCollisions(relief, width, height, 16);
    expect(collisions().some(({ id }) => id === cliff)).toBe(true);
    expect(placeElevationRamp(relief, width, foot, 'north')).toBe(true);
    expect(relief.slopes[4]).toBe(islandSlope.risesNorthLower);
    expect(relief.slopes[7]).toBe(islandSlope.risesNorthUpper);
    expect(tileLevels(relief, width)[7]).toBe(0);
    expect(collisions().some(({ id }) => id === cliff)).toBe(false);
    expect(eraseElevationAccess(relief, width, { x: 1, y: 2 })).toBe(true);
    expect(relief.slopes.every((slope) => slope === islandSlope.flat)).toBe(true);
    expect(collisions().some(({ id }) => id === 'cliff-n-7')).toBe(true);
  });

  it('requires a straight, one-level cliff for a ladder and keeps it and its ground under the brush', () => {
    const width = 5;
    const height = 4;
    const relief = createFlatRelief(width, height);
    relief.levelCells = levelCellsOf(Array.from({ length: width * height }, (_, tile) => Number(tile >= width * 2)), width, height);
    const foot = { x: 2, y: 1 };
    expect(ladderFits(relief, width, { x: 0, y: 1 })).toBe(false);
    expect(ladderFits(relief, width, foot)).toBe(true);
    relief.ladders.push(foot);
    expect(mapCliffCollisions(relief, width, height, 16).some(({ id }) => id === 'cliff-n-7')).toBe(
      false,
    );
    expect(mapCliffEdges(relief, width, height, true)).toContainEqual({
      id: 'cliff-n-7',
      x: 2,
      y: 2,
      east: false,
      rise: 1,
    });
    const before = relief.levelCells;
    // A stroke across the whole map, wide enough to cover everything, changes only what the ladder does not stand on.
    expect(paintElevation(relief, width, height, { x: 0, north: 2 }, { x: 5, north: 2 }, 3, 2)).toBe(true);
    expect(relief.ladders).toEqual([foot]);
    expect(ladderFits(relief, width, foot)).toBe(true);
    for (const tile of accessTiles(relief, width))
      for (const cell of tileCells(width, height, tile)) expect(relief.levelCells[cell]).toBe(before[cell]);
    expect(tileLevels(relief, width)[0]).toBe(2);
  });

  it('shades a shore cliff from the sea surface and takes its direction from the high side', () => {
    const relief = createFlatRelief(3, 1);
    relief.levelCells = levelCellsOf([-4, 2, 0], 3, 1);
    expect(mapCliffEdges(relief, 3, 1, true)).toEqual([
      { id: 'cliff-e-0', x: 1, y: 0, east: true, rise: 2 },
      { id: 'cliff-e-1', x: 2, y: 0, east: true, rise: -2 },
    ]);
  });

  it('draws a round stroke without gaps, at least a tile wide, and never into the sea', () => {
    const [width, height] = [12, 8];
    const relief = createFlatRelief(width, height);
    relief.levelCells = levelCellsOf(Array.from({ length: width * height }, (_, tile) => (tile % width < 2 ? -1 : 0)), width, height);
    // One step from end to end, at a slant, starting in the sea.
    expect(paintElevation(relief, width, height, { x: 0, north: 1.3 }, { x: 10, north: 6.1 }, 0, 1)).toBe(true);
    const cellsWide = width * 4;
    const raised = (column: number) => Array.from({ length: height * 4 }, (_, row) => relief.levelCells[row * cellsWide + column])
      .filter((level) => level === 1).length;
    for (let column = 8; column < 40; column++) expect(raised(column)).toBeGreaterThanOrEqual(4);
    expect([0, 3, 7].map(raised)).toEqual([0, 0, 0]);
    expect(relief.levelCells.filter((level) => level === -1)).toHaveLength(2 * 8 * 16);
    expect(paintElevation(relief, width, height, { x: 4, north: 3.22 }, { x: 4, north: 3.22 }, 0, 1)).toBe(false);
  });

  it('paints, erases, round-trips, and clears pull-up ledges when ground drops to zero', () => {
    const relief = createFlatRelief(4, 2);
    paintElevation(relief, 4, 2, { x: 1.5, north: 0.5 }, { x: 2.5, north: 0.5 }, 0, 2);
    expect(paintCliffLedges(relief, 4, 2, { x: 0.5, north: 0.5 }, { x: 3.5, north: 0.5 }, 0, true)).toBe(true);
    expect(relief.cliffLedges).toBeDefined();
    expect(relief.cliffLedges!.every((ledge, cell) => !ledge || relief.levelCells[cell] > 0)).toBe(true);
    // Low tiles outside the terrace never get ledge marks.
    for (const cell of tileCells(4, 2, 0)) expect(relief.cliffLedges![cell]).toBe(false);
    // Painted terrace cells do get ledge marks.
    const raisedCells = tileCells(4, 2, 1).filter((cell) => relief.levelCells[cell] > 0);
    expect(raisedCells.length).toBeGreaterThan(0);
    for (const cell of raisedCells) expect(relief.cliffLedges![cell]).toBe(true);

    const map = { id: 'test:ledges', name: 'Ledges', version: 1, width: 4, height: 2, baseTilesetId: 'base:terrain',
      tilesetRefs: [], layers: [], entities: [], relief };
    expect(deserializeMap(JSON.parse(JSON.stringify(serializeMap(map)))).relief).toEqual(relief);

    // Lowering the terrace to 0 clears ledges in those cells and omits empty cliffLedges from wire format.
    paintElevation(relief, 4, 2, { x: 0.5, north: 0.5 }, { x: 3.5, north: 0.5 }, 1, 0);
    expect(relief.cliffLedges!.every((ledge) => !ledge)).toBe(true);
    expect(serializeMap(map).relief).not.toHaveProperty('cliffLedges');

    // Painting and right-click erasing back to false.
    paintElevation(relief, 4, 2, { x: 1.5, north: 0.5 }, { x: 2.5, north: 0.5 }, 0, 2);
    expect(paintCliffLedges(relief, 4, 2, { x: 1.5, north: 0.5 }, { x: 1.5, north: 0.5 }, 0, true)).toBe(true);
    expect(paintCliffLedges(relief, 4, 2, { x: 1.5, north: 0.5 }, { x: 1.5, north: 0.5 }, 0, false)).toBe(true);
    expect(relief.cliffLedges!.every((ledge) => !ledge)).toBe(true);
  });
});
