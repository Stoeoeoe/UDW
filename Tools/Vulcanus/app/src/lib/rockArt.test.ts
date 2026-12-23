import { beforeEach, describe, expect, it } from 'vitest';
import { buildRockGeometry, rockTypeGeometry } from './rockArt';
import { createElevationLayer, createFlatRelief } from './mapElevation';
import { testMap } from './buildings/mapPlacement.fixture';
import { rockSurface } from './rockSurfaces';
import { loadTestRockTypes, rockTypesFor, TEST_TALL_ROCK_TYPE } from './rockType.fixture';
import type { Map as GameMap } from '../types/schema';

// Six by six tiles at level 0, with rock four levels high over the middle four by four tiles.
function plateau(): GameMap {
  const map = { ...testMap('test:plateau', []), width: 6, height: 6 };
  map.layers = [createElevationLayer([])];
  map.relief = { ...createFlatRelief(6, 6), rockHeights: new Array(6 * 6 * 16).fill(0) };
  for (let row = 4; row < 20; row++) for (let column = 4; column < 20; column++) map.relief.rockHeights![row * 24 + column] = 64;
  map.relief.rockTypes = rockTypesFor(map.relief.rockHeights!);
  return map;
}

beforeEach(loadTestRockTypes);

describe('the rock geometry', () => {
  it('shows the ground on its broad flat top and rock on its steep sides', () => {
    const map = plateau();
    const geometry = buildRockGeometry(rockSurface(map)!);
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
  });

  it('gives each rock type its own share on the same surface, until the surface is freed', () => {
    const map = plateau();
    const types = map.relief!.rockTypes!;
    // The eastern half is another type.
    for (let cell = 0; cell < types.length; cell++) if (types[cell] && cell % 24 >= 12) types[cell] = TEST_TALL_ROCK_TYPE.id;
    const rock = rockSurface(map)!;
    const geometry = buildRockGeometry(rock);
    const own = rock.types.map((_, index) => rockTypeGeometry(geometry, index));
    expect(own).toHaveLength(2);
    const shares = own.map((each) => each.getAttribute('share'));
    for (let vertex = 0; vertex < geometry.getAttribute('position').count; vertex++) {
      expect(shares[0].getX(vertex) + shares[1].getX(vertex)).toBeCloseTo(1, 4);
      expect(shares[1].getY(vertex)).toBeCloseTo(shares[0].getX(vertex), 4);
    }
    expect(own.every((each) => each.getAttribute('position') === geometry.getAttribute('position'))).toBe(true);
    let freed = 0;
    for (const each of own) each.addEventListener('dispose', () => freed++);
    geometry.dispose();
    expect(freed).toBe(2);
  });
});
