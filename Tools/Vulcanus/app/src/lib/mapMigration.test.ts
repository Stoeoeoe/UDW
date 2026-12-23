import { describe, expect, it } from 'vitest';
import { deserializeMap, serializeMap } from './mapMigration';
import type { Map } from '../types/schema';

describe('mapMigration', () => {
  it('serializes outdoor maps without layers and preserves objects, stamps, and groups on round-trip', () => {
    const map: Map = {
      version: 1,
      id: 'base:forest',
      name: 'Forest',
      width: 8,
      height: 8,
      baseTilesetId: 'base:village',
      tilesetRefs: ['base:village'],
      layers: [
        {
          id: 'objects',
          name: 'Objects',
          kind: 'object',
          visible: true,
          locked: false,
          opacity: 1,
          zOrder: 1,
          objectInstances: [
            {
              id: 'inst_tree',
              objectId: 'test:oak_tree',
              x: 3,
              y: 5,
            },
          ],
        },
      ],
      entities: [],
    };

    const serialized = serializeMap(map);
    expect(serialized.format).toBe('outdoor');
    expect(serialized).not.toHaveProperty('layers');
    expect(serialized).not.toHaveProperty('spatialPrimitives');
    if (serialized.format === 'outdoor') {
      expect(serialized.objects).toEqual([
        { id: 'inst_tree', objectId: 'test:oak_tree', x: 3, y: 5, group: 'Objects' },
      ]);
    }

    const roundTripped = deserializeMap(serialized);
    const objectLayer = roundTripped.layers.find((layer) => layer.kind === 'object');
    expect(objectLayer?.objectInstances).toEqual([
      { id: 'inst_tree', objectId: 'test:oak_tree', x: 3, y: 5, group: 'Objects' },
    ]);
  });

  it('serializes indoor maps with format indoor, layers, and top-level anchors/triggers/collisions', () => {
    const map: Map = {
      format: 'indoor',
      version: 1,
      id: 'base:cottage',
      name: 'Cottage',
      width: 8,
      height: 8,
      baseTilesetId: 'base:village',
      tilesetRefs: ['base:village'],
      metadata: { locationType: 'Indoor' },
      layers: [
        {
          id: 'objects',
          name: 'Objects',
          kind: 'object',
          visible: true,
          locked: false,
          opacity: 1,
          zOrder: 1,
          objectInstances: [{ id: 'inst_table', objectId: 'test:table', x: 2, y: 4 }],
        },
      ],
      entities: [],
      spatialPrimitives: {
        anchors: [{ id: 'entry', name: 'Entry', position: [16, 16], tags: [] }],
        triggers: [],
        collisions: [],
      },
    };

    const serialized = serializeMap(map);
    expect(serialized.format).toBe('indoor');
    expect(serialized).not.toHaveProperty('spatialPrimitives');
    if (serialized.format === 'indoor') {
      expect(serialized.layers[0].objectInstances).toEqual(map.layers[0].objectInstances);
      expect(serialized.anchors).toEqual(map.spatialPrimitives!.anchors);
    }

    const roundTripped = deserializeMap(serialized);
    expect(roundTripped.format).toBe('indoor');
    expect(roundTripped.layers[0].objectInstances).toEqual(map.layers[0].objectInstances);
    expect(roundTripped.spatialPrimitives?.anchors).toEqual(map.spatialPrimitives!.anchors);
  });

  it('round-trips outdoor rockPieces even without rockHeights and validates malformed entries', () => {
    const map: Map = {
      version: 1,
      id: 'base:stacks',
      name: 'Stacks',
      width: 8,
      height: 8,
      baseTilesetId: 'base:village',
      tilesetRefs: ['base:village'],
      relief: {
        levelCells: new Array(64 * 16).fill(-1),
        slopes: new Array(64).fill(0),
        ladders: [],
        rockPieces: [
          {
            id: 'piece-1',
            x: 3.5,
            y: 4.25,
            baseY: -0.5,
            shape: 'stack',
            rockTypeId: 'base:sea-boulder',
            radius: 1.2,
            height: 4.5,
            rotation: 0.75,
            seed: 42,
          },
        ],
      },
      layers: [],
      entities: [],
    };

    const serialized = serializeMap(map);
    const roundTripped = deserializeMap(serialized);
    expect(roundTripped.relief?.rockHeights).toBeUndefined();
    expect(roundTripped.relief?.rockPieces).toEqual(map.relief?.rockPieces);

    const bad = structuredClone(serialized) as any;
    bad.relief.rockPieces[0].radius = -1;
    expect(() => deserializeMap(bad)).toThrow(/invalid rock piece/i);
  });
});
