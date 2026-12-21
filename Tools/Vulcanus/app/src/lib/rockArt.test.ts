import { describe, expect, it } from 'vitest';
import { buildRockGeometry } from './rockArt';
import { createElevationLayer, createFlatRelief } from './mapElevation';
import { testMap } from './buildings/mapPlacement.fixture';
import { rockSurface } from './rockMesh';
import type { Map as GameMap } from '../types/schema';

// Six by six tiles at level 0, with rock four levels high over the middle four by four tiles.
function plateau(): GameMap {
  const map = { ...testMap('test:plateau', []), width: 6, height: 6 };
  map.layers = [createElevationLayer([])];
  map.relief = { ...createFlatRelief(6, 6), rockHeights: new Array(6 * 6 * 16).fill(0) };
  for (let row = 4; row < 20; row++) for (let column = 4; column < 20; column++) map.relief.rockHeights![row * 24 + column] = 64;
  return map;
}

describe('the rock geometry', () => {
  it('shows the ground on its broad flat top and rock on its steep sides', () => {
    const map = plateau();
    // Every cell's ground is the same red.
    const ground = new Float32Array(24 * 24 * 3).fill(0);
    for (let cell = 0; cell < 24 * 24; cell++) ground[cell * 3] = 1;
    const geometry = buildRockGeometry(map, rockSurface(map)!, ground);
    const position = geometry.getAttribute('position');
    const top = geometry.getAttribute('top');
    const vertices = Array.from({ length: position.count }, (_, i) =>
      ({ x: position.getX(i), height: position.getY(i), north: -position.getZ(i), top: top.getX(i) }));
    // Two triangles a grid square.
    expect(position.count % 6).toBe(0);
    const middle = vertices.filter(({ x, north }) => Math.abs(x - 3) < 0.5 && Math.abs(north - 3) < 0.5);
    expect(middle.every((vertex) => vertex.top === 1 && Math.abs(vertex.height - 4) < 0.3)).toBe(true);
    // Halfway down a side, it is rock.
    expect(vertices.some(({ height, top: flag }) => height > 1 && height < 3 && flag === 0)).toBe(true);
    expect(Array.from(geometry.getAttribute('ground').array.slice(0, 3))).toEqual([1, 0, 0]);
  });
});
