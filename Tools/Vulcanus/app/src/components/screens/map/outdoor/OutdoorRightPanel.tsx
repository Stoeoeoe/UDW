import React from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Circle,
  Flex,
  HStack,
  IconButton,
  Input,
  Select,
  SimpleGrid,
  Slider,
  SliderFilledTrack,
  SliderThumb,
  SliderTrack,
  Text,
  VStack,
} from '@chakra-ui/react';
import { AddIcon, DeleteIcon } from '@chakra-ui/icons';
import { useEditorStore } from '../../../../store/useEditorStore';
import { useTerrainStore } from '../../../../store/useTerrainStore';
import { MAX_ELEVATION_LEVEL, type RampDirection } from '../../../../lib/mapElevation';
import { MAX_ROCK_HEIGHT, TEXELS_PER_TILE } from '../../../../lib/rockHeights';
import {
  createWaterBody,
  getWaterTypeOptions,
  nextWaterBodyName,
  waterBodyColorCss,
} from '../../../../lib/waterBodies';
import { DEFAULT_TILE_SIZE } from '../../../../config/constants';
import { PropertiesPanel } from '../../../panels/PropertiesPanel';
import { OpenResourceButton } from '../../../workspace/OpenResourceButton';
import { LinkInspector } from '../LinkInspector';
import { AnchorInspector } from '../AnchorInspector';
import { TriggerInspector } from '../TriggerInspector';
import { OutdoorRoadPanel } from './OutdoorRoadPanel';
import { OutdoorPlaceCatalog } from './OutdoorPlaceCatalog';
import { OutdoorOutliner } from './OutdoorOutliner';
import { activateOutdoorMode } from './outdoorModes';

interface BrushSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

const BrushSlider: React.FC<BrushSliderProps> = ({ label, value, min, max, step, display, onChange }) => (
  <Box>
    <HStack justify="space-between" mb={1}>
      <Text fontSize="10px" color="gray.400" textTransform="uppercase" fontWeight="bold">
        {label}
      </Text>
      <Text fontSize="xs" color="gray.200" fontFamily="mono">
        {display}
      </Text>
    </HStack>
    <Slider aria-label={label} min={min} max={max} step={step} value={value} onChange={onChange}>
      <SliderTrack bg="gray.600">
        <SliderFilledTrack bg="teal.400" />
      </SliderTrack>
      <SliderThumb boxSize={3.5} />
    </Slider>
  </Box>
);

const TerraceControls: React.FC = () => {
  const activeTool = useEditorStore((state) => state.activeTool);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const level = useEditorStore((state) => state.elevationLevel);
  const radius = useEditorStore((state) => state.elevationRadius);
  const direction = useEditorStore((state) => state.elevationRampDirection);
  const setLevel = useEditorStore((state) => state.setElevationLevel);
  const setRadius = useEditorStore((state) => state.setElevationRadius);
  const setDirection = useEditorStore((state) => state.setElevationRampDirection);

  return (
    <VStack align="stretch" spacing={3}>
      <ButtonGroup size="xs" isAttached w="full">
        <Button flex={1} isActive={activeTool === 'elevationBrush'} onClick={() => setActiveTool('elevationBrush')}>
          Level
        </Button>
        <Button flex={1} isActive={activeTool === 'elevationRamp'} onClick={() => setActiveTool('elevationRamp')}>
          Ramp
        </Button>
        <Button flex={1} isActive={activeTool === 'elevationLadder'} onClick={() => setActiveTool('elevationLadder')}>
          Ladder
        </Button>
        <Button flex={1} isActive={activeTool === 'elevationErase'} onClick={() => setActiveTool('elevationErase')}>
          Erase
        </Button>
      </ButtonGroup>

      {activeTool === 'elevationBrush' && (
        <>
          <BrushSlider
            label="Target level"
            value={level}
            min={0}
            max={MAX_ELEVATION_LEVEL}
            step={1}
            display={`${level}`}
            onChange={setLevel}
          />
          <BrushSlider
            label="Size"
            value={radius}
            min={0}
            max={16}
            step={1}
            display={`${radius} t`}
            onChange={setRadius}
          />
        </>
      )}

      {activeTool === 'elevationRamp' && (
        <Box>
          <Text fontSize="10px" color="gray.400" mb={1} textTransform="uppercase" fontWeight="bold">
            Ramp rises
          </Text>
          <Select
            size="xs"
            bg="gray.800"
            value={direction}
            onChange={(event) => setDirection(event.target.value as RampDirection)}
          >
            <option value="north">North</option>
            <option value="east">East</option>
            <option value="west">West</option>
          </Select>
        </Box>
      )}

      <Text fontSize="10px" color="gray.500" fontStyle="italic">
        Alt+click samples level · [ ] resizes brush · Toggle Contours to inspect steps.
      </Text>
    </VStack>
  );
};

const RockControls: React.FC = () => {
  const activeTool = useEditorStore((state) => state.activeTool);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const radius = useEditorStore((state) => state.mountainRadius);
  const strength = useEditorStore((state) => state.mountainStrength);
  const hardness = useEditorStore((state) => state.mountainHardness);
  const level = useEditorStore((state) => state.mountainLevel);
  const setRadius = useEditorStore((state) => state.setMountainRadius);
  const setStrength = useEditorStore((state) => state.setMountainStrength);
  const setHardness = useEditorStore((state) => state.setMountainHardness);
  const setLevel = useEditorStore((state) => state.setMountainLevel);
  const rockTypes = useTerrainStore((state) => state.palette?.rockTypes);
  const rockType = useEditorStore((state) => state.mountainRockType) ?? rockTypes?.[0]?.id;
  const setRockType = useEditorStore((state) => state.setMountainRockType);

  return (
    <VStack align="stretch" spacing={3}>
      <ButtonGroup size="xs" isAttached w="full">
        <Button flex={1} isActive={activeTool === 'elevationMountain'} onClick={() => setActiveTool('elevationMountain')}>
          Raise
        </Button>
        <Button flex={1} isActive={activeTool === 'elevationFlatten'} onClick={() => setActiveTool('elevationFlatten')}>
          Flatten
        </Button>
        <Button flex={1} isActive={activeTool === 'elevationSetLevel'} onClick={() => setActiveTool('elevationSetLevel')}>
          Set
        </Button>
        <Button flex={1} isActive={activeTool === 'elevationSmooth'} onClick={() => setActiveTool('elevationSmooth')}>
          Smooth
        </Button>
      </ButtonGroup>

      {(activeTool === 'elevationMountain' || activeTool === 'elevationSetLevel') && rockTypes && rockTypes.length > 0 && (
        <Box>
          <Text fontSize="10px" color="gray.400" mb={1.5} textTransform="uppercase" fontWeight="bold">
            Rock type
          </Text>
          <SimpleGrid columns={2} spacing={1.5}>
            {rockTypes.map((type) => {
              const active = type.id === rockType;
              const gradient = `linear-gradient(135deg, ${type.ramp[type.ramp.length - 1]}, ${type.ramp[0]})`;
              return (
                <Button
                  key={type.id}
                  h="auto"
                  p={1.5}
                  variant="ghost"
                  flexDirection="column"
                  alignItems="stretch"
                  gap={1}
                  border="1px solid"
                  borderColor={active ? 'teal.400' : 'editorShellBorder'}
                  bg={active ? 'whiteAlpha.200' : 'gray.800'}
                  onClick={() => setRockType(type.id)}
                >
                  <Box h="16px" w="full" rounded="sm" bg={gradient} border="1px solid" borderColor={type.outline} />
                  <Text fontSize="10px" noOfLines={1} textAlign="center">
                    {type.name}
                  </Text>
                </Button>
              );
            })}
          </SimpleGrid>
        </Box>
      )}

      {activeTool === 'elevationSetLevel' && (
        <BrushSlider
          label="Target level"
          value={level}
          min={0}
          max={MAX_ROCK_HEIGHT / TEXELS_PER_TILE}
          step={0.5}
          display={`${level.toFixed(1)} t`}
          onChange={setLevel}
        />
      )}

      <BrushSlider
        label="Size"
        value={radius}
        min={0.5}
        max={16}
        step={0.5}
        display={`${radius.toFixed(1)} t`}
        onChange={setRadius}
      />
      <BrushSlider
        label="Strength"
        value={strength}
        min={0.05}
        max={1}
        step={0.05}
        display={`${Math.round(strength * 100)}%`}
        onChange={setStrength}
      />
      <BrushSlider
        label="Hardness"
        value={hardness}
        min={0}
        max={0.9}
        step={0.05}
        display={`${Math.round(hardness * 100)}%`}
        onChange={setHardness}
      />

      <Text fontSize="10px" color="gray.500" fontStyle="italic">
        Left raises · Right lowers · Alt+click picks type · [ ] resizes brush.
      </Text>
    </VStack>
  );
};

const GroundControls: React.FC = () => {
  const terrainTypes = useEditorStore((state) => state.terrainTypes);
  const selectedTerrainId = useEditorStore((state) => state.selectedTerrainId);
  const setSelectedTerrain = useEditorStore((state) => state.setSelectedTerrain);
  const brushSize = useEditorStore((state) => state.brushSize);
  const setBrushSize = useEditorStore((state) => state.setBrushSize);
  const strength = useEditorStore((state) => state.groundBrushStrength);
  const setStrength = useEditorStore((state) => state.setGroundBrushStrength);

  return (
    <VStack align="stretch" spacing={3}>
      <Box>
        <Text fontSize="10px" color="gray.400" mb={1.5} textTransform="uppercase" fontWeight="bold">
          Ground material
        </Text>
        <SimpleGrid columns={2} spacing={1.5}>
          {terrainTypes.map((type) => {
            const active = selectedTerrainId === type.id;
            return (
              <HStack
                key={type.id}
                px={2}
                py={1.5}
                rounded="md"
                cursor="pointer"
                spacing={2}
                bg={active ? 'whiteAlpha.200' : 'gray.800'}
                border="1px solid"
                borderColor={active ? 'teal.400' : 'editorShellBorder'}
                _hover={{ bg: active ? 'whiteAlpha.200' : 'whiteAlpha.100' }}
                onClick={() => setSelectedTerrain(type.id)}
              >
                <Circle size="12px" bg={type.color} flexShrink={0} />
                <Text fontSize="xs" noOfLines={1}>
                  {type.displayName}
                </Text>
              </HStack>
            );
          })}
        </SimpleGrid>
      </Box>

      <BrushSlider
        label="Size"
        value={brushSize}
        min={1}
        max={10}
        step={1}
        display={`${((brushSize + 1) / 2).toFixed(1)} t`}
        onChange={setBrushSize}
      />
      <BrushSlider
        label="Strength"
        value={strength}
        min={0.05}
        max={1}
        step={0.05}
        display={`${Math.round(strength * 100)}%`}
        onChange={setStrength}
      />

      <Text fontSize="10px" color="gray.500" fontStyle="italic">
        Soft blended paint (4×4 cells per tile) · Alt+click picks material · [ ] resizes.
      </Text>
    </VStack>
  );
};

const WaterControls: React.FC = () => {
  const currentMap = useEditorStore((state) => state.currentMap);
  const selectedLayerId = useEditorStore((state) => state.selectedLayerId);
  const activeTool = useEditorStore((state) => state.activeTool);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const selectedWaterBodyId = useEditorStore((state) => state.selectedWaterBodyId);
  const selectWaterBody = useEditorStore((state) => state.selectWaterBody);
  const addWaterBody = useEditorStore((state) => state.addWaterBody);
  const updateWaterBody = useEditorStore((state) => state.updateWaterBody);
  const removeWaterBody = useEditorStore((state) => state.removeWaterBody);
  const clearFlow = useEditorStore((state) => state.clearFlow);
  const radiusPx = useEditorStore((state) => state.waterBrushRadius);
  const setRadiusPx = useEditorStore((state) => state.setWaterBrushRadius);
  const flowWidthPx = useEditorStore((state) => state.waterFlowStrokeWidth);
  const setFlowWidthPx = useEditorStore((state) => state.setWaterFlowStrokeWidth);
  const flowSpeed = useEditorStore((state) => state.waterFlowSpeed);
  const setFlowSpeed = useEditorStore((state) => state.setWaterFlowSpeed);
  const tileSize = useEditorStore((state) => state.project?.tileSize ?? DEFAULT_TILE_SIZE);
  const tileMetadataDefinitions = useEditorStore((state) => state.tileMetadataDefinitions);

  const layer =
    currentMap?.layers.find((entry) => entry.id === selectedLayerId && entry.kind === 'water') ??
    currentMap?.layers.find((entry) => entry.kind === 'water');
  const bodies = layer?.waterBodies ?? [];
  const selected = bodies.find((body) => body.id === selectedWaterBodyId) ?? bodies[0];
  const waterTypes = getWaterTypeOptions(tileMetadataDefinitions);

  if (!layer) return null;

  return (
    <VStack align="stretch" spacing={3}>
      <ButtonGroup size="xs" isAttached w="full">
        <Button flex={1} isActive={activeTool === 'waterBrush'} onClick={() => setActiveTool('waterBrush')}>
          Paint
        </Button>
        <Button flex={1} isActive={activeTool === 'waterErase'} onClick={() => setActiveTool('waterErase')}>
          Erase
        </Button>
        <Button flex={1} isActive={activeTool === 'waterFlow'} onClick={() => setActiveTool('waterFlow')}>
          Flow
        </Button>
      </ButtonGroup>

      {(activeTool === 'waterBrush' || activeTool === 'waterErase') && (
        <BrushSlider
          label="Size"
          value={radiusPx / tileSize}
          min={0.25}
          max={4}
          step={0.25}
          display={`${(radiusPx / tileSize).toFixed(2)} t`}
          onChange={(tiles) => setRadiusPx(Math.round(tiles * tileSize))}
        />
      )}

      {activeTool === 'waterFlow' && (
        <>
          <BrushSlider
            label="Reach"
            value={flowWidthPx / tileSize}
            min={0.25}
            max={8}
            step={0.25}
            display={`${(flowWidthPx / tileSize).toFixed(2)} t`}
            onChange={(tiles) => setFlowWidthPx(Math.round(tiles * tileSize))}
          />
          <BrushSlider
            label="Speed"
            value={flowSpeed}
            min={0.1}
            max={4}
            step={0.1}
            display={`${flowSpeed.toFixed(1)}×`}
            onChange={setFlowSpeed}
          />
        </>
      )}

      <HStack justify="space-between" pt={1} borderTop="1px" borderColor="editorShellBorder">
        <Text fontSize="10px" color="gray.400" textTransform="uppercase" fontWeight="bold">
          Bodies ({bodies.length})
        </Text>
        <Button
          size="xs"
          leftIcon={<AddIcon fontSize="9px" />}
          onClick={() =>
            addWaterBody(
              layer.id,
              createWaterBody(`water-${Date.now()}`, nextWaterBodyName(bodies), waterTypes[0] ?? 'Lake_1'),
            )
          }
        >
          Add
        </Button>
      </HStack>

      <VStack align="stretch" spacing={1} maxH="120px" overflowY="auto">
        {bodies.map((body, index) => (
          <HStack
            key={body.id}
            px={2}
            py={1.5}
            rounded="md"
            cursor="pointer"
            bg={body.id === selected?.id ? 'whiteAlpha.200' : 'transparent'}
            border="1px solid"
            borderColor={body.id === selected?.id ? 'teal.400' : 'transparent'}
            onClick={() => selectWaterBody(body.id)}
          >
            <Box w="10px" h="10px" rounded="sm" bg={waterBodyColorCss(index)} flexShrink={0} />
            <Text fontSize="xs" flex={1} noOfLines={1}>
              {body.name}
            </Text>
            <IconButton
              aria-label={`Delete ${body.name}`}
              icon={<DeleteIcon fontSize="10px" />}
              size="xs"
              variant="ghost"
              colorScheme="red"
              onClick={(event) => {
                event.stopPropagation();
                removeWaterBody(layer.id, body.id);
              }}
            />
          </HStack>
        ))}
      </VStack>

      {selected && (
        <VStack align="stretch" spacing={2} pt={1} borderTop="1px" borderColor="editorShellBorder">
          <Input
            size="xs"
            bg="gray.800"
            value={selected.name}
            onChange={(event) => updateWaterBody(layer.id, selected.id, { name: event.target.value })}
          />
          <Select
            size="xs"
            bg="gray.800"
            value={selected.waterType}
            onChange={(event) => updateWaterBody(layer.id, selected.id, { waterType: event.target.value })}
          >
            {waterTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </Select>
          <Checkbox
            size="sm"
            isChecked={selected.isFreshwater}
            onChange={(event) => updateWaterBody(layer.id, selected.id, { isFreshwater: event.target.checked })}
          >
            Freshwater
          </Checkbox>
          <Input
            size="xs"
            bg="gray.800"
            placeholder="Bank profile (optional)"
            value={selected.bankProfile ?? ''}
            onChange={(event) => updateWaterBody(layer.id, selected.id, { bankProfile: event.target.value })}
          />
          <Button
            size="xs"
            variant="outline"
            isDisabled={selected.flow.length === 0}
            onClick={() => clearFlow(layer.id, selected.id)}
          >
            Clear currents ({selected.flow.length})
          </Button>
        </VStack>
      )}
    </VStack>
  );
};

const BuildingInspectorCard: React.FC = () => {
  const currentMap = useEditorStore((state) => state.currentMap);
  const buildings = useEditorStore((state) => state.buildings);
  const selectedId = useEditorStore((state) => state.selectedBuildingInstanceId);
  const inVariation = useEditorStore((state) => !!state.activeVariationId);

  if (!currentMap || !selectedId) return null;
  const layer = currentMap.layers.find((entry) =>
    entry.kind === 'building' && entry.buildings?.some((item) => item.id === selectedId),
  );
  const instance = layer?.buildings?.find((item) => item.id === selectedId);
  const building = instance && buildings.find((entry) => entry.id === instance.buildingId);
  if (!layer || !instance || !building) return null;

  return (
    <VStack align="stretch" spacing={3}>
      <HStack justify="space-between">
        <Text fontSize="sm" fontWeight="semibold" noOfLines={1}>
          {building.name}
        </Text>
        <OpenResourceButton resource={{ type: 'building', id: building.id }} label="Open building" />
      </HStack>
      <Text fontSize="xs" color="gray.400" fontFamily="mono">
        Footprint at ({instance.x}, {instance.y})
      </Text>
      <Button
        size="xs"
        variant="outline"
        colorScheme="red"
        leftIcon={<DeleteIcon fontSize="10px" />}
        isDisabled={inVariation || layer.locked}
        title={inVariation ? 'Buildings are placed on the base map.' : undefined}
        onClick={() => useEditorStore.getState().removeBuilding(layer.id, instance.id)}
      >
        Remove from map
      </Button>
    </VStack>
  );
};

export const OutdoorRightPanel: React.FC = () => {
  const mode = useEditorStore((state) => state.outdoorMode);
  const rightTab = useEditorStore((state) => state.outdoorRightTab);
  const setRightTab = useEditorStore((state) => state.setOutdoorRightTab);
  const selectedLinkId = useEditorStore((state) => state.selectedLinkId);
  const selectedAnchorId = useEditorStore((state) => state.selectedAnchorId);
  const selectedTriggerId = useEditorStore((state) => state.selectedTriggerId);
  const selectedEntityId = useEditorStore((state) => state.selectedEntityId);
  const selectedObjectInstanceId = useEditorStore((state) => state.selectedObjectInstanceId);
  const selectedBuildingInstanceId = useEditorStore((state) => state.selectedBuildingInstanceId);
  const currentMap = useEditorStore((state) => state.currentMap);

  const hasSelection =
    !!selectedLinkId || !!selectedAnchorId || !!selectedTriggerId || !!selectedEntityId || !!selectedObjectInstanceId;

  const renderToolContent = () => {
    if (selectedLinkId) return <LinkInspector />;
    if (selectedAnchorId) return <AnchorInspector />;
    if (selectedTriggerId) return <TriggerInspector />;
    if (selectedEntityId || selectedObjectInstanceId) return <PropertiesPanel />;
    if (selectedBuildingInstanceId) return <BuildingInspectorCard />;

    switch (mode) {
      case 'terrace':
        return <TerraceControls />;
      case 'rock':
        return <RockControls />;
      case 'ground':
        return <GroundControls />;
      case 'water':
        return <WaterControls />;
      case 'roads':
        return <OutdoorRoadPanel />;
      case 'place':
        return <OutdoorPlaceCatalog />;
      case 'select':
      default:
        return (
          <VStack align="stretch" spacing={3}>
            <Text fontSize="xs" color="gray.300" fontWeight="semibold">
              World Select
            </Text>
            <Text fontSize="xs" color="gray.500">
              Click any building, object, entity, anchor, or trigger on the map to inspect it. Or pick a shaping mode on the left rail.
            </Text>
            <SimpleGrid columns={2} spacing={1.5} pt={1}>
              {(['terrace', 'rock', 'ground', 'water', 'roads', 'place'] as const).map((entry) => (
                <Button key={entry} size="xs" variant="outline" onClick={() => activateOutdoorMode(entry)} textTransform="capitalize">
                  {entry}
                </Button>
              ))}
            </SimpleGrid>
            {currentMap && (
              <Text fontSize="10px" color="gray.600" pt={2} fontFamily="mono">
                {currentMap.width}×{currentMap.height} tiles · outdoor format
              </Text>
            )}
          </VStack>
        );
    }
  };

  return (
    <Flex
      direction="column"
      w="296px"
      flexShrink={0}
      h="full"
      bg="editorPanelBg"
      borderLeft="1px"
      borderColor="editorShellBorder"
      overflow="hidden"
    >
      <Flex borderBottom="1px" borderColor="editorShellBorder" flexShrink={0}>
        <Button
          flex={1}
          size="xs"
          py={2}
          h="auto"
          rounded="none"
          variant="ghost"
          color={rightTab === 'tool' ? 'teal.200' : 'gray.400'}
          borderBottom="2px solid"
          borderBottomColor={rightTab === 'tool' ? 'teal.400' : 'transparent'}
          onClick={() => setRightTab('tool')}
        >
          {hasSelection && rightTab === 'tool' ? 'Inspector' : 'Tool'}
        </Button>
        <Button
          flex={1}
          size="xs"
          py={2}
          h="auto"
          rounded="none"
          variant="ghost"
          color={rightTab === 'outliner' ? 'teal.200' : 'gray.400'}
          borderBottom="2px solid"
          borderBottomColor={rightTab === 'outliner' ? 'teal.400' : 'transparent'}
          onClick={() => setRightTab('outliner')}
        >
          Outliner
        </Button>
      </Flex>

      <Box flex={1} minH={0} overflowY="auto" p={hasSelection && rightTab === 'tool' ? 0 : 3}>
        {rightTab === 'outliner' ? <OutdoorOutliner /> : renderToolContent()}
      </Box>
    </Flex>
  );
};
