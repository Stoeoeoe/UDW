import { levelCellsOf } from './reliefCells';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildMapGameMesh, surfaceHeight } from './mapGameMesh';
import { pickGameView } from './mapGamePick';
import { testMap } from './buildings/mapPlacement.fixture';

// One column of four tiles from the south: sea, a level-0 tile, a level-2 tile, then a level-0 tile behind it.
function column() {
  const map = { ...testMap('test:column', []), width: 1, height: 4 };
  map.relief = { levelCells: levelCellsOf([-1, 0, 2, 0], 1, 4), slopes: [0, 0, 0, 0], ladders: [] };
  return map;
}

function terrain(map: ReturnType<typeof column>) {
  const mesh = buildMapGameMesh(map, [], 16);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
}

describe('picking in the game view', () => {
  const map = column();
  const mesh = terrain(map);
  // Flat view rows count from the north: the level-2 tile is row 1, the sea row 3.
  const pick = (x: number, y: number) => pickGameView(mesh, { x, y }, map, 16);

  it('finds the top under the cursor, its height lifting it up the screen', () => {
    // The level-0 tile spans north 1 to 2 and shows at screen y 1 to 2.
    const low = pick(0.5, 1.5)!;
    expect(low.x).toBeCloseTo(8);
    expect(low.y).toBeCloseTo(2.5 * 16);
    // The level-2 tile spans north 2 to 3 and shows two tiles higher, at screen y 4 to 5.
    expect(pick(0.5, 4.5)!.y).toBeCloseTo(1.5 * 16);
  });

  it('gives a wall to the ground on top of it', () => {
    // The wall up to the level-2 tile stands at north 2, from height 0 to 2: screen y 2 to 4.
    const hit = pick(0.25, 3)!;
    expect(Math.floor(hit.y / 16)).toBe(1);
  });

  it('cannot reach ground hidden behind the wall', () => {
    // The level-0 tile behind spans north 3 to 4, screen y 3 to 4: all behind the wall.
    for (const y of [3.1, 3.5, 3.9]) expect(Math.floor(pick(0.5, y)!.y / 16)).toBe(1);
  });

  it('finds the sea, and nothing off the map', () => {
    expect(Math.floor(pick(0.5, 0.5)!.y / 16)).toBe(3);
    expect(pick(-0.5, 1.5)).toBeNull();
    expect(pick(1.5, 1.5)).toBeNull();
  });

  it('reads the surface height at a point', () => {
    expect(surfaceHeight(map, 0.5, 2.5)).toBe(2);
    expect(surfaceHeight(map, 0.5, 0.5)).toBeLessThan(0);
  });

  it('picks a standing sprite where the flat view shows the same spot of it', () => {
    // Three tiles tall, standing on the level-0 tile's south edge (north 1): it shows at screen y 1 to 4, in front of
    // the wall.
    const sprite = new THREE.Mesh(new THREE.PlaneGeometry(1, 3));
    sprite.position.set(0.5, 1.5, -1);
    sprite.userData.base = 0;
    const placed = new THREE.Group().add(sprite);
    placed.updateMatrixWorld();
    // Two and a half tiles up the sprite is 3.5 tiles north in the flat view: row 0.
    expect(pickGameView(mesh, { x: 0.5, y: 3.5 }, map, 16, placed)!.y).toBeCloseTo(0.5 * 16);
  });

  it('picks a building as its entrance tile', () => {
    // A block over the level-0 tile, three tiles tall: its front shows at screen y 1 to 4.
    const block = new THREE.Mesh(new THREE.BoxGeometry(1, 3, 1));
    block.position.set(0.5, 1.5, -1.5);
    block.userData.pickAt = { x: 0.5, north: 1.5 };
    const placed = new THREE.Group().add(block);
    placed.updateMatrixWorld();
    expect(pickGameView(mesh, { x: 0.5, y: 3.5 }, map, 16, placed)).toEqual({ x: 8, y: 2.5 * 16 });
  });
});
