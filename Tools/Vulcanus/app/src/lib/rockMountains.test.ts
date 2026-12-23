import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Map as GameMap, RockPiece } from '../types/schema';
import { useTerrainStore } from '../store/useTerrainStore';
import { testMap } from './buildings/mapPlacement.fixture';
import type { GameLight } from './gameLight';
import { createFlatRelief } from './mapElevation';
import { buildRockGeometry, type RockGround, type RockVegetation } from './rockArt';
import { ROCK_GRID } from './rockMesh';
import { rockSurface } from './rockSurfaces';
import { mountainKeys, mountainShapes, mountainsOf, pieceKeys } from './rockMountains';
import { buildRockPieces } from './rockPieces';
import { loadTestRockTypes, rockTypesFor, TEST_TALL_ROCK_TYPE } from './rockType.fixture';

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

  it('stays the same when another mountain takes a rock type new to the map', () => {
    const map = twoMountains(2, 2);
    const before = keysOf(map);
    const rockTypes = map.relief!.rockTypes!.map((type, cell) => (type && cell % (WIDTH * 4) > 80 ? TEST_TALL_ROCK_TYPE.id : type));
    const after = keysOf({ ...map, relief: { ...map.relief!, rockTypes } });
    expect(after.east).not.toBe(before.east);
    expect(after.west).toBe(before.west);
  });

  it('changes with the light', () => {
    expect(keysOf(twoMountains(2, 2), { ...LIGHT, awayTint: '#ffffff' }).west).not.toBe(keysOf(twoMountains(2, 2)).west);
  });
});

describe('mountainShapes', () => {
  beforeEach(loadTestRockTypes);

  it('leaves out what stands beside a mountain', () => {
    const [before, after] = [2, 3].map((level) => mountainShapes(rockSurface(twoMountains(level, 2, 8))!).map(({ text }) => text));
    // The first entry is empty and belongs to no mountain.
    expect(after.filter((text) => before.includes(text))).toHaveLength(2);
  });
});

/** A rock placed `x` tiles from the west. */
function placed(x: number, height = 1): RockPiece {
  const rockTypeId = useTerrainStore.getState().palette!.rockTypes![0].id;
  return { id: `test:rock-${x}`, x, y: 3, baseY: 0, shape: 'boulder', rockTypeId, radius: 1, height, rotation: 0, seed: 7 };
}

const built = (...pieces: RockPiece[]) => buildRockPieces(pieces, useTerrainStore.getState().palette!.rockTypes!);

/** The vegetation brush set to `lush` on one tile. */
function lushAt(tileX: number): RockVegetation {
  const values = new Array<number>(WIDTH * HEIGHT * 16).fill(1);
  values[(HEIGHT * 4 - 1 - 3 * 4) * WIDTH * 4 + tileX * 4] = 2;
  return { values, width: WIDTH, height: HEIGHT };
}

describe('rock placed on its own and plants painted on rock', () => {
  beforeEach(loadTestRockTypes);

  it('changes only the mountain a placed rock stands close to', () => {
    const surface = rockSurface(twoMountains(2, 2))!;
    const [before, after] = [mountainKeys(surface, LIGHT, null), mountainKeys(surface, LIGHT, null, null, built(placed(7)))];
    expect(after.map((key, i) => key === before[i])).toEqual([true, false, true]);
  });

  it('changes only the mountain plants were painted on', () => {
    const surface = rockSurface(twoMountains(2, 2))!;
    const [before, after] = [mountainKeys(surface, LIGHT, null), mountainKeys(surface, LIGHT, null, lushAt(3))];
    expect(after.map((key, i) => key === before[i])).toEqual([true, false, true]);
  });

  it('keeps a placed rock when something far from it changes', () => {
    const keys = (west: number, ...pieces: RockPiece[]) => pieceKeys(built(...pieces), rockSurface(twoMountains(west, 2)), LIGHT, null, null);
    const before = keys(2, placed(17), placed(8));
    const after = keys(3, placed(17), placed(8, 1.5));
    expect(after.map((key, i) => key === before[i])).toEqual([true, false]);
  });

  it('gives a placed rock a key on a map without painted rock', () => {
    const [low, high] = [1, 2].map((height) => pieceKeys(built(placed(8, height)), null, LIGHT, null, null)[0]);
    expect(low).not.toBe(high);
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
