import { z } from 'zod';

export const biomeSurfacePaletteSchema = z.object({
  sand: z.string().min(1).optional(),
  grass: z.string().min(1).optional(),
  'dry-grass': z.string().min(1).optional(),
  rock: z.string().min(1).optional(),
  dirt: z.string().min(1).optional(),
}).strict();

export const biomeSchema = z.object({
  $schema: z.string().optional(),
  id: z.string().min(1),
  name: z.string().min(1),
  tags: z.array(z.string()).optional(),
  climate: z.enum(['temperate', 'dry']).optional(),
  surfacePalette: biomeSurfacePaletteSchema.optional(),
  cliffRockType: z.string().min(1).optional(),
  atmosphereIds: z.array(z.string().min(1)).optional(),
  oceanProfile: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/).optional(),
  oceanColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  musicCue: z.string().min(1).optional(),
  musicPreset: z.string().min(1).optional(),
}).strict().refine(
  (b) => (b.musicCue === undefined) === (b.musicPreset === undefined),
  { message: 'musicCue and musicPreset must be set together.' },
);

export type BiomeSurfacePalette = z.infer<typeof biomeSurfacePaletteSchema>;
export type BiomeDefinition = z.infer<typeof biomeSchema>;

export interface BiomeCapableSpecification {
  intent: {
    biome?: string;
    geography?: {
      climate?: 'temperate' | 'dry';
      [key: string]: unknown;
    };
    surfacePalette?: BiomeSurfacePalette;
    cliffRockType?: string;
    atmosphereIds?: string[];
    oceanProfile?: string;
    musicCue?: string;
    musicPreset?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/**
 * Expands `intent.biome` defaults onto an island specification without mutating inputs.
 * Any field explicitly set on the island overrides the biome (`surfacePalette` merges per surface).
 */
export function resolveIslandBiome<T extends BiomeCapableSpecification>(
  specification: T,
  biomes: readonly BiomeDefinition[],
): T {
  const biomeId = specification.intent.biome;
  if (!biomeId) return specification;

  const biome = biomes.find((entry) => entry.id === biomeId);
  if (!biome) {
    throw new Error(
      `Island specification references unknown biome '${biomeId}'. Available: ${
        biomes.map((entry) => entry.id).join(', ') || 'none'
      }.`,
    );
  }

  const intent = specification.intent;
  const surfacePalette =
    biome.surfacePalette || intent.surfacePalette
      ? { ...biome.surfacePalette, ...intent.surfacePalette }
      : undefined;
  const geography =
    intent.geography && biome.climate && intent.geography.climate === undefined
      ? { ...intent.geography, climate: biome.climate }
      : intent.geography;
  const hasIslandMusic = intent.musicCue !== undefined || intent.musicPreset !== undefined;

  return {
    ...specification,
    intent: {
      ...intent,
      ...(geography ? { geography } : {}),
      ...(surfacePalette ? { surfacePalette } : {}),
      cliffRockType: intent.cliffRockType ?? biome.cliffRockType,
      atmosphereIds: intent.atmosphereIds ?? (biome.atmosphereIds ? [...biome.atmosphereIds] : undefined),
      oceanProfile: intent.oceanProfile ?? biome.oceanProfile,
      musicCue: hasIslandMusic ? intent.musicCue : biome.musicCue,
      musicPreset: hasIslandMusic ? intent.musicPreset : biome.musicPreset,
    },
  };
}
