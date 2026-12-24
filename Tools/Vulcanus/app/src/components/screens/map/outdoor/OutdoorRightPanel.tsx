import React, { useEffect, useMemo, useRef } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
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
import { fileSystem } from '../../../../lib/fileSystem';
import { paintableGround } from '../../../../lib/terrainPalette';
import { MAX_ELEVATION_LEVEL, type RampDirection } from '../../../../lib/mapElevation';
import { MAX_ROCK_HEIGHT, TEXELS_PER_TILE } from '../../../../lib/rockHeights';
import { ROCK_PIECE_DEFAULTS } from '../../../../lib/rockPieces';
import type { RockPiece, RockPieceShape } from '../../../../types/schema';
import type { RockType } from '../../../../lib/rockTypes';
import { defaultCliffType } from '../../../../lib/cliffTypes';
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

const RockTypeSwatches: React.FC<{ types: RockType[]; selected: string | undefined; onPick: (id: string) => void }> = ({
  types,
  selected,
  onPick,
}) => (
  <Box>
    <Text fontSize="10px" color="gray.400" mb={1.5} textTransform="uppercase" fontWeight="bold">
      Rock type
    </Text>
    <SimpleGrid columns={2} spacing={1.5}>
      {types.map((type) => {
        const active = type.id === selected;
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
            aria-pressed={active}
            onClick={() => onPick(type.id)}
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
  const palette = useTerrainStore((state) => state.palette);
  const relief = useEditorStore((state) => state.currentMap?.relief);
  const defaultRock = defaultCliffType(relief, palette);
  const rockType = useEditorStore((state) => state.terraceRockType) ?? defaultRock;
  const setRockType = useEditorStore((state) => state.setTerraceRockType);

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
        <Button flex={1} isActive={activeTool === 'elevationLedge'} onClick={() => setActiveTool('elevationLedge')}>
          Ledge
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
            display={`${radius * 2 + 1} t`}
            onChange={setRadius}
          />
          {/* Without a default rock the palette draws no cliffs to give a type. */}
          {defaultRock && palette?.rockTypes && (
            <RockTypeSwatches types={palette.rockTypes} selected={rockType} onPick={setRockType} />
          )}
        </>
      )}

      {activeTool === 'elevationLedge' && (
        <>
          <BrushSlider
            label="Size"
            value={radius}
            min={0}
            max={16}
            step={1}
            display={`${radius * 2 + 1} t`}
            onChange={setRadius}
          />
          <Text fontSize="10px" color="gray.500" fontStyle="italic">
            Left-click paints pull-up ledges on cliff rims · Right-click erases · [ ] resizes brush.
          </Text>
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
        Alt+click samples level and rock · [ ] resizes brush · Toggle Contours to inspect steps.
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
  const vegetation = useEditorStore((state) => state.rockVegetationValue);
  const setVegetation = useEditorStore((state) => state.setRockVegetationValue);
  const setLevel = useEditorStore((state) => state.setMountainLevel);
  const rockTypes = useTerrainStore((state) => state.palette?.rockTypes);
  const rockType = useEditorStore((state) => state.mountainRockType) ?? rockTypes?.[0]?.id;
  const setRockType = useEditorStore((state) => state.setMountainRockType);
  const currentMap = useEditorStore((state) => state.currentMap);
  const commitElevation = useEditorStore((state) => state.commitElevation);
  const rockPieceShape = useEditorStore((state) => state.rockPieceShape);
  const rockPieceRadius = useEditorStore((state) => state.rockPieceRadius);
  const rockPieceHeight = useEditorStore((state) => state.rockPieceHeight);
  const rockPieceRotation = useEditorStore((state) => state.rockPieceRotation);
  const rockPieceSeed = useEditorStore((state) => state.rockPieceSeed);
  const selectedRockPieceId = useEditorStore((state) => state.selectedRockPieceId);
  const setRockPieceShape = useEditorStore((state) => state.setRockPieceShape);
  const setRockPieceRadius = useEditorStore((state) => state.setRockPieceRadius);
  const setRockPieceHeight = useEditorStore((state) => state.setRockPieceHeight);
  const setRockPieceRotation = useEditorStore((state) => state.setRockPieceRotation);
  const setRockPieceSeed = useEditorStore((state) => state.setRockPieceSeed);
  const setSelectedRockPieceId = useEditorStore((state) => state.setSelectedRockPieceId);

  const elevationLayer = currentMap?.layers.find((entry) => entry.kind === 'elevation');
  const pieces = currentMap?.relief?.rockPieces ?? [];
  const selectedPiece = activeTool === 'elevationPiece' ? pieces.find((p) => p.id === selectedRockPieceId) ?? null : null;

  const updateSelectedPiece = (patch: Partial<RockPiece>) => {
    if (!currentMap?.relief || !elevationLayer || !selectedPiece) return;
    const next = structuredClone(currentMap.relief);
    next.rockPieces = (next.rockPieces ?? []).map((entry) =>
      entry.id === selectedPiece.id ? { ...entry, ...patch } : entry,
    );
    commitElevation(currentMap.id, elevationLayer.id, currentMap.relief, next);
  };

  const deleteSelectedPiece = () => {
    if (!currentMap?.relief || !elevationLayer || !selectedPiece) return;
    const next = structuredClone(currentMap.relief);
    next.rockPieces = (next.rockPieces ?? []).filter((entry) => entry.id !== selectedPiece.id);
    commitElevation(currentMap.id, elevationLayer.id, currentMap.relief, next);
    setSelectedRockPieceId(null);
  };

  const activePieceShape: RockPieceShape = selectedPiece?.shape ?? rockPieceShape;
  const activePieceType = selectedPiece?.rockTypeId ?? rockType;
  const activePieceRadius = selectedPiece?.radius ?? rockPieceRadius;
  const activePieceHeight = selectedPiece?.height ?? rockPieceHeight;
  const activePieceRotation = selectedPiece?.rotation ?? rockPieceRotation;
  const activePieceSeed = selectedPiece?.seed ?? rockPieceSeed;

  return (
    <VStack align="stretch" spacing={3}>
      <SimpleGrid columns={3} spacing={1}>
        <Button size="xs" isActive={activeTool === 'elevationMountain'} onClick={() => setActiveTool('elevationMountain')}>
          Raise
        </Button>
        <Button size="xs" isActive={activeTool === 'elevationFlatten'} onClick={() => setActiveTool('elevationFlatten')}>
          Flatten
        </Button>
        <Button size="xs" isActive={activeTool === 'elevationSetLevel'} onClick={() => setActiveTool('elevationSetLevel')}>
          Set
        </Button>
        <Button size="xs" isActive={activeTool === 'elevationSmooth'} onClick={() => setActiveTool('elevationSmooth')}>
          Smooth
        </Button>
        <Button
          size="xs"
          isActive={activeTool === 'elevationVegetation'}
          colorScheme={activeTool === 'elevationVegetation' ? 'green' : undefined}
          onClick={() => setActiveTool('elevationVegetation')}
        >
          Veg
        </Button>
        <Button
          size="xs"
          isActive={activeTool === 'elevationPiece'}
          colorScheme={activeTool === 'elevationPiece' ? 'teal' : undefined}
          onClick={() => setActiveTool('elevationPiece')}
        >
          Piece
        </Button>
      </SimpleGrid>

      {activeTool === 'elevationPiece' ? (
        <VStack align="stretch" spacing={3}>
          {selectedPiece && (
            <HStack justify="space-between" bg="whiteAlpha.100" px={2} py={1.5} rounded="md">
              <Text fontSize="10px" fontWeight="bold" color="teal.300" textTransform="uppercase">
                Selected piece
              </Text>
              <HStack spacing={1}>
                <Button size="xs" variant="ghost" onClick={() => setSelectedRockPieceId(null)}>
                  Done
                </Button>
                <IconButton
                  aria-label="Delete rock piece"
                  icon={<DeleteIcon />}
                  size="xs"
                  variant="ghost"
                  colorScheme="red"
                  onClick={deleteSelectedPiece}
                />
              </HStack>
            </HStack>
          )}

          <Box>
            <Text fontSize="10px" color="gray.400" mb={1} textTransform="uppercase" fontWeight="bold">
              Shape
            </Text>
            <ButtonGroup size="xs" isAttached w="full">
              {(['stack', 'spire', 'boulder'] as const).map((shape) => (
                <Button
                  key={shape}
                  flex={1}
                  isActive={activePieceShape === shape}
                  textTransform="capitalize"
                  onClick={() => {
                    if (selectedPiece) {
                      updateSelectedPiece({ shape });
                    } else {
                      setRockPieceShape(shape);
                      setRockPieceRadius(ROCK_PIECE_DEFAULTS[shape].radius);
                      setRockPieceHeight(ROCK_PIECE_DEFAULTS[shape].height);
                    }
                  }}
                >
                  {shape}
                </Button>
              ))}
            </ButtonGroup>
          </Box>

          {rockTypes && rockTypes.length > 0 && (
            <RockTypeSwatches
              types={rockTypes}
              selected={activePieceType}
              onPick={(id) => {
                if (selectedPiece) updateSelectedPiece({ rockTypeId: id });
                else setRockType(id);
              }}
            />
          )}

          <BrushSlider
            label="Radius"
            value={activePieceRadius}
            min={0.3}
            max={6}
            step={0.05}
            display={`${activePieceRadius.toFixed(2)} t`}
            onChange={(value) => {
              if (selectedPiece) updateSelectedPiece({ radius: value });
              else setRockPieceRadius(value);
            }}
          />
          <BrushSlider
            label="Height"
            value={activePieceHeight}
            min={0.5}
            max={12}
            step={0.1}
            display={`${activePieceHeight.toFixed(1)} t`}
            onChange={(value) => {
              if (selectedPiece) updateSelectedPiece({ height: value });
              else setRockPieceHeight(value);
            }}
          />
          <BrushSlider
            label="Rotation"
            value={Math.round((activePieceRotation * 180) / Math.PI)}
            min={0}
            max={360}
            step={5}
            display={`${Math.round((activePieceRotation * 180) / Math.PI)}°`}
            onChange={(deg) => {
              const rad = (deg * Math.PI) / 180;
              if (selectedPiece) updateSelectedPiece({ rotation: rad });
              else setRockPieceRotation(rad);
            }}
          />

          <HStack justify="space-between">
            <Text fontSize="10px" color="gray.400" textTransform="uppercase" fontWeight="bold">
              Seed
            </Text>
            <HStack spacing={1}>
              <Input
                size="xs"
                w="72px"
                bg="gray.800"
                type="number"
                value={activePieceSeed}
                onChange={(e) => {
                  const seed = Math.max(0, Math.floor(Number(e.target.value) || 0));
                  if (selectedPiece) updateSelectedPiece({ seed });
                  else setRockPieceSeed(seed);
                }}
              />
              <Button
                size="xs"
                onClick={() => {
                  const seed = Math.floor(Math.random() * 10000);
                  if (selectedPiece) updateSelectedPiece({ seed });
                  else setRockPieceSeed(seed);
                }}
              >
                Roll
              </Button>
            </HStack>
          </HStack>

          <Text fontSize="10px" color="gray.500" fontStyle="italic">
            {selectedPiece
              ? 'Drag to move · Right-click deletes · Click empty area when done.'
              : 'Click ocean or land to place · Click an existing piece to edit · Right-click deletes.'}
          </Text>
          {pieces.length > 0 && (
            <Text fontSize="10px" color="gray.400">
              {pieces.length} {pieces.length === 1 ? 'piece' : 'pieces'} on map
            </Text>
          )}
        </VStack>
      ) : (
        <>
      {(activeTool === 'elevationMountain' || activeTool === 'elevationSetLevel') && rockTypes && rockTypes.length > 0 && (
        <RockTypeSwatches types={rockTypes} selected={rockType} onPick={setRockType} />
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
      {activeTool !== 'elevationVegetation' && (
        <BrushSlider
          label="Strength"
          value={strength}
          min={0.05}
          max={1}
          step={0.05}
          display={`${Math.round(strength * 100)}%`}
          onChange={setStrength}
        />
      )}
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
        {activeTool === 'elevationVegetation'
          ? 'Left paints the chosen kind · Right clears · Natural brings back the rock’s own plants · [ ] resizes brush.'
          : 'Left raises · Right lowers · Alt+click picks type · [ ] resizes brush.'}
      </Text>
      {activeTool === 'elevationVegetation' && (
        <ButtonGroup size="xs" isAttached variant="outline">
          {([[2, 'Lush', 'green.400'], [1, 'Natural', 'gray.500'], [0, 'Bare', 'red.400']] as const).map(([value, label, color]) => (
            <Button key={value} isActive={vegetation === value} onClick={() => setVegetation(value)}
              leftIcon={<Circle size="8px" bg={color} />}>
              {label}
            </Button>
          ))}
        </ButtonGroup>
      )}
        </>
      )}
    </VStack>
  );
};

/** The first tile of a ground's art, at its own pixels. */
const GroundSwatch: React.FC<{ tiles: string }> = ({ tiles }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let current = true;
    void fileSystem.loadAsset(tiles).then(createImageBitmap).then((art) => {
      if (current) canvas.current?.getContext('2d')?.drawImage(art, 0, 0);
      art.close();
    }, (error: unknown) => console.error(`Cannot show the ground art '${tiles}':`, error));
    return () => {
      current = false;
    };
  }, [tiles]);
  return <canvas ref={canvas} width={16} height={16} style={{ flexShrink: 0, borderRadius: 2, imageRendering: 'pixelated' }} />;
};

const GroundControls: React.FC = () => {
  const palette = useTerrainStore((state) => state.palette);
  const materials = useMemo(() => paintableGround(palette), [palette]);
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
          {materials.map(({ id, ids, name, tiles }) => {
            const active = ids.includes(selectedTerrainId ?? '');
            return (
              <HStack
                key={id}
                px={2}
                py={1.5}
                rounded="md"
                cursor="pointer"
                spacing={2}
                bg={active ? 'whiteAlpha.200' : 'gray.800'}
                border="1px solid"
                borderColor={active ? 'teal.400' : 'editorShellBorder'}
                _hover={{ bg: active ? 'whiteAlpha.200' : 'whiteAlpha.100' }}
                onClick={() => setSelectedTerrain(id)}
              >
                <GroundSwatch tiles={tiles} />
                <Text fontSize="xs" noOfLines={1}>
                  {name}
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
          <Text fontSize="10px" color="gray.500" fontStyle="italic">
            Freshwater refills come from the selected water profile.
          </Text>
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
  const mapSize = useEditorStore(({ currentMap: map }) => map && `${map.width}×${map.height}`);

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
            {mapSize && (
              <Text fontSize="10px" color="gray.600" pt={2} fontFamily="mono">
                {mapSize} tiles · outdoor format
              </Text>
            )}
          </VStack>
        );
    }
  };

  return (
    <Flex
      direction="column"
      w="264px"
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
          py={1}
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
          py={1}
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

      <Box flex={1} minH={0} overflowY="auto" p={hasSelection && rightTab === 'tool' ? 0 : 2}>
        {rightTab === 'outliner' ? <OutdoorOutliner /> : renderToolContent()}
      </Box>
    </Flex>
  );
};
