import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Map as GameMap } from '../types/schema';
import { testMap } from './buildings/mapPlacement.fixture';
import type { GameLight } from './gameLight';
import { createFlatRelief } from './mapElevation';
import { buildRockGeometry, type RockGround } from './rockArt';
import { ROCK_GRID, rockSurface } from './rockMesh';
import { mountainKeys, mountainsOf } from './rockMountains';
import { loadTestRockTypes, rockTypesFor } from './rockType.fixture';

const WIDTH = 32;
const HEIGHT = 6;

const LIGHT: GameLight = { shadowEast: 0.6, shadowNorth: -0.3, shadeEast: 0.6, shadeNorth: 0.3, awayTint: '#8090c0', shadowTint: '#b0c0e0' };

/** A map with one mountain at its west end and one starting `eastFrom` tiles in, each three tiles wide. */
function twoMountains(westLevel: number, eastLevel: number, eastFrom = 26): GameMap {
  const relief = createFlatRelief(WIDTH, HEIGHT);
  relief.rockHeights = Array.from({ length: WIDTH * HEIGHT * 16 }, (_, cell) => {
    const [x, y] = [(cell % (WIDTH * 4)) / 4, Math.floor(cell / (WIDTH * 4)) / 4];
    if (y < 1 || y >= 4) return 0;
    return x >= 2 && x < 5 ? westLevel * 16 : x >= eastFrom && x < eastFrom + 3 ? eastLevel * 16 : 0;
  });
  relief.rockTypes = rockTypesFor(relief.rockHeights);
  return { ...testMap('test:mountains', []), width: WIDTH, height: HEIGHT, relief };
}

/** The keys of the mountains at the map's west and east end. */
function keysOf(map: GameMap, light = LIGHT, ground: RockGround | null = null) {
  const surface = rockSurface(map)!;
  const { at } = mountainsOf(surface);
  const keys = mountainKeys(surface, light, ground);
  const middle = 3 * ROCK_GRID * surface.columns;
  const numbers = Array.from(at.subarray(middle, middle + surface.columns)).filter(Boolean);
  return { west: keys[numbers[0]], east: keys[numbers[numbers.length - 1]] };
}

function painted(texelX: number): RockGround {
  const data = new Uint8Array(WIDTH * 16 * HEIGHT * 16 * 4);
  data[(40 * WIDTH * 16 + texelX) * 4] = 200;
  return { texture: new THREE.DataTexture(data, WIDTH * 16, HEIGHT * 16), width: WIDTH, height: HEIGHT };
}

describe('mountainKeys', () => {
  beforeEach(loadTestRockTypes);

  it('stays the same for a mountain far from the one that changed', () => {
    const [before, after] = [keysOf(twoMountains(2, 2)), keysOf(twoMountains(3, 2))];
    expect(after.west).not.toBe(before.west);
    expect(after.east).toBe(before.east);
  });

  it('changes for a mountain the changed one stands close to', () => {
    expect(keysOf(twoMountains(3, 2, 8)).east).not.toBe(keysOf(twoMountains(2, 2, 8)).east);
  });

  it('changes for a mountain a far but high one throws its shadow over', () => {
    const long = { ...LIGHT, shadowEast: 4 };
    expect(keysOf(twoMountains(7, 2), long).east).not.toBe(keysOf(twoMountains(6, 2), long).east);
  });

  it('changes with the ground painted beside the mountain, and only there', () => {
    const [before, after] = [keysOf(twoMountains(2, 2), LIGHT, painted(0)), keysOf(twoMountains(2, 2), LIGHT, painted(27 * 16))];
    expect(after.east).not.toBe(before.east);
    const between = keysOf(twoMountains(2, 2), LIGHT, painted(15 * 16));
    expect(between.east).toBe(before.east);
  });

  it('changes with the light', () => {
    expect(keysOf(twoMountains(2, 2), { ...LIGHT, awayTint: '#ffffff' }).west).not.toBe(keysOf(twoMountains(2, 2)).west);
  });
});

describe('the geometry of one mountain', () => {
  beforeEach(loadTestRockTypes);

  it('splits the whole rock between the mountains', () => {
    const surface = rockSurface(twoMountains(2, 2))!;
    const corners = (geometry: THREE.BufferGeometry) => {
      const { array } = geometry.getAttribute('position');
      return Array.from({ length: array.length / 9 }, (_, i) => array.slice(9 * i, 9 * i + 9).join());
    };
    const parts = mountainsOf(surface).points.slice(1).flatMap((_, i) => corners(buildRockGeometry(surface, i + 1)));
    expect(parts.sort()).toEqual(corners(buildRockGeometry(surface)).sort());
  });
});
