import { expect, it } from 'vitest';
import { defaultKitAppearance } from './kitAppearance';
import { layoutWallAdornments } from './wallAdornments';

type Rule = typeof defaultKitAppearance.adornments.rules[number];
const moss = { id: 'moss', category: 'decal', file: 'details/moss.png', pixels: [4, 4] as [number, number],
  anchorPixels: [0, 0] as [number, number], sizeTiles: [0.25, 0.25] as [number, number],
  placement: 'wall' as const, filter: 'nearest' as const };

const layout = (weathering: Partial<typeof defaultKitAppearance.adornments.weathering>, rules: Rule[] = [], key = 'house/south/3/0') => layoutWallAdornments({
  key, side: 'front', sprites: [moss], reverse: false,
  bounds: { left: 0, right: 64, bottom: 8, top: 48 },
  // A window at the middle of the wall, its sill's underside 30 pixels up.
  openings: [{ left: 24, right: 40, bottom: 30, top: 46 }],
  sills: [{ left: 24, right: 40, bottom: 30 }],
  adornments: { rules, weathering: { ...defaultKitAppearance.adornments.weathering,
    dampShades: 2, dampPixels: 10, streakPixels: 12, ...weathering } },
});

it('darkens the wall by whole shade steps above the plinth and under each sill, lighter further off', () => {
  const { tint } = layout({});
  const at = (x: number, y: number) => tint!.shades[(y - tint!.bottom) * tint!.width + x - tint!.left];
  // Two steps at the plinth, one higher up, none well above the band.
  expect(at(4, 8)).toBe(2);
  expect(at(4, 13)).toBeLessThanOrEqual(1);
  expect(at(4, 24)).toBe(0);
  // Under the sill, two steps just below it and one further down; beside the sill the wall stays clean.
  expect(at(32, 29)).toBe(2);
  expect(at(32, 21)).toBe(1);
  expect(at(48, 29)).toBe(0);
  // The streak narrows as it runs down: full width under the sill, clear of its ends further down.
  expect(at(26, 29)).toBe(2);
  expect(at(26, 22)).toBe(0);
  // Nothing inside the window, and only whole steps anywhere.
  expect(at(32, 36)).toBe(0);
  expect(Math.max(...tint!.shades)).toBe(2);
  expect(layout({ dampShades: 0 }).tint).toBeUndefined();
});

it('puts damp-loving details on the darkest weathering in their height band', () => {
  // Clear of the plinth band, so only the streak under the sill is dark enough.
  const rule: Rule = { id: 'moss', name: 'Moss', sprites: ['moss'], walls: ['front'], mode: 'weathered',
    minHeight: 10, maxHeight: 30, chance: 1, count: 1 };
  for (const key of ['a/south', 'b/south', 'c/south', 'd/south']) {
    const { decorations: [{ box }], tint } = layout({}, [rule], key);
    let darkest = 0;
    for (let y = box.bottom; y < box.top; y++) for (let x = box.left; x < box.right; x++)
      darkest = Math.max(darkest, tint!.shades[(y - tint!.bottom) * tint!.width + x - tint!.left]);
    expect(darkest).toBe(2);
  }
});
