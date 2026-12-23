import { expect, it } from 'vitest';
import { testMap } from '../lib/buildings/mapPlacement.fixture';
import { sameMapList } from './useMapList';

it('tells a renamed map from one that was only painted on', () => {
  const map = testMap('test:meadow', []);
  expect(sameMapList([map], [{ ...map, layers: [...map.layers] }])).toBe(true);
  expect(sameMapList([map], [{ ...map, name: 'Renamed' }])).toBe(false);
  expect(sameMapList([map], [])).toBe(false);
});
