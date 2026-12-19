import { describe, expect, it } from 'vitest';
import { kitInSeason, kitMaterial, kitSeasons, type ArchitectureKit } from './architectureKit';
import { buildingMaterialSchema } from './buildingMaterial';

const material = (id: string, seasons?: Record<string, string>) => kitMaterial(buildingMaterialSchema.parse({
  formatVersion: 1, id, name: id, category: 'roof', texture: `materials/${id.slice(5)}.png`, tilePixels: [16, 16],
  ...(seasons && { seasons }),
}), 16);

// Only the materials matter to the season helpers.
const kit = {
  materials: [material('test:thatch', { winter: 'materials/thatch_winter.png' }), material('test:slate')],
} as ArchitectureKit;

describe('kit seasons', () => {
  it('lists the seasons in which some material has a texture of its own', () => {
    expect(kitSeasons(kit)).toEqual(['winter']);
  });

  it('shows each material in its season texture where it has one, and its own texture elsewhere', () => {
    const winter = kitInSeason(kit, 'winter');
    expect(winter.materials.map(({ file }) => file)).toEqual(['materials/thatch_winter.png', 'materials/slate.png']);
    expect(kitInSeason(kit, 'summer').materials.map(({ file }) => file)).toEqual(['materials/thatch.png', 'materials/slate.png']);
  });

  it('refuses a season texture that is not a PNG or Aseprite file', () => {
    expect(() => material('test:reed', { winter: 'materials/reed.jpg' })).toThrow();
  });
});
