import { useRef, useState } from 'react';
import { Button, Flex, Input, SimpleGrid, Stack, Text } from '@chakra-ui/react';
import { createEditorResourceDocument } from '../../../lib/editorResourceTypes';
import { checkRockType, type RockType } from '../../../lib/rockTypes';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { TerrainAssetPicker } from './TerrainAssets';
import { RockTypePreview } from './RockTypePreview';

/** The shape values, with their labels and allowed ranges. */
const SHAPE: { key: 'layerHeight' | 'ledge' | 'layerWander' | 'warp' | 'crags' | 'blockWidth' | 'blockHeight'; label: string; min: number; max: number }[] = [
  { key: 'layerHeight', label: 'Layer height in levels (0.25–4)', min: 0.25, max: 4 },
  { key: 'ledge', label: 'Ledge share of a layer (0–0.9)', min: 0, max: 0.9 },
  { key: 'layerWander', label: 'Layer wander, share of a layer (0–1)', min: 0, max: 1 },
  { key: 'warp', label: 'Outline warp in tiles (0–1)', min: 0, max: 1 },
  { key: 'crags', label: 'Crag depth in tiles (0–1)', min: 0, max: 1 },
  { key: 'blockWidth', label: 'Rock width in tiles (0.25–4)', min: 0.25, max: 4 },
  { key: 'blockHeight', label: 'Rock height in tiles (0.25–4)', min: 0.25, max: 4 },
];

/** What covers the rock, with labels and allowed ranges. */
const COVER: { key: 'plants' | 'plantGathering' | 'plantSize' | 'plantTrail' | 'smallRockPlants' | 'scrub' | 'scrubSize' | 'stains' | 'lichen' | 'waterline' | 'saltLine' | 'droppings' | 'droppingSize' | 'droppingOpacity' | 'groundGrowth'; label: string; min: number; max: number; step?: number }[] = [
  { key: 'plants', label: 'Share of rocks with plants (0–1)', min: 0, max: 1 },
  { key: 'plantGathering', label: 'Plants gather in patches (0–1)', min: 0, max: 1 },
  { key: 'plantSize', label: 'Plant size (0.25–3, usually 1)', min: 0.25, max: 3 },
  { key: 'plantTrail', label: 'How far plants trail (0–4, usually 1)', min: 0, max: 4 },
  { key: 'scrub', label: 'Scrub along the top (0–1)', min: 0, max: 1 },
  { key: 'scrubSize', label: 'Scrub size (0.5–3, usually 1)', min: 0.5, max: 3 },
  { key: 'smallRockPlants', label: 'Plants and scrub on small rocks (0–1, 1 as on mountains)', min: 0, max: 1 },
  { key: 'stains', label: 'Share of rocks with mineral stains (0–1)', min: 0, max: 1 },
  { key: 'lichen', label: 'Share of rocks with lichen (0–1)', min: 0, max: 1 },
  { key: 'waterline', label: 'Wet band over the sea, in pixels (0–16)', min: 0, max: 16, step: 1 },
  { key: 'saltLine', label: 'Pale line above the wet band (0–1)', min: 0, max: 1 },
  { key: 'droppings', label: 'Share of rocks with bird droppings (0–1)', min: 0, max: 1 },
  { key: 'droppingSize', label: 'Dropping size (0.25–3, usually 1)', min: 0.25, max: 3 },
  { key: 'droppingOpacity', label: 'Dropping opacity (0–1)', min: 0, max: 1 },
  { key: 'groundGrowth', label: 'Ground grows up the foot, in pixels (0–12)', min: 0, max: 12, step: 1 },
];

/** Edits a rock type: its name, shape, colours and detail sprite, beside a sample of it baked as the game shows it. */
export function RockTypeEditor({ typeId }: { typeId: string }) {
  const type = useTerrainStore((state) => state.palette?.rockTypes?.find((entry) => entry.id === typeId))!;
  const updatePalette = useTerrainStore((state) => state.edit);
  const createRockType = useTerrainStore((state) => state.createRockType);
  const openDocument = useWorkspaceStore((state) => state.openDocument);
  const inputGroup = useRef<symbol | undefined>(undefined);
  const [createError, setCreateError] = useState('');
  const edit = (update: Partial<RockType>) => updatePalette(typeId, (current) => ({
    ...current,
    rockTypes: current.rockTypes!.map((entry) => entry.id === typeId ? { ...entry, ...update } : entry),
  }), inputGroup.current);
  let problem = '';
  try {
    checkRockType(type, type.id);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  const create = async () => {
    setCreateError('');
    try {
      const id = await createRockType(typeId);
      openDocument(createEditorResourceDocument({ type: 'terrain', id, name: 'New rock type' }));
    } catch (error) {
      setCreateError(String(error));
    }
  };

  return (
    <Stack spacing={0} h="full" overflow="hidden"
      onFocusCapture={(event) => {
        if (event.target instanceof HTMLInputElement) inputGroup.current = Symbol();
      }}
      onBlurCapture={() => { inputGroup.current = undefined; }}
    >
      <Flex align="center" px={5} py={3} gap={4} borderBottomWidth="1px" borderColor="editorShellBorder">
        <Text fontSize="lg" fontWeight="bold">{type.name}</Text>
        <Text fontSize="xs" color="editorMutedText" flex={1}>{type.id}</Text>
        <Button size="sm" onClick={() => void create()}>New rock type from this</Button>
      </Flex>
      <Stack p={5} spacing={5} overflowY="auto" flex={1}>
        {createError && <Text fontSize="sm" role="alert">{createError}</Text>}
        {problem && <Text fontSize="sm" role="alert">{problem}</Text>}
        <RockTypePreview typeId={typeId} />
        <label>
          <Text fontSize="sm">Name</Text>
          <Input size="sm" value={type.name} onChange={(event) => edit({ name: event.target.value })} />
        </label>
        <Text fontWeight="bold">Shape</Text>
        <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
          {SHAPE.map(({ key, label, min, max }) => (
            <label key={key}>
              <Text fontSize="sm">{label}</Text>
              <Input size="sm" type="number" step="0.05" min={min} max={max} value={type[key]}
                onChange={(event) => edit({ [key]: Number(event.target.value) })} />
            </label>
          ))}
        </SimpleGrid>
        <Text fontWeight="bold">Plants, stains and foot</Text>
        <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
          {COVER.map(({ key, label, min, max, step = 0.05 }) => (
            <label key={key}>
              <Text fontSize="sm">{label}</Text>
              <Input size="sm" type="number" step={step} min={min} max={max} value={type[key]}
                onChange={(event) => edit({ [key]: Number(event.target.value) })} />
            </label>
          ))}
        </SimpleGrid>
        <Text fontWeight="bold">Colours</Text>
        <Flex gap={3} wrap="wrap" align="end">
          {type.ramp.map((shade, i) => (
            <label key={i}>
              <Text fontSize="xs">{i === 0 ? 'Darkest' : i === 4 ? 'Lightest' : `Shade ${i + 1}`}</Text>
              <Input size="sm" w="16" p={1} type="color" value={shade}
                onChange={(event) => edit({ ramp: type.ramp.map((entry, j) => j === i ? event.target.value : entry) })} />
            </label>
          ))}
          {type.plantRamp.map((shade, i) => (
            <label key={`plant ${i}`}>
              <Text fontSize="xs">{i === 0 ? 'Plants, darkest' : i === 3 ? 'Plants, lightest' : `Plants ${i + 1}`}</Text>
              <Input size="sm" w="16" p={1} type="color" value={shade}
                onChange={(event) => edit({ plantRamp: type.plantRamp.map((entry, j) => j === i ? event.target.value : entry) })} />
            </label>
          ))}
          {type.scrubRamp.map((shade, i) => (
            <label key={`scrub ${i}`}>
              <Text fontSize="xs">{i === 0 ? 'Scrub, darkest' : i === 3 ? 'Scrub, lightest' : `Scrub ${i + 1}`}</Text>
              <Input size="sm" w="16" p={1} type="color" value={shade}
                onChange={(event) => edit({ scrubRamp: type.scrubRamp.map((entry, j) => j === i ? event.target.value : entry) })} />
            </label>
          ))}
          <label>
            <Text fontSize="xs">Stains</Text>
            <Input size="sm" w="16" p={1} type="color" value={type.stainColor}
              onChange={(event) => edit({ stainColor: event.target.value })} />
          </label>
          <label>
            <Text fontSize="xs">Lichen</Text>
            <Input size="sm" w="16" p={1} type="color" value={type.lichenColor}
              onChange={(event) => edit({ lichenColor: event.target.value })} />
          </label>
          <label>
            <Text fontSize="xs">Wet band</Text>
            <Input size="sm" w="16" p={1} type="color" value={type.waterlineColor}
              onChange={(event) => edit({ waterlineColor: event.target.value })} />
          </label>
          <label>
            <Text fontSize="xs">Droppings</Text>
            <Input size="sm" w="16" p={1} type="color" value={type.droppingColor}
              onChange={(event) => edit({ droppingColor: event.target.value })} />
          </label>
          <label>
            <Text fontSize="xs">Outline</Text>
            <Input size="sm" w="16" p={1} type="color" value={type.outline} onChange={(event) => edit({ outline: event.target.value })} />
          </label>
        </Flex>
        <Text fontWeight="bold">Detail sprite</Text>
        <Text fontSize="sm">A square tiling sprite over the shades: clear keeps a shade, black darkens it a little, dark grey
          less, light grey or white lightens it a little.</Text>
        <TerrainAssetPicker path={type.detail} label="detail sprite" accept=".png" onChange={(detail) => edit({ detail })} />
      </Stack>
    </Stack>
  );
}
