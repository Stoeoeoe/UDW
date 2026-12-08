import { describe, expect, it } from 'vitest';
import type { Anchor, Layer, Map as GameMap, MapTrigger } from '../types/schema';
import { anchorLabel, firstFloor, floorView, onShownFloor, validateMapFloors } from './mapFloors';

const layer = (id: string, floor?: string): Layer =>
  ({ id, name: id, kind: 'visual', visible: true, locked: false, opacity: 1, zOrder: 0, floor }) as Layer;
const anchor = (id: string, floor?: string): Anchor => ({ id, name: id, position: [0, 0], tags: [], floor });
const trigger = (id: string, floor?: string): MapTrigger =>
  ({ id, type: 'location_link', shape: 'rectangle', position: [0, 0], size: [16, 16], floor }) as MapTrigger;

function house(overrides: Partial<GameMap> = {}): GameMap {
  return {
    version: 1,
    id: 'house',
    name: 'House',
    width: 4,
    height: 4,
    baseTilesetId: 'tiles',
    tilesetRefs: ['tiles'],
    metadata: { locationType: 'Indoor' },
    floors: [
      { id: 'ground', name: 'Ground floor' },
      { id: 'upper', name: 'Upper floor' },
    ],
    layers: [layer('walls_ground', 'ground'), layer('walls_upper', 'upper'), layer('collision')],
    entities: [],
    spatialPrimitives: {
      anchors: [anchor('front_door', 'ground'), anchor('landing', 'upper')],
      triggers: [trigger('exit', 'ground'), trigger('stairs_up', 'ground'), trigger('stairs_down', 'upper')],
    },
    locationLinks: [
      { id: 'leave', triggerId: 'exit', targetMapId: 'town', targetAnchorId: 'house_door' },
      { id: 'up', triggerId: 'stairs_up', targetMapId: 'house', targetAnchorId: 'landing' },
    ],
    ...overrides,
  } as GameMap;
}

describe('floorView', () => {
  it('shows what is on the floor and what is on every floor', () => {
    const view = floorView(house(), 'upper');
    expect(view.layers.map(({ id }) => id)).toEqual(['walls_upper', 'collision']);
    expect(view.spatialPrimitives?.anchors?.map(({ id }) => id)).toEqual(['landing']);
    expect(view.spatialPrimitives?.triggers?.map(({ id }) => id)).toEqual(['stairs_down']);
  });

  it('shows the links whose triggers stand on the floor', () => {
    expect(floorView(house(), 'ground').locationLinks?.map(({ id }) => id)).toEqual(['leave', 'up']);
    expect(floorView(house(), 'upper').locationLinks).toEqual([]);
  });

  it('leaves a map without floors as it is', () => {
    const map = house({ floors: undefined });
    expect(floorView(map, null)).toBe(map);
  });
});

describe('floors on new things and in labels', () => {
  it('puts new things on the shown floor unless they name one', () => {
    expect(onShownFloor(anchor('a'), 'upper').floor).toBe('upper');
    expect(onShownFloor(anchor('a', 'ground'), 'upper').floor).toBe('ground');
    expect(onShownFloor(anchor('a'), null).floor).toBeUndefined();
  });

  it('opens on the first floor and names anchors with their floor', () => {
    const map = house();
    expect(firstFloor(map)).toBe('ground');
    expect(anchorLabel(map, anchor('landing', 'upper'))).toBe('landing · Upper floor');
    expect(anchorLabel(map, anchor('hall'))).toBe('hall');
  });
});

describe('validateMapFloors', () => {
  it('accepts an indoor map whose content names its floors', () => {
    expect(() => validateMapFloors(house())).not.toThrow();
  });

  it('accepts a loaded map, which lists each kind of primitive even where it has none', () => {
    const primitives = { paths: undefined, areas: undefined, anchors: [anchor('front_door', 'ground')],
      triggers: undefined, collisions: undefined };
    expect(() => validateMapFloors(house({ spatialPrimitives: primitives }))).not.toThrow();
  });

  it('rejects floors on an outdoor map', () => {
    expect(() => validateMapFloors(house({ metadata: { locationType: 'Outdoor' } }))).toThrow(/only indoor maps/);
  });

  it('rejects content on a floor the map does not have', () => {
    expect(() => validateMapFloors(house({ layers: [layer('attic', 'attic')] }))).toThrow(/'attic'/);
    expect(() => validateMapFloors(house({ floors: undefined }))).toThrow(/has no floors/);
  });

  it('rejects floors sharing an ID', () => {
    const floors = [{ id: 'ground', name: 'A' }, { id: 'ground', name: 'B' }];
    expect(() => validateMapFloors(house({ floors }))).toThrow(/unique ID/);
  });
});
