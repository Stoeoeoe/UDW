import { expect, it } from 'vitest';
import bakery from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/bakery.building.json';
import chapel from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/chapel.building.json';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import document from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/mediterranean.kit.json';
import type { Building } from '../../types/building';
import { parseArchitectureKit } from './architectureKit';
import { assembleExterior } from './exterior';
import { appearanceSchema } from './kitAppearance';
import { libraryMaterials } from './materialLibrary.fixture';

const appearance = appearanceSchema.parse(document.appearance);
const kit = { ...parseArchitectureKit(document.source, manifest, libraryMaterials), appearance };
const building = bakery as Building;

it('shades the chapel valleys without adding a second layer of roof', () => {
  const lit = assembleExterior(chapel as Building, kit);
  const plain = assembleExterior(chapel as Building, { ...kit, appearance: {
    ...appearance, shadows: { ...appearance.shadows, contactOpacity: 0 },
  } });
  const valley = lit.find(({ id }) => id === 'exterior-valley')!;
  expect(valley.material).toBe(lit.find(({ id }) => id === 'exterior-roof')!.material);
  expect(plain.some(({ id }) => id === valley.id)).toBe(false);
  expect(assembleExterior(building, kit).some(({ id }) => id === valley.id)).toBe(false);
  const area = (shell: typeof lit) => shell.filter(({ id }) => id === 'exterior-roof' || id === 'exterior-valley')
    .reduce((sum, piece) => {
      const v = piece.surface!.vertices;
      for (let i = 0; i < v.length; i += 9)
        sum += Math.abs((v[i + 3] - v[i]) * (v[i + 8] - v[i + 2]) - (v[i + 6] - v[i]) * (v[i + 5] - v[i + 2])) / 2;
      return sum;
    }, 0);
  expect(area(lit)).toBeCloseTo(area(plain), 6);
});

it.each([3, 4])('fits both verge boards to an east–west gable of depth %i', (depth) => {
  const massing = building.massing!;
  const block = { ...massing.blocks[0], depth };
  const roof = { kind: 'gable' as const, ridge: 'x' as const, rise: depth / 2 };
  const shell = assembleExterior({ ...building, massing: { ...massing, blocks: [{ ...block, roof }] } }, kit);
  const vertices = shell.find(({ id }) => id === 'exterior-eave-boards')!.surface!.vertices;
  const left = -appearance.roof.overhang, right = block.width + appearance.roof.overhang;
  const width = appearance.members.rake.thickness / kit.pixelsPerTile;
  const endsAtRidge = new Set<string>();
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i], z = vertices[i + 2];
    expect(x <= left + width + 1e-7 || x >= right - width - 1e-7).toBe(true);
    if (Math.abs(z + depth / 2) < 1e-7) endsAtRidge.add(x < 0.5 ? 'west' : 'east');
  }
  expect(endsAtRidge).toEqual(new Set(['west', 'east']));
});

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
