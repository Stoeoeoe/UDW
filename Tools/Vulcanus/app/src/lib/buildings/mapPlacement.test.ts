import { describe, expect, it } from 'vitest';
import { farmhouse } from './farmhouse.fixture';
import { buildingLayer, testMap } from './mapPlacement.fixture';
import {
  buildingInstanceAt,
  exteriorFootprint,
  footprintCollisionCells,
  placementOrigin,
  placementRefusal,
} from './mapPlacement';

describe('placing buildings on maps', () => {
  it('measures the exterior around the massing blocks', () => {
    expect(exteriorFootprint(farmhouse().massing!)).toEqual({ width: 6, depth: 4 });
    const wing = { ...farmhouse().massing!.blocks[0], id: 'wing', x: 6, y: 1, width: 2, depth: 2 };
    expect(exteriorFootprint({ blocks: [...farmhouse().massing!.blocks, wing] })).toEqual({ width: 8, depth: 4 });
  });

  it('refuses a building without massing, which has no exterior', () => {
    const plan = { ...farmhouse(), massing: undefined };
    expect(placementRefusal([], testMap('test:farm', [buildingLayer()]), plan)).toBe(
      'Author the massing of Farmhouse before placing it.',
    );
  });

  it('puts the door under the pointer, in the bottom row of the footprint', () => {
    expect(placementOrigin(farmhouse(), { x: 10, y: 12 })).toEqual({ x: 6, y: 9 });
  });

  it('finds a building only inside its ground footprint', () => {
    const layer = buildingLayer([{ id: 'a', buildingId: 'test:farmhouse', x: 4, y: 6 }]);
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 4, y: 6 })?.id).toBe('a');
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 9, y: 9 })?.id).toBe('a');
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 4, y: 5 })).toBeUndefined();
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 4, y: 10 })).toBeUndefined();
    expect(buildingInstanceAt(layer, [farmhouse()], { x: 10, y: 9 })).toBeUndefined();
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
    expect(cells).toHaveLength(6 * 4 - 1);
    expect(cells).not.toContainEqual({ x: 14, y: 23 });
    expect(cells).toContainEqual({ x: 15, y: 23 });
  });
});
