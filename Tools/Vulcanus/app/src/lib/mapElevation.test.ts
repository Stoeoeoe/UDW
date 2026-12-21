import { describe, expect, it } from 'vitest';
import { islandSlope } from './islandRelief';
import type { MapRelief } from '../types/schema';
import { redoEditorChange, undoEditorChange, useEditorStore } from '../store/useEditorStore';
import {
  createElevationLayer,
  createFlatRelief,
  eraseElevationAccess,
  ladderFits,
  mapCliffCollisions,
  mapCliffEdges,
  paintElevation,
  paintRock,
  placeElevationRamp,
  validateMapRelief,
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
      paintElevation(next, 6, 4, { x: 1, y: 2 }, { x: 4, y: 2 }, 0, 1);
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

  it('paints a continuous terrace edge without turning the island shore into land', () => {
    const relief = createFlatRelief(6, 3);
    relief.levels[7] = -2;
    expect(paintElevation(relief, 6, 3, { x: 0, y: 1 }, { x: 5, y: 1 }, 0, 1)).toBe(true);
    expect(relief.levels.slice(6, 12)).toEqual([1, -2, 1, 1, 1, 1]);
    expect(relief.levels.slice(12)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('opens the north ramp through a one-level cliff and restores the cliff when erased', () => {
    const width = 3;
    const height = 5;
    const relief = createFlatRelief(width, height);
    relief.levels.fill(1, width * 2);
    const foot = { x: 1, y: 1 };
    const cliff = 'cliff-n-4';
    const collisions = () => mapCliffCollisions(relief, width, height, 16);
    expect(collisions().some(({ id }) => id === cliff)).toBe(true);
    expect(placeElevationRamp(relief, width, foot, 'north')).toBe(true);
    expect(relief.slopes[4]).toBe(islandSlope.risesNorthLower);
    expect(relief.slopes[7]).toBe(islandSlope.risesNorthUpper);
    expect(relief.levels[7]).toBe(0);
    expect(collisions().some(({ id }) => id === cliff)).toBe(false);
    expect(eraseElevationAccess(relief, width, { x: 1, y: 2 })).toBe(true);
    expect(relief.slopes.every((slope) => slope === islandSlope.flat)).toBe(true);
    expect(collisions().some(({ id }) => id === 'cliff-n-7')).toBe(true);
  });

  it('requires a straight, one-level cliff for a ladder and removes one when the landing is repainted', () => {
    const width = 5;
    const height = 4;
    const relief = createFlatRelief(width, height);
    relief.levels.fill(1, width * 2);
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
    paintElevation(relief, width, height, { x: 2, y: 3 }, { x: 2, y: 3 }, 0, 2);
    expect(relief.ladders).toEqual([]);
  });

  it('paints rock on land only, clearing the ramps and ladders it covers, and keeps rock off new ramps and ladders', () => {
    const width = 7;
    const height = 5;
    const relief = createFlatRelief(width, height);
    relief.levels.fill(1, width * 2);
    relief.levels[0] = -1;
    const foot = { x: 4, y: 1 };
    relief.ladders.push(foot);
    expect(placeElevationRamp(relief, width, { x: 1, y: 1 }, 'north')).toBe(true);
    expect(relief.ladders).toEqual([foot]);

    // Rock on the water in the corner, and along the top of the ramp and the ladder.
    expect(paintRock(relief, width, height, { x: 0, y: 0 }, { x: 0, y: 0 }, 0, true)).toBe(false);
    expect(paintRock(relief, width, height, { x: 1, y: 2 }, { x: 4, y: 2 }, 0, true)).toBe(true);
    expect(relief.rock?.slice(14, 21)).toEqual([0, 1, 1, 1, 1, 0, 0]);
    expect(relief.slopes.every((slope) => slope === islandSlope.flat)).toBe(true);
    expect(relief.ladders).toEqual([]);
    expect(ladderFits(relief, width, foot)).toBe(false);
    expect(placeElevationRamp(relief, width, { x: 1, y: 1 }, 'north')).toBe(false);

    expect(paintRock(relief, width, height, { x: 1, y: 2 }, { x: 4, y: 2 }, 0, false)).toBe(true);
    expect(relief.rock?.every((rock) => rock === 0)).toBe(true);
    expect(ladderFits(relief, width, foot)).toBe(true);
  });

  it.each([
    ['a missing flag', (relief: MapRelief) => relief.rock!.pop(), 'a rock flag of 0 or 1 per tile'],
    ['rock on water', (relief: MapRelief) => { relief.levels[1] = -1; }, 'rock on water or a ramp at tile 1,0'],
    ['a ladder on rock', (relief: MapRelief) => relief.ladders.push({ x: 1, y: 0 }), 'a ladder at 1,0 on rock'],
  ])('refuses %s', (_, defect, message) => {
    const relief = createFlatRelief(3, 3);
    relief.rock = [0, 1, 0, 0, 0, 0, 0, 0, 0];
    validateMapRelief(relief, 3, 3, 'test:rock');
    defect(relief);
    expect(() => validateMapRelief(relief, 3, 3, 'test:rock')).toThrow(message);
  });

  it('shades a shore cliff from the sea surface and takes its direction from the high side', () => {
    const relief = createFlatRelief(3, 1);
    relief.levels = [-4, 2, 0];
    expect(mapCliffEdges(relief, 3, 1, true)).toEqual([
      { id: 'cliff-e-0', x: 1, y: 0, east: true, rise: 2 },
      { id: 'cliff-e-1', x: 2, y: 0, east: true, rise: -2 },
    ]);
  });
});
