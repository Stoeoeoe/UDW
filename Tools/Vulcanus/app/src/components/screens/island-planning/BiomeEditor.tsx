import { Box, Heading, SimpleGrid, Text, VStack } from '@chakra-ui/react';
import type { BiomeDefinition, BiomeSurfacePalette } from '../../../lib/biomes';
import { useEditorStore } from '../../../store/useEditorStore';
import { useMusicStore } from '../../../store/useMusicStore';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { TagsField } from '../../common/TagsField';

const SURFACES: Array<{ key: keyof BiomeSurfacePalette; label: string }> = [
  { key: 'sand', label: 'Sand / Beach' },
  { key: 'grass', label: 'Grass / Primary' },
  { key: 'dry-grass', label: 'Dry Grass / Mid' },
  { key: 'rock', label: 'Rock' },
  { key: 'dirt', label: 'Dirt' },
];

export function BiomeEditor({ id }: { id: string }) {
  const original = useEditorStore((state) => state.biomes.find((entry) => entry.id === id));
  const draft = useEditorStore((state) => state.islandConceptDrafts[`biome:${id}`]) as
    | BiomeDefinition
    | undefined;
  const updateDraft = useEditorStore((state) => state.updateIslandConceptDraft);
  const palette = useTerrainStore((state) => state.palette);
  const musicCues = useMusicStore((state) => state.cues);

  const biome = draft ?? original;
  if (!biome) {
    return (
      <Box p={6}>
        <Text color="gray.400">Biome &ldquo;{id}&rdquo; not found.</Text>
      </Box>
    );
  }

  const surfaceOptions = (palette?.surfaces ?? []).flatMap((surface) =>
    surface.mapTerrainIds.map((terrainId) => ({
      value: terrainId,
      label: `${surface.material} (${terrainId})`,
    })),
  );
  const rockOptions = (palette?.rockTypes ?? []).map((rock) => ({
    value: rock.id,
    label: `${rock.name} (${rock.id})`,
  }));
  const musicOptions = musicCues.map((cue) => ({
    value: cue.id,
    label: `${cue.name} (${cue.id})`,
  }));

  const patch = (next: Partial<BiomeDefinition>) => {
    updateDraft('biome', id, { ...biome, ...next } as unknown as Record<string, unknown>);
  };

  const patchOptional = (key: keyof BiomeDefinition, raw: string) => {
    const value = raw.trim();
    const next: BiomeDefinition = { ...biome };
    if (value) (next as Record<string, unknown>)[key] = value;
    else delete next[key];
    updateDraft('biome', id, next as unknown as Record<string, unknown>);
  };

  const patchSurface = (key: keyof BiomeSurfacePalette, value: string) => {
    const nextPalette: BiomeSurfacePalette = { ...(biome.surfacePalette ?? {}) };
    const trimmed = value.trim();
    if (trimmed) nextPalette[key] = trimmed;
    else delete nextPalette[key];
    const next: BiomeDefinition = { ...biome };
    if (Object.keys(nextPalette).length > 0) next.surfacePalette = nextPalette;
    else delete next.surfacePalette;
    updateDraft('biome', id, next as unknown as Record<string, unknown>);
  };

  return (
    <Box p={6} maxW="760px">
      <VStack align="stretch" spacing={5}>
        <Box>
          <Heading size="md">{biome.name}</Heading>
          <Text fontSize="xs" color="gray.400" mt={1}>
            {biome.id}
          </Text>
        </Box>

        <SimpleGrid columns={{ base: 1, md: 2 }} spacing={4}>
          <Field label="Name">
            <CompactInput
              value={biome.name}
              onChange={(event) => patch({ name: event.target.value })}
            />
          </Field>
          <Field label="Climate">
            <CompactSelect
              value={biome.climate ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                const next: BiomeDefinition = { ...biome };
                if (value === 'temperate' || value === 'dry') next.climate = value;
                else delete next.climate;
                updateDraft('biome', id, next as unknown as Record<string, unknown>);
              }}
            >
              <option value="">Default</option>
              <option value="temperate">Temperate</option>
              <option value="dry">Dry</option>
            </CompactSelect>
          </Field>
          <Field label="Cliff Rock Type">
            <CompactSelect
              value={biome.cliffRockType ?? ''}
              onChange={(event) => patchOptional('cliffRockType', event.target.value)}
            >
              <option value="">Default</option>
              {biome.cliffRockType &&
                !rockOptions.some((option) => option.value === biome.cliffRockType) && (
                  <option value={biome.cliffRockType}>Missing: {biome.cliffRockType}</option>
                )}
              {rockOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </CompactSelect>
          </Field>
          <Field label="Ocean Profile">
            <CompactInput
              value={biome.oceanProfile ?? ''}
              placeholder="e.g. HadesSea"
              onChange={(event) => patchOptional('oceanProfile', event.target.value)}
            />
          </Field>
          <Field label="Ocean Preview Color">
            <Box display="flex" gap={2} alignItems="center">
              <Box
                w="24px"
                h="24px"
                borderRadius="sm"
                border="1px solid"
                borderColor="whiteAlpha.300"
                flexShrink={0}
                bg={biome.oceanColor && /^#[0-9a-fA-F]{6}$/.test(biome.oceanColor) ? biome.oceanColor : '#2e6e99'}
              />
              <CompactInput
                value={biome.oceanColor ?? ''}
                placeholder="#2e6e99"
                onChange={(event) => patchOptional('oceanColor', event.target.value)}
              />
            </Box>
          </Field>
          <Field label="Music Cue">
            <CompactSelect
              value={biome.musicCue ?? ''}
              onChange={(event) => {
                const value = event.target.value.trim();
                const next: BiomeDefinition = { ...biome };
                if (value) next.musicCue = value;
                else {
                  delete next.musicCue;
                  delete next.musicPreset;
                }
                updateDraft('biome', id, next as unknown as Record<string, unknown>);
              }}
            >
              <option value="">None</option>
              {biome.musicCue &&
                !musicOptions.some((option) => option.value === biome.musicCue) && (
                  <option value={biome.musicCue}>{biome.musicCue}</option>
                )}
              {musicOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </CompactSelect>
          </Field>
          <Field label="Music Preset">
            <CompactInput
              value={biome.musicPreset ?? ''}
              placeholder="e.g. full"
              onChange={(event) => patchOptional('musicPreset', event.target.value)}
            />
          </Field>
        </SimpleGrid>

        <Box>
          <Text fontSize="xs" fontWeight="semibold" color="gray.300" mb={2}>
            Surface Palette
          </Text>
          <SimpleGrid columns={{ base: 1, md: 2 }} spacing={3}>
            {SURFACES.map(({ key, label }) => {
              const selected = biome.surfacePalette?.[key] ?? '';
              return (
                <Field key={key} label={label}>
                  <CompactSelect
                    value={selected}
                    onChange={(event) => patchSurface(key, event.target.value)}
                  >
                    <option value="">Default</option>
                    {selected &&
                      !surfaceOptions.some((option) => option.value === selected) && (
                        <option value={selected}>Missing: {selected}</option>
                      )}
                    {surfaceOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </CompactSelect>
                </Field>
              );
            })}
          </SimpleGrid>
        </Box>

        <Field label="Atmospheres">
          <TagsField
            label="Atmospheres"
            value={biome.atmosphereIds ?? []}
            suggestions={[]}
            onChange={(nextIds) => {
              const next: BiomeDefinition = { ...biome };
              if (nextIds.length > 0) next.atmosphereIds = nextIds;
              else delete next.atmosphereIds;
              updateDraft('biome', id, next as unknown as Record<string, unknown>);
            }}
          />
        </Field>
      </VStack>
    </Box>
  );
}
