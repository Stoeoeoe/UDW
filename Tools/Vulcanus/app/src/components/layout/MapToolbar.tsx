import React from 'react';
import {
  HStack,
  Button,
  ButtonGroup,
  Tooltip,
  NumberInput,
  NumberInputField,
  Select,
  Slider,
  SliderFilledTrack,
  SliderThumb,
  SliderTrack,
  Text,
} from '@chakra-ui/react';
import {
  FiEdit2,
  FiTrash2,
  FiUser,
  FiLink,
  FiShuffle,
  FiDroplet,
  FiGrid,
  FiMaximize,
  FiMousePointer,
  FiShield,
  FiNavigation,
  FiLayers,
  FiRefreshCw,
  FiPenTool,
  FiCircle,
  FiMaximize2,
  FiMinimize2,
  FiWind,
  FiXCircle,
  FiHome,
} from 'react-icons/fi';
import { FaMountain } from 'react-icons/fa';
import { GiFlatPlatform, GiLevelEndFlag, GiMountains, GiWaveSurfer } from 'react-icons/gi';
import { useEditorStore } from '../../store/useEditorStore';
import { useTerrainStore } from '../../store/useTerrainStore';
import { getEffectiveToolLayerKind } from '../../store/storeHelpers';
import { ToolType } from '../../types/editor';
import { LayerKind } from '../../types/schema';
import { MAX_ELEVATION_LEVEL, type RampDirection } from '../../lib/mapElevation';
import { isRockBrush, MAX_ROCK_HEIGHT, TEXELS_PER_TILE } from '../../lib/rockHeights';
import { tileLevels } from '../../lib/reliefCells';
import { Toolbar, ToolItem } from '../common/Toolbar';

/** Tools shown per layer kind */
const TOOLS_BY_KIND: Record<LayerKind, ToolItem[]> = {
  terrain: [
    { id: 'terrain', icon: FaMountain, label: 'Paint Terrain (B)', group: 'terrain' },
    { id: 'erase', icon: FiTrash2, label: 'Erase (E)', group: 'terrain' },
  ],
  visual: [
    { id: 'stamp', icon: FiEdit2, label: 'Stamp (B)', group: 'tiles' },
    { id: 'random', icon: FiShuffle, label: 'Random (R)', group: 'tiles' },
    { id: 'erase', icon: FiTrash2, label: 'Erase (E)', group: 'tiles' },
    { id: 'fill', icon: FiDroplet, label: 'Bucket Fill (G)', group: 'tiles' },
  ],
  object: [
    {
      id: 'objectSelect',
      icon: FiMousePointer,
      label: 'Select / Move Object (M)',
      group: 'objects',
    },
    { id: 'objectPlace', icon: FiEdit2, label: 'Place Object (N)', group: 'objects' },
    { id: 'objectDelete', icon: FiTrash2, label: 'Delete Object (X)', group: 'objects' },
  ],
  stamp: [
    { id: 'stampSelect', icon: FiMousePointer, label: 'Select / Move Stamp (M)', group: 'stamps' },
    { id: 'stampPlace', icon: FiEdit2, label: 'Place Stamp (N)', group: 'stamps' },
  ],
  building: [
    {
      id: 'buildingSelect',
      icon: FiMousePointer,
      label: 'Select / Move Building (M)',
      group: 'buildings',
    },
    { id: 'buildingPlace', icon: FiHome, label: 'Place Building (N)', group: 'buildings' },
  ],
  collision: [
    { id: 'collisionSelect', icon: FiMousePointer, label: 'Select / Move (V)', group: 'collision' },
    { id: 'collisionRect', icon: FiMaximize, label: 'Draw Rectangle (T)', group: 'collision' },
    { id: 'collisionPolygon', icon: FiPenTool, label: 'Draw Polygon', group: 'collision' },
    { id: 'collisionCircle', icon: FiCircle, label: 'Draw Circle', group: 'collision' },
  ],
  navigation: [
    { id: 'select', icon: FiMousePointer, label: 'Select (V)', group: 'nav' },
    { id: 'anchorPlace', icon: FiUser, label: 'Place Anchor (A)', group: 'nav' },
    { id: 'triggerPlace', icon: FiMaximize, label: 'Draw Trigger (T)', group: 'nav' },
    { id: 'triggerPolygon', icon: FiPenTool, label: 'Draw Polygon Trigger', group: 'nav' },
    { id: 'linkPlace', icon: FiLink, label: 'Link (N) — click a trigger', group: 'nav' },
  ],
  metadata: [
    { id: 'stamp', icon: FiEdit2, label: 'Paint (B)', group: 'metadata' },
    { id: 'erase', icon: FiTrash2, label: 'Erase (E)', group: 'metadata' },
  ],
  water: [
    { id: 'waterBrush', icon: FiEdit2, label: 'Paint Water (B)', group: 'water' },
    { id: 'waterErase', icon: FiTrash2, label: 'Erase Water (E)', group: 'water' },
    { id: 'waterFlow', icon: FiWind, label: 'Draw Current (F)', group: 'water-flow' },
    { id: 'waterFlowErase', icon: FiXCircle, label: 'Remove Current', group: 'water-flow' },
  ],
  elevation: [
    { id: 'elevationBrush', icon: FaMountain, label: 'Paint Elevation (B)', group: 'elevation' },
    { id: 'elevationMountain', icon: GiMountains, label: 'Mountain: raise rock, right-click lowers', group: 'elevation' },
    { id: 'elevationFlatten', icon: GiFlatPlatform, label: 'Flatten: even rock out to the height you start on', group: 'elevation' },
    { id: 'elevationSetLevel', icon: GiLevelEndFlag, label: 'Set Level: bring rock to a fixed level', group: 'elevation' },
    { id: 'elevationSmooth', icon: GiWaveSurfer, label: 'Smooth: soften bumps and steps in rock', group: 'elevation' },
    { id: 'elevationRamp', icon: FiNavigation, label: 'Place Ramp', group: 'elevation' },
    { id: 'elevationLadder', icon: FiGrid, label: 'Place Ladder', group: 'elevation' },
    { id: 'elevationLedge', icon: FiEdit2, label: 'Paint Pull-Up Ledge (right-click erases)', group: 'elevation' },
    { id: 'elevationErase', icon: FiTrash2, label: 'Remove Ramp or Ladder (E)', group: 'elevation' },
  ],
  entity: [
    {
      id: 'entitySelect',
      icon: FiMousePointer,
      label: 'Select / Move (M)',
      group: 'entities',
    },
    {
      id: 'entityPlace',
      icon: FiUser,
      label: 'Place Entity (N)',
      group: 'entities',
    },
    {
      id: 'entityDelete',
      icon: FiTrash2,
      label: 'Delete Entity (X)',
      group: 'entities',
    },
  ],
};

const FALLBACK_TOOLS: ToolItem[] = [
  { id: 'stamp', icon: FiEdit2, label: 'Stamp (B)', group: 'tiles' },
];

export const MapToolbar: React.FC = () => {
  const activeTool = useEditorStore((state) => state.activeTool);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const entitySnapMode = useEditorStore((state) => state.entitySnapMode);
  const setEntitySnapMode = useEditorStore((state) => state.setEntitySnapMode);
  const selectedLayerId = useEditorStore((state) => state.selectedLayerId);
  const currentMap = useEditorStore((state) => state.currentMap);
  const waterBrushRadius = useEditorStore((state) => state.waterBrushRadius);
  const setWaterBrushRadius = useEditorStore((state) => state.setWaterBrushRadius);
  const waterFlowStrokeWidth = useEditorStore((state) => state.waterFlowStrokeWidth);
  const setWaterFlowStrokeWidth = useEditorStore((state) => state.setWaterFlowStrokeWidth);
  const waterFlowSpeed = useEditorStore((state) => state.waterFlowSpeed);
  const setWaterFlowSpeed = useEditorStore((state) => state.setWaterFlowSpeed);

  const selectedLayer = currentMap?.layers.find((l) => l.id === selectedLayerId);
  const effectiveKind = selectedLayer ? getEffectiveToolLayerKind(selectedLayer) : null;
  const tools = effectiveKind ? (TOOLS_BY_KIND[effectiveKind] ?? FALLBACK_TOOLS) : FALLBACK_TOOLS;

  const showSnapToggle =
    selectedLayer?.kind === 'entity' ||
    selectedLayer?.kind === 'navigation' ||
    selectedLayer?.kind === 'collision' ||
    effectiveKind === 'object';

  return (
    <HStack spacing={4}>
      <Toolbar
        items={tools}
        activeId={activeTool}
        onActivate={(id) => setActiveTool(id as ToolType)}
      />

      {effectiveKind === 'elevation' && <ElevationControls />}
      {effectiveKind === 'elevation' && <HoveredElevation />}

      {selectedLayer?.kind === 'water' &&
        (activeTool === 'waterBrush' || activeTool === 'waterErase') && (
          <HStack spacing={2}>
            <Text fontSize="xs" color="gray.400">
              Brush radius (px)
            </Text>
            <NumberInput
              size="xs"
              w="16"
              min={0}
              max={64}
              value={waterBrushRadius}
              onChange={(_, value) => setWaterBrushRadius(Number.isNaN(value) ? 0 : value)}
            >
              <NumberInputField />
            </NumberInput>
          </HStack>
        )}

      {selectedLayer?.kind === 'water' && activeTool === 'waterFlow' && (
        <HStack spacing={2}>
          <Text fontSize="xs" color="gray.400">
            Reach (px)
          </Text>
          <NumberInput
            size="xs"
            w="16"
            min={2}
            max={128}
            value={waterFlowStrokeWidth}
            onChange={(_, value) => setWaterFlowStrokeWidth(Number.isNaN(value) ? 2 : value)}
          >
            <NumberInputField />
          </NumberInput>
          <Text fontSize="xs" color="gray.400">
            Speed
          </Text>
          <NumberInput
            size="xs"
            w="16"
            min={0.1}
            max={4}
            step={0.1}
            value={waterFlowSpeed}
            onChange={(_, value) => setWaterFlowSpeed(Number.isNaN(value) ? 1 : value)}
          >
            <NumberInputField />
          </NumberInput>
        </HStack>
      )}

      {showSnapToggle && (
        <ButtonGroup size="xs" isAttached variant="outline">
          <Tooltip label="Snap to grid" fontSize="xs">
            <Button
              bg={entitySnapMode === 'grid' ? 'purple.600' : 'transparent'}
              color={entitySnapMode === 'grid' ? 'white' : 'gray.400'}
              borderColor="editorBorderLight"
              _hover={{ bg: entitySnapMode === 'grid' ? 'purple.500' : 'gray.800' }}
              onClick={() => setEntitySnapMode('grid')}
            >
              <FiGrid />
            </Button>
          </Tooltip>
          <Tooltip label="Pixel perfect" fontSize="xs">
            <Button
              bg={entitySnapMode === 'pixel' ? 'purple.600' : 'transparent'}
              color={entitySnapMode === 'pixel' ? 'white' : 'gray.400'}
              borderColor="editorBorderLight"
              _hover={{ bg: entitySnapMode === 'pixel' ? 'purple.500' : 'gray.800' }}
              onClick={() => setEntitySnapMode('pixel')}
            >
              <FiMaximize />
            </Button>
          </Tooltip>
        </ButtonGroup>
      )}
    </HStack>
  );
};

function ElevationControls() {
  const tool = useEditorStore((state) => state.activeTool);
  const level = useEditorStore((state) => state.elevationLevel);
  const radius = useEditorStore((state) => state.elevationRadius);
  const direction = useEditorStore((state) => state.elevationRampDirection);
  const setLevel = useEditorStore((state) => state.setElevationLevel);
  const setRadius = useEditorStore((state) => state.setElevationRadius);
  const setDirection = useEditorStore((state) => state.setElevationRampDirection);

  if (tool === 'elevationRamp') {
    return (
      <Select size="xs" w="auto" aria-label="Ramp rises" value={direction}
        onChange={(event) => setDirection(event.target.value as RampDirection)}>
        <option value="north">Rises north</option>
        <option value="east">Rises east</option>
        <option value="west">Rises west</option>
      </Select>
    );
  }
  if (isRockBrush(tool)) return <MountainControls />;
  if (tool === 'elevationLedge') {
    return (
      <HStack spacing={2}>
        <Text fontSize="xs" color="gray.400">Radius (tiles)</Text>
        <NumberInput w="16" size="xs" min={0} max={16} value={radius}
          onChange={(_, value) => setRadius(Number.isNaN(value) ? 0 : value)}>
          <NumberInputField aria-label="Ledge brush radius" />
        </NumberInput>
      </HStack>
    );
  }
  if (tool !== 'elevationBrush') return null;
  return (
    <HStack spacing={2}>
      <Text fontSize="xs" color="gray.400">Level</Text>
      <NumberInput w="16" size="xs" min={0} max={MAX_ELEVATION_LEVEL} value={level} onChange={(_, value) => setLevel(value)}>
        <NumberInputField aria-label="Elevation level" />
      </NumberInput>
      <Text fontSize="xs" color="gray.400">Radius (tiles)</Text>
      <NumberInput w="16" size="xs" min={0} max={16} value={radius}
        onChange={(_, value) => setRadius(Number.isNaN(value) ? 0 : value)}>
        <NumberInputField aria-label="Elevation brush radius" />
      </NumberInput>
    </HStack>
  );
}

function MountainControls() {
  const tool = useEditorStore((state) => state.activeTool);
  const level = useEditorStore((state) => state.mountainLevel);
  const setLevel = useEditorStore((state) => state.setMountainLevel);
  const radius = useEditorStore((state) => state.mountainRadius);
  const strength = useEditorStore((state) => state.mountainStrength);
  const hardness = useEditorStore((state) => state.mountainHardness);
  const setRadius = useEditorStore((state) => state.setMountainRadius);
  const setStrength = useEditorStore((state) => state.setMountainStrength);
  const setHardness = useEditorStore((state) => state.setMountainHardness);
  const rockTypes = useTerrainStore((state) => state.palette?.rockTypes);
  const rockType = useEditorStore((state) => state.mountainRockType) ?? rockTypes?.[0]?.id;
  const setRockType = useEditorStore((state) => state.setMountainRockType);
  const slider = (label: string, value: number, min: number, max: number, step: number, onChange: (value: number) => void, shown: string) => (
    <>
      <Text fontSize="xs" color="gray.400">{label}</Text>
      <Slider w="20" size="sm" aria-label={`Mountain ${label.toLowerCase()}`} min={min} max={max} step={step} value={value} onChange={onChange}>
        <SliderTrack><SliderFilledTrack /></SliderTrack>
        <SliderThumb />
      </Slider>
      <Text fontSize="xs" color="gray.400" minW="8">{shown}</Text>
    </>
  );
  return (
    <HStack spacing={2}>
      {(tool === 'elevationMountain' || tool === 'elevationSetLevel') && (
        <Select size="xs" w="auto" aria-label="Mountain rock type" value={rockType ?? ''} isDisabled={!rockTypes?.length}
          onChange={(event) => setRockType(event.target.value)}>
          {rockTypes?.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
        </Select>
      )}
      {tool === 'elevationSetLevel' &&
        slider('Level', level, 0, MAX_ROCK_HEIGHT / TEXELS_PER_TILE, 0.5, setLevel, `${level}`)}
      {slider('Size', radius, 0.5, 16, 0.5, setRadius, `${radius}`)}
      {slider('Strength', strength, 0.05, 1, 0.05, setStrength, `${Math.round(strength * 100)}%`)}
      {slider('Hardness', hardness, 0, 0.9, 0.05, setHardness, `${Math.round(hardness * 100)}%`)}
    </HStack>
  );
}

function HoveredElevation() {
  const level = useEditorStore(({ currentMap: map, hoveredTile: tile }) => {
    if (!map?.relief || !tile || tile.x < 0 || tile.x >= map.width || tile.y < 0 || tile.y >= map.height) {
      return undefined;
    }
    return tileLevels(map.relief, map.width)[(map.height - 1 - tile.y) * map.width + tile.x];
  });
  return (
    <Text fontSize="xs" color="gray.400" minW="20">
      {level === undefined ? '' : level < 0 ? `Depth ${-level}` : `Tile level ${level}`}
    </Text>
  );
}

export const MapToolbarActions: React.FC = () => {
  const showCollisionOverlay = useEditorStore((state) => state.showCollisionOverlay);
  const setShowCollisionOverlay = useEditorStore((state) => state.setShowCollisionOverlay);
  const showNavigationCostOverlay = useEditorStore((state) => state.showNavigationCostOverlay);
  const setShowNavigationCostOverlay = useEditorStore(
    (state) => state.setShowNavigationCostOverlay,
  );
  const showTerrainOverlay = useEditorStore((state) => state.showTerrainOverlay);
  const setShowTerrainOverlay = useEditorStore((state) => state.setShowTerrainOverlay);
  const showGameView = useEditorStore((state) => state.showGameView);
  const setShowGameView = useEditorStore((state) => state.setShowGameView);
  const outdoor = useEditorStore((state) => state.shownMap?.metadata?.locationType !== 'Indoor');
  const mapFullscreen = useEditorStore((state) => state.mapFullscreen);
  const setMapFullscreen = useEditorStore((state) => state.setMapFullscreen);
  const reloadTerrainLayers = useEditorStore((state) => state.reloadTerrainLayers);

  return (
    <HStack spacing={2}>
      <Tooltip
        label={showCollisionOverlay ? 'Hide collision overlay' : 'Show collision overlay'}
        fontSize="xs"
      >
        <Button
          size="xs"
          variant={showCollisionOverlay ? 'solid' : 'outline'}
          colorScheme="orange"
          onClick={() => setShowCollisionOverlay(!showCollisionOverlay)}
          aria-label="Toggle collision overlay"
        >
          <FiShield />
        </Button>
      </Tooltip>

      <Tooltip
        label={
          showNavigationCostOverlay
            ? 'Hide navigation cost overlay'
            : 'Show navigation cost overlay'
        }
        fontSize="xs"
      >
        <Button
          size="xs"
          variant={showNavigationCostOverlay ? 'solid' : 'outline'}
          colorScheme="teal"
          onClick={() => setShowNavigationCostOverlay(!showNavigationCostOverlay)}
          aria-label="Toggle navigation cost overlay"
        >
          <FiNavigation />
        </Button>
      </Tooltip>

      <Tooltip label="Reload terrain layers" fontSize="xs">
        <Button
          size="xs"
          variant="outline"
          colorScheme="green"
          onClick={reloadTerrainLayers}
          aria-label="Reload terrain layers"
        >
          <FiRefreshCw />
        </Button>
      </Tooltip>

      <Tooltip
        label={showTerrainOverlay ? 'Hide terrain overlay' : 'Show terrain overlay'}
        fontSize="xs"
      >
        <Button
          size="xs"
          variant={showTerrainOverlay ? 'solid' : 'outline'}
          colorScheme="green"
          onClick={() => setShowTerrainOverlay(!showTerrainOverlay)}
          aria-label="Toggle terrain overlay"
        >
          <FiLayers />
        </Button>
      </Tooltip>

      {outdoor && (
        <Tooltip label={showGameView ? 'Show the flat top view' : 'Show the map through the game camera'} fontSize="xs">
          <Button
            size="xs"
            variant={showGameView ? 'solid' : 'outline'}
            colorScheme="teal"
            onClick={() => setShowGameView(!showGameView)}
            aria-label="Toggle game view"
          >
            <FaMountain />
          </Button>
        </Tooltip>
      )}

      <Tooltip
        label={mapFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen map (Ctrl+Shift+F)'}
        fontSize="xs"
      >
        <Button
          size="xs"
          variant={mapFullscreen ? 'solid' : 'outline'}
          colorScheme="blue"
          onClick={() => setMapFullscreen(!mapFullscreen)}
          aria-label={mapFullscreen ? 'Exit fullscreen map' : 'Fullscreen map'}
        >
          {mapFullscreen ? <FiMinimize2 /> : <FiMaximize2 />}
        </Button>
      </Tooltip>
    </HStack>
  );
};
