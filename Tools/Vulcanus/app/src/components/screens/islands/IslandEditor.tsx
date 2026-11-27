import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  Flex,
  FormControl,
  FormHelperText,
  FormLabel,
  HStack,
  Image,
  Input,
  Select,
  Text,
  VStack,
  useToken,
} from '@chakra-ui/react';
import { EditorWorkspaceShell } from '../../common/EditorWorkspaceShell';
import { FiSun } from 'react-icons/fi';
import PanelHeader from '../../common/PanelHeader';
import { EmptyScreen } from '../common/EmptyScreen';
import { fileSystem } from '../../../lib/fileSystem';
import {
  isSandbankRecipe,
  sandbankHeight,
  sandbankIndex,
  sandbankRecipeFields,
  sandbankWidth,
} from '../../../lib/sandbank';
import {
  decodeIsland,
  encodeHeightMap,
  heightMapImage,
  packIsland,
  type IslandResource,
} from '../../../lib/sandbankFile';
import {
  generateIsland,
  islandArchetypes,
  islandValidationError,
  type IslandArchetype,
} from '../../../lib/islandTerrain';
import { useEditorStore } from '../../../store/useEditorStore';
import { islandTreeHeight } from '../../../lib/islandForest';

type TerrainTool = 'land' | 'water' | 'ridge' | 'arrival' | 'tree' | 'clear_tree';

export function IslandEditor({ islandId }: { islandId: string }) {
  const island = useEditorStore((state) => state.islands.find((entry) => entry.id === islandId));
  if (!island)
    return (
      <EmptyScreen
        icon={<FiSun />}
        title="Island unavailable"
        description="Choose an island from the explorer."
      />
    );
  return <IslandWorkspace island={island} />;
}

function IslandWorkspace({ island }: { island: IslandResource }) {
  const { id, terrain } = island;
  const updateIsland = useEditorStore((state) => state.updateIsland);
  const [recipe, setRecipe] = useState(terrain.recipe);
  const [archetype, setArchetype] = useState(terrain.archetype);
  const [tool, setTool] = useState<TerrainTool>('land');
  const [view, setView] = useState<'terrain' | 'height' | 'camera'>('terrain');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [water, sand, marker, shelf, ridge, cliff] = useToken('colors', [
    'blue.700',
    'yellow.200',
    'pink.600',
    'teal.300',
    'gray.400',
    'gray.700',
  ]);
  const isFlyIn = terrain.archetype === 'base:fly_in';
  const isForested = terrain.archetype === 'base:forested_island';
  const [grass, canopy] = useToken('colors', ['green.300', 'green.800']);
  const walkingLevel = islandArchetypes[terrain.archetype].walkingLevel;
  const tools = [
    ['land', isFlyIn ? 'Paint shelf' : isForested ? 'Paint grass' : 'Paint sand'],
    ['water', 'Paint water'],
    ['ridge', 'Paint ridge'],
    ['tree', 'Plant tree'],
    ['clear_tree', 'Remove tree'],
    ['arrival', 'Move arrival'],
  ] as const;
  const validityError = islandValidationError(terrain);
  const basename = id.replace(':', '_');
  const heightImage = useMemo(
    () => (view === 'height' ? heightMapImage(terrain) : undefined),
    [terrain, view],
  );

  useEffect(() => {
    const target = canvas.current;
    if (view === 'height' || !target) return;
    const projected = view === 'camera';
    target.width = sandbankWidth;
    target.height =
      sandbankHeight + (projected ? walkingLevel + (isForested ? islandTreeHeight : 1) : 0);
    const context = target.getContext('2d')!;
    const colors = [water, isForested ? grass : sand, shelf, ridge];
    const trees = new Set(terrain.trees.map(({ x, y }) => sandbankIndex(x, y)));
    context.fillStyle = water;
    context.fillRect(0, 0, target.width, target.height);
    for (let y = sandbankHeight - 1; y >= 0; y--) {
      for (let x = 0; x < sandbankWidth; x++) {
        const level = terrain.levels[sandbankIndex(x, y)];
        const row = target.height - 1 - y - (projected ? level : 0);
        if (projected && level) {
          const south = y > 0 ? terrain.levels[sandbankIndex(x, y - 1)] : 0;
          if (south < level) {
            context.fillStyle = cliff;
            context.fillRect(x, row + 1, 1, level - south);
          }
        }
        context.fillStyle = colors[level];
        context.fillRect(x, row, 1, 1);
        if (trees.has(sandbankIndex(x, y))) {
          context.fillStyle = canopy;
          if (projected) {
            context.fillRect(x, row - islandTreeHeight, 1, islandTreeHeight + 1);
            context.fillRect(x - 1, row - islandTreeHeight + 2, 3, 2);
          } else {
            context.fillRect(x, row, 1, 1);
          }
        }
      }
    }
    context.fillStyle = marker;
    const arrivalLevel = terrain.levels[sandbankIndex(terrain.arrival.x, terrain.arrival.y)];
    context.fillRect(
      terrain.arrival.x,
      target.height - 1 - terrain.arrival.y - (projected ? arrivalLevel : 0),
      1,
      1,
    );
  }, [
    view,
    terrain,
    walkingLevel,
    water,
    sand,
    marker,
    shelf,
    ridge,
    cliff,
    isForested,
    grass,
    canopy,
  ]);

  const edit = (event: PointerEvent<HTMLCanvasElement>) => {
    if (busy || view !== 'terrain') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * sandbankWidth);
    const y =
      sandbankHeight - 1 - Math.floor(((event.clientY - rect.top) / rect.height) * sandbankHeight);
    if (x < 0 || x >= sandbankWidth || y < 0 || y >= sandbankHeight) return;
    // Read the current draft so consecutive pointer events cannot overwrite each other's edits.
    const current = useEditorStore.getState().islands.find((entry) => entry.id === id)!.terrain;
    if (tool === 'arrival') {
      if (current.arrival.x !== x || current.arrival.y !== y) {
        updateIsland(id, { terrain: { ...current, arrival: { x, y } } });
      }
      return;
    }
    const index = sandbankIndex(x, y);
    if (tool === 'tree' || tool === 'clear_tree') {
      const trees = current.trees.filter((cell) => cell.x !== x || cell.y !== y);
      if (tool === 'tree') trees.push({ x, y });
      if (trees.length !== current.trees.length)
        updateIsland(id, { terrain: { ...current, trees } });
      return;
    }
    const value = tool === 'water' ? 0 : walkingLevel + Number(tool === 'ridge');
    if (current.levels[index] === value) return;
    const levels = current.levels.slice();
    levels[index] = value;
    const trees =
      value === 0 ? current.trees.filter((cell) => cell.x !== x || cell.y !== y) : current.trees;
    updateIsland(id, { terrain: { ...current, levels, trees } });
  };

  const runFileAction = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const controls = (
    <Flex direction="column" h="full">
      <PanelHeader label="Generation" title={islandArchetypes[terrain.archetype].label} />
      <VStack p={4} spacing={4} align="stretch" overflowY="auto">
        <FormControl>
          <FormLabel>Archetype</FormLabel>
          <Select
            size="sm"
            value={archetype}
            onChange={(event) => setArchetype(event.target.value as IslandArchetype)}
          >
            {Object.entries(islandArchetypes).map(([id, definition]) => (
              <option key={id} value={id}>
                {definition.label}
              </option>
            ))}
          </Select>
        </FormControl>
        {sandbankRecipeFields.map(({ key, label, min, max, step }) => (
          <FormControl key={key}>
            <FormLabel>{label}</FormLabel>
            <Input
              type="number"
              size="sm"
              min={min}
              max={max}
              step={step}
              value={Number.isFinite(recipe[key]) ? recipe[key] : ''}
              onChange={(event) => setRecipe({ ...recipe, [key]: event.target.valueAsNumber })}
            />
            {key === 'seed' && <FormHelperText>Use -1 for a fresh seed each time.</FormHelperText>}
          </FormControl>
        ))}
        <Button
          isDisabled={!isSandbankRecipe(recipe, true) || busy}
          size="sm"
          colorScheme="teal"
          onClick={() => {
            updateIsland(id, { terrain: generateIsland(archetype, recipe) });
            setTool('land');
          }}
        >
          Generate Terrain
        </Button>
        <Text color="editorMutedText" fontSize="xs">
          Applied seed {terrain.recipe.seed}
        </Text>
      </VStack>
    </Flex>
  );

  return (
    <EditorWorkspaceShell
      leftPanel={controls}
      leftPanelDefaultSize={25}
      leftPanelMinSize={18}
      content={
        <Flex h="full" direction="column">
          <HStack
            p={3}
            spacing={3}
            borderBottomWidth="1px"
            borderColor="editorShellBorder"
            flexWrap="wrap"
          >
            <ButtonGroup size="sm" isAttached variant="outline">
              <Button aria-pressed={view === 'terrain'} onClick={() => setView('terrain')}>
                Terrain
              </Button>
              <Button aria-pressed={view === 'height'} onClick={() => setView('height')}>
                Height Map
              </Button>
              <Button aria-pressed={view === 'camera'} onClick={() => setView('camera')}>
                Camera Preview
              </Button>
            </ButtonGroup>
            <HStack ml="auto" flexWrap="wrap">
              <Input
                ref={fileInput}
                type="file"
                accept=".visland"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  const project = useEditorStore.getState().project;
                  void runFileAction(async () => {
                    const imported = await decodeIsland(JSON.parse(await file.text()));
                    if (useEditorStore.getState().project === project) {
                      updateIsland(id, { terrain: imported });
                      setRecipe(imported.recipe);
                      setArchetype(imported.archetype);
                      setTool('land');
                    }
                  });
                }}
              />
              <Button size="sm" isDisabled={busy} onClick={() => fileInput.current?.click()}>
                Import Island
              </Button>
              <Button
                size="sm"
                isDisabled={busy}
                onClick={() =>
                  void runFileAction(async () => {
                    await fileSystem.exportFile(`${basename}.png`, await encodeHeightMap(terrain));
                  })
                }
              >
                Export PNG
              </Button>
              <Button
                size="sm"
                isDisabled={busy || !!validityError}
                onClick={() =>
                  void runFileAction(() => {
                    const { terrain: current, ...metadata } = island;
                    const json = JSON.stringify({ ...metadata, ...packIsland(current) }, null, 2);
                    return fileSystem.exportFile(
                      `${basename}.visland`,
                      new Blob([json], { type: 'application/json' }),
                    );
                  })
                }
              >
                Export Island
              </Button>
            </HStack>
          </HStack>
          <VStack flex={1} minH={0} p={4} spacing={3} justify="center" overflow="auto">
            {view !== 'height' ? (
              <Box
                as="canvas"
                ref={canvas}
                display="block"
                w="full"
                maxW="640px"
                borderWidth="1px"
                borderColor="editorBorderLight"
                sx={{ imageRendering: 'pixelated', touchAction: 'none' }}
                aria-label={
                  view === 'camera'
                    ? 'Fixed-camera island preview'
                    : `${isFlyIn || isForested ? 'Island' : 'Sandbank'} map. Pink marks the arrival point.`
                }
                onPointerDown={(event) => {
                  if (event.button === 0) edit(event);
                }}
                onPointerMove={(event) => {
                  if (tool !== 'arrival' && event.buttons === 1) edit(event);
                }}
              />
            ) : (
              <Image
                src={heightImage}
                alt="Island height map"
                w="full"
                maxW="640px"
                borderWidth="1px"
                borderColor="editorBorderLight"
                sx={{ imageRendering: 'pixelated' }}
              />
            )}
            {view === 'terrain' ? (
              <ButtonGroup size="sm" isAttached>
                {tools
                  .filter(([value]) => {
                    if (value === 'ridge') return isFlyIn;
                    if (value === 'tree' || value === 'clear_tree') return isForested;
                    return true;
                  })
                  .map(([value, label]) => (
                    <Button
                      key={value}
                      aria-pressed={value === tool}
                      variant={value === tool ? 'solid' : 'outline'}
                      onClick={() => setTool(value)}
                    >
                      {label}
                    </Button>
                  ))}
              </ButtonGroup>
            ) : view === 'height' ? (
              <Text fontSize="xs" color="editorMutedText">
                {isFlyIn
                  ? 'Black water · Gray shelf · White ridge'
                  : isForested
                    ? 'Black water · White grass'
                    : 'Black water · White sand'}{' '}
                · {sandbankWidth} × {sandbankHeight}
              </Text>
            ) : null}
          </VStack>
          {(error || validityError) && (
            <Text p={3} role="alert" color="red.300">
              {error || validityError}
            </Text>
          )}
        </Flex>
      }
    />
  );
}
