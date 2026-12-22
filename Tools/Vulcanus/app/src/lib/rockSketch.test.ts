import { beforeAll, describe, expect, it } from 'vitest';
import type { Map as GameMap } from '../types/schema';
import { useTerrainStore } from '../store/useTerrainStore';
import { testMap } from './buildings/mapPlacement.fixture';
import { createFlatRelief } from './mapElevation';
import { buildRockGeometry } from './rockArt';
import { rockSurface } from './rockMesh';
import { mountainsOf, withoutMountains } from './rockMountains';
import { TEST_ROCK_TYPE } from './rockType.fixture';
import { sketchRock } from './rockSketch';

const WIDTH = 16;
const HEIGHT = 5;
const CELLS_WIDE = WIDTH * 4;

/** Flat ground with rock of the given levels on blocks of tiles, each from its south-west tile. */
function rocky(...blocks: [x: number, y: number, wide: number, high: number, level: number][]): GameMap {
  const relief = createFlatRelief(WIDTH, HEIGHT);
  relief.rockHeights = new Array<number>(CELLS_WIDE * HEIGHT * 4).fill(0);
  for (const [x, y, wide, high, level] of blocks)
    for (let cy = y * 4; cy < (y + high) * 4; cy++)
      for (let cx = x * 4; cx < (x + wide) * 4; cx++) relief.rockHeights[(HEIGHT * 4 - 1 - cy) * CELLS_WIDE + cx] = level * 16;
  relief.rockTypes = relief.rockHeights.map((height) => (height ? TEST_ROCK_TYPE.id : ''));
  return { ...testMap('test:rocky', []), width: WIDTH, height: HEIGHT, relief };
}

const WEST: [number, number, number, number, number] = [1, 1, 3, 3, 2];
const EAST: [number, number, number, number, number] = [11, 1, 3, 3, 2];

describe('sketchRock', () => {
  beforeAll(() => {
    const palette = useTerrainStore.getState().palette;
    useTerrainStore.setState({ palette: { ...palette!, rockTypes: [TEST_ROCK_TYPE] } });
  });

  it('covers new rock, as high as painted inside and down to the ground at the edge', () => {
    const { geometry, heightAt, finished } = sketchRock(rocky([1, 1, 1, 1, 2]), rocky(), [TEST_ROCK_TYPE]);
    expect(finished).toBeNull();
    expect(geometry.getIndex()!.count).toBe(16 * 6);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.toArray()).toEqual([1, 0, -2]);
    expect(geometry.boundingBox!.max.toArray()).toEqual([2, 2, -1]);
    expect(heightAt(1.5, 1.5)).toBeCloseTo(2);
    expect(heightAt(1, 1.5)).toBeCloseTo(0);
    expect(heightAt(0.5, 0.5)).toBe(0);
  });

  it('shades the lit west side lighter than the east side', () => {
    const colors = sketchRock(rocky([1, 1, 1, 1, 2]), rocky(), [TEST_ROCK_TYPE]).geometry.getAttribute('color');
    // The second row of cells from the south: its first cell faces west, its last east.
    expect(colors.getX(4 * 4)).toBeGreaterThan(colors.getX(7 * 4));
  });

  it('sketches only the changed mountain, and leaves just that one out of the finished rock', () => {
    const before = rocky(WEST, EAST);
    const { geometry, heightAt, finished } = sketchRock(rocky([1, 1, 3, 3, 3], EAST), before, [TEST_ROCK_TYPE]);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.x).toBe(1);
    expect(geometry.boundingBox!.max.x).toBe(4);
    expect(heightAt(2.5, 2.5)).toBeCloseTo(3);
    // Over the other mountain, the height is the finished rock's.
    const surface = rockSurface(before)!;
    expect(heightAt(12.5, 2.5)).toBeCloseTo(surface.heights[20 * surface.columns + 100]);

    const whole = buildRockGeometry(surface);
    const rest = withoutMountains(whole, finished!.mountains, finished!.replaced);
    const east = (index: number) => whole.getAttribute('position').getX(index) > WIDTH / 2;
    const all = Array.from({ length: whole.getAttribute('position').count }, (_, index) => index);
    expect(Array.from(rest.getIndex()!.array)).toEqual(all.filter(east));
  });

  it('replaces both mountains once rock joins them', () => {
    const { geometry, finished } = sketchRock(rocky(WEST, EAST, [4, 2, 7, 1, 1]), rocky(WEST, EAST), [TEST_ROCK_TYPE]);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.x).toBe(1);
    expect(geometry.boundingBox!.max.x).toBe(14);
    expect(finished!.replaced.size).toBe(mountainsOf(rockSurface(rocky(WEST, EAST))!).points.length - 1);
  });

  it('replaces a mountain that is taken away with nothing', () => {
    const { geometry, finished } = sketchRock(rocky(EAST), rocky(WEST, EAST), [TEST_ROCK_TYPE]);
    expect(geometry.getIndex()!.count).toBe(0);
    expect(finished!.replaced.size).toBeGreaterThan(0);
  });
});
