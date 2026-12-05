import { describe, expect, it } from 'vitest';
import { farmhouse } from './farmhouse.fixture';
import { buildingLayer, testMap } from './mapPlacement.fixture';
import {
  buildingInstanceAt,
  footprintCollisionCells,
  placementOrigin,
  placementRefusal,
} from './mapPlacement';

describe('placing buildings on maps', () => {
  it('puts the door under the pointer, in the bottom row of the footprint', () => {
    expect(placementOrigin(farmhouse(), { x: 10, y: 12 })).toEqual({ x: 4, y: 5 });
  });

  it('finds a building only inside its ground footprint', () => {
    const layer = buildingLayer([{ id: 'a', buildingId: 'test:farmhouse', x: 4, y: 6 }]);
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 4, y: 6 })?.id).toBe('a');
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 12, y: 13 })?.id).toBe('a');
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 4, y: 5 })).toBeUndefined();
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 4, y: 14 })).toBeUndefined();
  });

  it('places a building with an interior once in the project', () => {
    const withInterior = { ...farmhouse(), interiorMapId: 'test:farmhouse_inside' };
    const elsewhere = testMap('test:village', [
      buildingLayer([{ id: 'a', buildingId: 'test:farmhouse', x: 0, y: 3 }]),
    ]);
    const here = testMap('test:farm', [buildingLayer()]);
    expect(placementRefusal([here, elsewhere], here, withInterior)).toBe(
      'Farmhouse is already placed on village. A building with an interior can be placed once.',
    );
    expect(placementRefusal([here], here, withInterior)).toBeNull();
    expect(placementRefusal([here, elsewhere], here, farmhouse())).toBeNull();
  });

  it('collides on the whole footprint except the entrance', () => {
    const cells = footprintCollisionCells(farmhouse(), {
      id: 'a',
      buildingId: 'test:farmhouse',
      x: 10,
      y: 20,
    });
    expect(cells).toHaveLength(9 * 8 - 1);
    expect(cells).not.toContainEqual({ x: 16, y: 27 });
    expect(cells).toContainEqual({ x: 17, y: 27 });
  });
});
