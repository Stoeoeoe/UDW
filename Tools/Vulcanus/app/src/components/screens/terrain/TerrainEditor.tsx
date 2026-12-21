import { useEffect, useRef } from 'react';
import { Box, Button, Checkbox, Flex, Input, Select, SimpleGrid, Stack, Tab, TabList, TabPanel, TabPanels, Tabs, Text } from '@chakra-ui/react';
import { useTerrainStore } from '../../../store/useTerrainStore';
import type { Footsteps, Palette, Scatter, Surface, Transition, Variation } from '../../../lib/terrainPalette';
import { TerrainAudio, TerrainStrip } from './TerrainAssets';
import { RockTypeEditor } from './RockTypeEditor';

export function TerrainEditor({ surfaceId }: { surfaceId?: string }) {
  const palette = useTerrainStore((state) => state.palette);
  const loadError = useTerrainStore((state) => state.loadError);
  const load = useTerrainStore((state) => state.load);
  const updatePalette = useTerrainStore((state) => state.edit);
  const inputGroup = useRef<symbol | undefined>(undefined);
  useEffect(() => { void load(); }, [load]);

  if (!palette) return <Text p={5}>{loadError ?? 'Loading terrain palette…'}</Text>;
  if (surfaceId && palette.rockTypes?.some((type) => type.id === surfaceId)) return <RockTypeEditor typeId={surfaceId} />;
  const surface = palette.surfaces.find((entry) => entry.id === surfaceId);
  const edit = (update: Partial<Surface>) =>
    updatePalette(surfaceId, (current) => ({
      ...current,
      surfaces: current.surfaces.map((entry) => entry.id === surfaceId ? { ...entry, ...update } : entry),
    }), inputGroup.current);
  const editPalette = (update: Partial<Palette>) => updatePalette(surfaceId, (current) => ({ ...current, ...update }), inputGroup.current);
  const field = (label: string, value: string | number, update: (value: string) => void, numeric = false) => (
    <label>
      <Text fontSize="sm">{label}</Text>
      <Input size="sm" type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined}
        value={value} onChange={(event) => update(event.target.value)} />
    </label>
  );
  if (!surfaceId) return (
    <Stack p={5} spacing={4} overflowY="auto">
      <Text fontWeight="bold">Default transitions</Text>
      {field('Edge width in pixels', palette.edgeWidth, (value) => editPalette({ edgeWidth: Number(value) }), true)}
      {field('Edge roughness (0–1)', palette.edgeRoughness, (value) => editPalette({ edgeRoughness: Number(value) }), true)}
      <Text fontWeight="bold">Coast</Text>
      <TerrainAudio path={palette.surfLoop ?? ''} label="surf loop" onChange={(surfLoop) => editPalette({ surfLoop })} />
      {palette.surfLoop && <Button size="xs" alignSelf="start" onClick={() => editPalette({ surfLoop: undefined })}>Use synthesized surf</Button>}
    </Stack>
  );
  if (!surface) return <Text p={5}>Terrain resource {surfaceId} is missing from the palette.</Text>;
  return (
    <Flex h="full" overflow="hidden"
      onFocusCapture={(event) => {
        if (event.target instanceof HTMLInputElement && (event.target.type === 'text' || event.target.type === 'number'))
          inputGroup.current = Symbol();
      }}
      onBlurCapture={() => { inputGroup.current = undefined; }}
    >
      <Stack spacing={0} flex={1} minW={0} minH={0}>
        <Flex align="center" px={5} py={3} gap={4} borderBottomWidth="1px" borderColor="editorShellBorder">
          <Text fontSize="lg" fontWeight="bold">{surface.material}</Text>
          <Text fontSize="xs" color="editorMutedText" flex={1}>{surface.id}</Text>
        </Flex>
        <Tabs isLazy display="flex" flexDirection="column" flex={1} minH={0}>
          <TabList px={4}><Tab>Tiles</Tab><Tab>Decorations</Tab><Tab>Transitions</Tab><Tab>Audio</Tab></TabList>
          <TabPanels overflowY="auto" flex={1}>
          <TabPanel p={5}><Stack spacing={5}>
        <TerrainStrip key={surface.id} path={surface.tiles} weights={surface.tileWeights}
          onArt={(tiles) => edit({ tiles, tileWeights: [] })} onWeights={(tileWeights) => edit({ tileWeights })} />
        <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
          {field('Map terrain IDs (comma-separated)', surface.mapTerrainIds.join(','), (value) => edit({ mapTerrainIds: value.split(',') }))}
          <Checkbox isChecked={surface.farmable} onChange={(event) => edit({ farmable: event.target.checked })}>Farmable</Checkbox>
        </SimpleGrid>
        <Box>
          <Text fontWeight="bold">Variations</Text>
          <Text fontSize="sm">First matching patch wins. Use random, moisture &lt; 0.4, height &gt; 1, or shore &lt; 2. Moisture comes from the island bake. Shore distance is in tiles.</Text>
        </Box>
        {surface.variations.map((variation, i) => {
          const change = (update: Partial<Variation>) => edit({
            variations: surface.variations.map((entry, j) => j === i ? { ...entry, ...update } : entry),
          });
          return (
            <Stack key={i} p={3} borderWidth="1px">
              {field('ID', variation.id, (id) => change({ id }))}
              <TerrainStrip path={variation.tiles} weights={variation.tileWeights} onArt={(tiles) => change({ tiles, tileWeights: [] })}
                onWeights={(tileWeights) => change({ tileWeights })} />
              {field('Rule', variation.rule, (rule) => change({ rule }))}
              {field('Patch size in tiles', variation.patchSize, (value) => change({ patchSize: Number(value) }), true)}
              {field('Coverage of matching terrain (%)', Math.round(variation.coverage * 10000) / 100, (value) => change({ coverage: Number(value) / 100 }), true)}
              <Button size="sm" alignSelf="start" onClick={() => edit({ variations: surface.variations.filter((_, j) => j !== i) })}>Remove variation</Button>
            </Stack>
          );
        })}
        <Button size="sm" alignSelf="start" onClick={() => edit({
          variations: [...surface.variations, { id: '', tiles: surface.tiles, rule: 'random', patchSize: 5, coverage: 0.25 }],
        })}>Add variation</Button>
        </Stack></TabPanel>
        <TabPanel p={5}><Stack spacing={5}>
        {surface.scatter.map((scatter, i) => {
          const change = (update: Partial<Scatter>) => edit({
            scatter: surface.scatter.map((entry, j) => j === i ? { ...entry, ...update } : entry),
          });
          return (
            <Stack key={i} p={3} borderWidth="1px">
              <TerrainStrip stamps path={scatter.stamps} weights={scatter.rarity?.map((entry) => entry.weight)}
                names={scatter.rarity?.map((entry) => entry.decoration)} onArt={(stamps) => change({ stamps, rarity: [] })}
                onWeights={(weights, names) => change({ rarity: weights.map((weight, i) => ({ weight, decoration: names[i] })) })} />
              <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
              {field('Placement attempts per 100 tiles', Math.round(scatter.perTile * 10000) / 100, (value) => change({ perTile: Number(value) / 100 }), true)}
              {field('Edge clearance in pixels', scatter.edgeClearance, (value) => change({ edgeClearance: Number(value) }), true)}
              {field('Clump size in tiles', scatter.clumpSize, (value) => change({ clumpSize: Number(value) }), true)}
              {field('Clump coverage (0–1)', scatter.clumpAmount, (value) => change({ clumpAmount: Number(value) }), true)}
              <Checkbox isChecked={!!scatter.beachOnly} onChange={(event) => change({ beachOnly: event.target.checked })}>Beach only</Checkbox>
              </SimpleGrid>
                <Button size="sm" alignSelf="start" onClick={() => edit({ scatter: surface.scatter.filter((_, j) => j !== i) })}>
                  Remove decoration layer
                </Button>
            </Stack>
          );
        })}
        <Button size="sm" alignSelf="start" onClick={() => edit({
          scatter: [...surface.scatter, { stamps: '', perTile: 0.05, edgeClearance: 0, clumpSize: 0, clumpAmount: 0 }],
        })}>Add decoration layer</Button>
        </Stack></TabPanel>
        <TabPanel p={5}><Stack spacing={5}>
        {field('Overlap priority', surface.edgePriority, (value) => edit({ edgePriority: Number(value) }), true)}
        {palette.transitions.map((edge, i) => {
          if (edge.from !== surface.id) return null;
          const change = (update: Partial<Transition>) => editPalette({
            transitions: palette.transitions.map((entry, j) => j === i ? { ...entry, ...update } : entry),
          });
          return (
            <Stack key={i} p={3} borderWidth="1px">
              <label>
                <Text fontSize="sm">Overlap into</Text>
                <Select size="sm" placeholder="Choose a surface" value={edge.into} onChange={(event) => change({ into: event.target.value })}>
                  {palette.surfaces.filter((entry) => entry.edgePriority < surface.edgePriority).map((entry) =>
                    <option key={entry.id} value={entry.id}>{entry.material}</option>
                  )}
                </Select>
              </label>
              {field('Width in pixels', edge.width, (value) => change({ width: Number(value) }), true)}
              {field('Roughness (0–1)', edge.roughness, (value) => change({ roughness: Number(value) }), true)}
              <Button size="sm" alignSelf="start" onClick={() => editPalette({ transitions: palette.transitions.filter((_, j) => j !== i) })}>
                Remove transition
              </Button>
            </Stack>
          );
        })}
        <Button size="sm" alignSelf="start" onClick={() => editPalette({
          transitions: [...palette.transitions, { from: surface.id, into: '', width: palette.edgeWidth, roughness: palette.edgeRoughness }],
        })}>Add transition from {surface.material}</Button>
        </Stack></TabPanel>
        <TabPanel p={5}><Stack spacing={5}>
          <Text fontWeight="bold">Footsteps</Text>
          {surface.footsteps ? (() => {
            const cue = surface.footsteps;
            const change = (update: Partial<Footsteps>) => edit({ footsteps: { ...cue, ...update } });
            return (
              <Stack spacing={4}>
                <SimpleGrid columns={{ base: 1, lg: 2 }} gap={4}>
                  <TerrainAudio path={cue.walk} label="walk clip" volume={cue.volume} onChange={(walk) => change({ walk })} />
                  <TerrainAudio path={cue.run} label="run clip" volume={cue.volume} onChange={(run) => change({ run })} />
                  {field('Minimum pitch', cue.minPitch, (value) => change({ minPitch: Number(value) }), true)}
                  {field('Maximum pitch', cue.maxPitch, (value) => change({ maxPitch: Number(value) }), true)}
                  {field('Volume (0–1)', cue.volume, (value) => change({ volume: Number(value) }), true)}
                </SimpleGrid>
                <Button size="sm" alignSelf="start" onClick={() => edit({ footsteps: undefined })}>Remove footsteps</Button>
              </Stack>
            );
          })() : (
            <Button size="sm" alignSelf="start" onClick={() => edit({ footsteps: { walk: '', run: '', minPitch: 0.8, maxPitch: 1.2, volume: 0.5 } })}>
              Add footsteps
            </Button>
          )}
        </Stack></TabPanel>
        </TabPanels></Tabs>
      </Stack>
    </Flex>
  );
}
