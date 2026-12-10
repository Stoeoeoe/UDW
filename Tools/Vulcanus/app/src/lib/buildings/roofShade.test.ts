import { expect, it } from 'vitest';
import bakery from '../../../../../../Assets/Vulcan/0204project/buildings/bakery.building.json';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import document from '../../../../../../Assets/Vulcan/0204project/kits/mediterranean.kit.json';
import type { Building } from '../../types/building';
import { parseArchitectureKit } from './architectureKit';
import { assembleExterior } from './exterior';
import { appearanceSchema } from './kitAppearance';

const appearance = appearanceSchema.parse(document.appearance);
const kit = { ...parseArchitectureKit(document.source, manifest), appearance };
const building = bakery as Building;

it('varies only the tint of the original pitched roof', () => {
  const roof = (id: string, shadeVariation: number) => assembleExterior({ ...building, id }, {
    ...kit, appearance: { ...appearance, roof: { ...appearance.roof, shadeVariation } },
  }).filter((piece) => piece.id.startsWith('exterior-roof'));
  const plain = roof(building.id, 0);
  const shaded = roof(building.id, 6);
  expect(plain).toHaveLength(1);
  expect(plain[0]).toMatchObject({ material: building.roof.material, tint: '#ffffff' });
  expect(shaded).toEqual([{ ...plain[0], tint: expect.stringMatching(/^#[a-f0-9]{6}$/) }]);
  expect(shaded[0].tint).not.toBe(plain[0].tint);
  expect(shaded).toEqual(roof(building.id, 6));
  expect(shaded[0].tint).not.toBe(roof('base:wide_building', 6)[0].tint);
});
