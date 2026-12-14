import { expect, it } from 'vitest';
import { weatherRoof } from './roofWear';

it.each(['fiber', 'mineral'] as const)('applies only fine wear to %s finishes', (finish) => {
  const render = (moss: number, chips: number, fine: number) => {
    const data = new Uint8ClampedArray(48 * 48 * 4).fill(120);
    weatherRoof({ data, width: 48, height: 48 }, 'base:fishers-cottage', moss, chips, fine, finish);
    return data;
  };
  expect(render(1, 1, 0)).toEqual(render(0, 0, 0));
  expect(render(1, 1, 0.2)).toEqual(render(0, 0, 0.2));
  expect(render(0, 0, 0.2)).not.toEqual(render(0, 0, 0));
});

it('chips existing edges and clusters moss independently of the chip setting', () => {
  const width = 96, height = 96;
  const render = (moss: number, chips: number, seed = 'base:wide_building', flat = false, fineWear = 0) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        data.set(!flat && y % 7 === 0 ? [60, 30, 14, 255] : [160, 86, 43, 255], 4 * (y * width + x));
    weatherRoof({ data, width, height }, seed, moss, chips, fineWear);
    return data;
  };
  const clean = render(0, 0);
  const fine = render(0, 0, 'base:wide_building', false, 0.2);
  const changed = fine.filter((v, i) => i % 4 === 0 && v !== clean[i]).length;
  expect(changed).toBeGreaterThan(0);
  expect(changed).toBeLessThan(width * height * 0.02);
  expect(fine.every((v, i) => Math.abs(v - clean[i]) < 20)).toBe(true);
  expect(render(0, 1)).not.toEqual(clean);
  expect(render(0, 1, 'base:bakery', true)).toEqual(render(0, 0, 'base:bakery', true));
  const moss = render(0.35, 0);
  expect(moss).not.toEqual(clean);
  expect(render(0.35, 0)).toEqual(moss);
  expect(render(0.35, 0, 'base:bakery')).not.toEqual(moss);
  const chipped = render(0, 1), both = render(0.35, 1);
  // Away from chips the moss pixels stay identical when chip density changes.
  for (let i = 0; i < both.length; i += 4) {
    const untouched = [0, 1, 2].every((c) => chipped[i + c] === clean[i + c]);
    if (untouched && [0, 1, 2].some((c) => both[i + c] !== moss[i + c]))
      throw new Error(`Changing the chip density moved moss at pixel ${i / 4}.`);
  }
});
