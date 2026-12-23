import { beforeEach, expect, it, vi } from 'vitest';
import type { Map as GameMap } from '../types/schema';
import { testMap } from './buildings/mapPlacement.fixture';
import { createFlatRelief } from './mapElevation';
import { buildRockSurface } from './rockMesh';
import './rockSurface.worker';
import { prepareRockSurface, rockSurface } from './rockSurfaces';
import { loadTestRockTypes, rockTypesFor, TEST_ROCK_TYPE, TEST_TALL_ROCK_TYPE } from './rockType.fixture';

// Runs the worker's own code here, with messages copied as they are between threads.
vi.mock('./rockSurface.worker?worker', () => ({
  default: class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    postMessage(message: unknown) {
      vi.spyOn(self, 'postMessage').mockImplementation((answer: unknown) => this.onmessage!({ data: structuredClone(answer) }));
      self.onmessage!({ data: structuredClone(message) } as MessageEvent);
    }
  },
}));

beforeEach(loadTestRockTypes);

function hill(rockType = TEST_ROCK_TYPE.id): GameMap {
  const relief = createFlatRelief(8, 4);
  relief.rockHeights = Array.from({ length: 8 * 4 * 16 }, (_, cell) => (cell % 32 > 8 && cell % 32 < 20 ? 40 : 0));
  relief.rockTypes = rockTypesFor(relief.rockHeights, rockType);
  return { ...testMap('test:hill', []), width: 8, height: 4, relief };
}

it('gives the rock built in the background, the same as built at once', async () => {
  const map = hill();
  await prepareRockSurface(map);
  const surface = rockSurface(map)!;
  const direct = buildRockSurface(map, [TEST_ROCK_TYPE, TEST_TALL_ROCK_TYPE])!;
  // As text, since copied arrays are of another kind in the test's own window.
  const text = (value: unknown) => JSON.stringify(value, (_, field) => (ArrayBuffer.isView(field) ? Array.from(field as Float32Array) : field));
  expect(Object.keys(surface)).toEqual(Object.keys(direct));
  for (const field of Object.keys(direct) as (keyof typeof direct)[]) expect(text(surface[field]) === text(direct[field]), field).toBe(true);
  expect(rockSurface({ ...map, relief: { ...map.relief! } })).toBe(surface);
});

it('says why rock could not be built in the background', async () => {
  await expect(prepareRockSurface(hill('test:unknown'))).rejects.toThrow("'test:unknown'");
});
