import { describe, expect, it } from 'vitest';
import { resolveIslandBiome, type BiomeDefinition } from './biomes';

const hades: BiomeDefinition = {
  id: 'base:hades',
  name: 'Hades',
  climate: 'dry',
  surfacePalette: {
    sand: 'ash-sand',
    grass: 'basalt',
    'dry-grass': 'ash-dirt',
    rock: 'basalt',
    dirt: 'ash-dirt',
  },
  cliffRockType: 'base:basalt-rock',
  atmosphereIds: ['base:hades-embers'],
  oceanProfile: 'HadesSea',
  musicCue: 'base:hades-descent',
  musicPreset: 'full',
};

describe('resolveIslandBiome', () => {
  it('fills missing island fields from the referenced biome without mutating inputs', () => {
    const spec = {
      id: 'base:hades-island',
      intent: {
        biome: 'base:hades',
        geography: { relief: 4 },
      },
    };

    const resolved = resolveIslandBiome(spec, [hades]);

    expect(resolved.intent.geography?.climate).toBe('dry');
    expect(resolved.intent.surfacePalette).toEqual(hades.surfacePalette);
    expect(resolved.intent.cliffRockType).toBe('base:basalt-rock');
    expect(resolved.intent.atmosphereIds).toEqual(['base:hades-embers']);
    expect(resolved.intent.oceanProfile).toBe('HadesSea');
    expect(resolved.intent.musicCue).toBe('base:hades-descent');
    expect(resolved.intent.musicPreset).toBe('full');
    expect(spec.intent.surfacePalette).toBeUndefined();
  });

  it('lets island fields override biome defaults including individual surfaces', () => {
    const spec = {
      id: 'mymod:custom-hades',
      intent: {
        biome: 'base:hades',
        geography: { climate: 'temperate' as const },
        surfacePalette: { sand: 'sand' },
        oceanProfile: 'CalmSea',
        musicCue: 'mymod:boss-theme',
        musicPreset: 'intense',
      },
    };

    const resolved = resolveIslandBiome(spec, [hades]);

    expect(resolved.intent.geography?.climate).toBe('temperate');
    expect(resolved.intent.surfacePalette).toEqual({
      ...hades.surfacePalette,
      sand: 'sand',
    });
    expect(resolved.intent.cliffRockType).toBe('base:basalt-rock');
    expect(resolved.intent.oceanProfile).toBe('CalmSea');
    expect(resolved.intent.musicCue).toBe('mymod:boss-theme');
    expect(resolved.intent.musicPreset).toBe('intense');
  });

  it('throws a clear error when the referenced biome does not exist', () => {
    const spec = { id: 'mymod:bad', intent: { biome: 'mymod:missing' } };
    expect(() => resolveIslandBiome(spec, [hades])).toThrow("unknown biome 'mymod:missing'");
  });
});
