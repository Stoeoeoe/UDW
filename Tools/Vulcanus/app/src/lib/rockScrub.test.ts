import { describe, expect, it } from 'vitest';
import { growScrub, outlineLeaves, slivers } from './rockScrub';
import { TEST_ROCK_TYPE } from './rockType.fixture';

const [width, height] = [96, 96];
const type = { ...TEST_ROCK_TYPE, scrub: 0.7 };
const greens = type.scrubRamp.map((hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join());

/** Level grey rock east of x 16 with open air west of it, its scrub grown; gives which texels are bush. */
function grown({ scrub = type.scrub, up = 1, share = 1, growth = 1, corner = { x: 0, y: 0 } }) {
  const color = new Uint8ClampedArray(width * height * 4).fill(200);
  const normal = new Float32Array(width * height * 3);
  for (let index = 0; index < width * height; index++) normal.set([0, up, 0], 3 * index);
  growScrub({ color, normal, width, height, corner }, (index) => index % width >= 16 ? { ...type, scrub } : null, () => share, () => growth);
  return Array.from({ length: width * height }, (_, index) => greens.includes(color.subarray(4 * index, 4 * index + 3).join()));
}
const count = (bush: boolean[]) => bush.filter(Boolean).length;

describe('outlineLeaves', () => {
  it('draws a line round every side of the leaves, but not off the rock', () => {
    const color = new Uint8ClampedArray(5 * 5 * 4).fill(200);
    // One leaf in the middle, with no rock to its right.
    outlineLeaves(color, 5, 5, (index) => index === 12, (index) => index === 13 ? null : '#102030');
    const lined = Array.from({ length: 25 }, (_, index) => index).filter((index) => color[4 * index] === 16);
    expect(lined).toEqual([7, 11, 17]);
  });
});

describe('slivers', () => {
  it('finds tall thin strips, but not wide or low plants', () => {
    // Across 20: a strip 2 wide and 10 tall at x 1, a plant 8 wide and 10 tall at x 6, and a tuft 3 by 3 at x 16.
    const inside = (x: number, y: number) => (x >= 1 && x < 3 && y < 10) || (x >= 6 && x < 14 && y < 10) || (x >= 16 && x < 19 && y < 3);
    const found = slivers((index) => inside(index % 20, Math.floor(index / 20)), 20, 12);
    expect(found).toHaveLength(20);
    expect(found.every((index) => index % 20 >= 1 && index % 20 < 3)).toBe(true);
  });
});

describe('growScrub', () => {
  it('grows bushes on level rock near the top, and only on rock', () => {
    const bush = grown({});
    expect(count(bush)).toBeGreaterThan(200);
    expect(bush.some((is, index) => is && index % width < 16)).toBe(false);
  });

  it('leaves faces, low rock and rock types without scrub bare', () => {
    expect(count(grown({ up: 0.4 }))).toBe(0);
    expect(count(grown({ share: 0.2 }))).toBe(0);
    expect(count(grown({ scrub: 0 }))).toBe(0);
  });

  it('keeps bushes in their place on the map when the image starts elsewhere', () => {
    const [bush, moved] = [grown({}), grown({ corner: { x: -16, y: -16 } })];
    // Away from the edges, where bushes are cut off differently.
    for (let y = 16; y < 64; y++)
      for (let x = 32; x < 64; x++) expect(moved[(y + 16) * width + x + 16]).toBe(bush[y * width + x]);
  });

  it('grows more the thicker the scrub', () => {
    expect(count(grown({ growth: 0.5 }))).toBeLessThan(count(grown({})));
    expect(count(grown({ scrub: 0.9 }))).toBeGreaterThan(count(grown({ scrub: 0.5 })));
  });
});
