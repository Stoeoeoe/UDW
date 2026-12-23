import { levelCellsOf } from './reliefCells';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { placeBakedExterior } from './mapGamePlaced';
import { testMap } from './buildings/mapPlacement.fixture';
import type { Building } from '../types/building';

describe('a baked building in the game view', () => {
  it('stands on the level of its entrance tile, its mesh origin at the footprint’s south-west corner', () => {
    // Four by four tiles; the north half is at level 2.
    const map = { ...testMap('test:hill', []), width: 4, height: 4 };
    map.relief = { levelCells: levelCellsOf([0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2], 4, 4), slopes: new Array(16).fill(0), ladders: [] };
    // Two tiles deep, its door in the south row.
    const building = { name: 'Hut', massing: { entrance: { id: 'door', x: 1, y: 1, side: 'south' } } } as unknown as Building;
    const baked = { geometry: new THREE.BufferGeometry(), texture: new THREE.Texture(), origin: { x: 0, y: 2 } };
    // Placed with its north-west tile at column 1, row 0: the door is on row 1, a level-2 tile.
    const mesh = placeBakedExterior(map, baked, building, { x: 1, y: 0 });
    // The south edge is at row 2, two tiles north of the map's south edge.
    expect(mesh.position.toArray()).toEqual([1, 2, -2]);
  });
});
