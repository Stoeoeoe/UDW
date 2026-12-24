import React, { useState } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Flex,
  HStack,
  Icon,
  Input,
  SimpleGrid,
  Slider,
  SliderFilledTrack,
  SliderThumb,
  SliderTrack,
  Text,
  VStack,
} from '@chakra-ui/react';
import { FiUser, FiMapPin, FiZap, FiLink } from 'react-icons/fi';
import { useEditorStore } from '../../../../store/useEditorStore';
import { placementRefusal } from '../../../../lib/buildings/mapPlacement';
import { ResourceThumbnail } from '../../../thumbnails/ResourceThumbnail';
import { activateOutdoorPlaceTab, type OutdoorPlaceTab } from './outdoorModes';

const TABS: Array<{ id: OutdoorPlaceTab; label: string }> = [
  { id: 'buildings', label: 'Buildings' },
  { id: 'objects', label: 'Scenery' },
  { id: 'entities', label: 'Entities' },
  { id: 'stamps', label: 'Stamps' },
  { id: 'markers', label: 'Markers' },
];

export const OutdoorPlaceCatalog: React.FC = () => {
  const tab = useEditorStore((state) => state.outdoorPlaceTab);
  const activeTool = useEditorStore((state) => state.activeTool);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const currentMap = useEditorStore((state) => state.currentMap);
  const maps = useEditorStore((state) => state.maps);
  const buildings = useEditorStore((state) => state.buildings);
  const paletteBuildingId = useEditorStore((state) => state.paletteBuildingId);
  const setPaletteBuilding = useEditorStore((state) => state.setPaletteBuilding);
  const objects = useEditorStore((state) => state.objects);
  const selectedObjectId = useEditorStore((state) => state.selectedObjectId);
  const setSelectedObject = useEditorStore((state) => state.setSelectedObject);
  const entityTypes = useEditorStore((state) => state.entityTypes);
  const selectedEntityTypeId = useEditorStore((state) => state.selectedEntityTypeId);
  const setSelectedEntityType = useEditorStore((state) => state.setSelectedEntityType);
  const tilesets = useEditorStore((state) => state.tilesets);
  const activeTilesetId = useEditorStore((state) => state.activeTilesetId);
  const setActiveTileset = useEditorStore((state) => state.setActiveTileset);
  const scatterEnabled = useEditorStore((state) => state.outdoorScatterEnabled);
  const setScatterEnabled = useEditorStore((state) => state.setOutdoorScatterEnabled);
  const scatterRadius = useEditorStore((state) => state.outdoorScatterRadius);
  const setScatterRadius = useEditorStore((state) => state.setOutdoorScatterRadius);
  const scatterSpacing = useEditorStore((state) => state.outdoorScatterSpacing);
  const setScatterSpacing = useEditorStore((state) => state.setOutdoorScatterSpacing);
  const scatterCount = useEditorStore((state) => state.outdoorScatterCount);
  const setScatterCount = useEditorStore((state) => state.setOutdoorScatterCount);
  const scatterSkipRock = useEditorStore((state) => state.outdoorScatterSkipRock);
  const setScatterSkipRock = useEditorStore((state) => state.setOutdoorScatterSkipRock);
  const scatterSkipWater = useEditorStore((state) => state.outdoorScatterSkipWater);
  const setScatterSkipWater = useEditorStore((state) => state.setOutdoorScatterSkipWater);
  const entitySnapMode = useEditorStore((state) => state.entitySnapMode);
  const setEntitySnapMode = useEditorStore((state) => state.setEntitySnapMode);
  const [query, setQuery] = useState('');

  const match = (label: string) => label.toLowerCase().includes(query.trim().toLowerCase());
  const chosenBuilding = buildings.find((entry) => entry.id === paletteBuildingId);
  const refusal = chosenBuilding && currentMap ? placementRefusal(maps, currentMap, chosenBuilding) : null;

  return (
    <VStack align="stretch" spacing={3}>
      <ButtonGroup size="xs" isAttached variant="outline" w="full" flexWrap="wrap">
        {TABS.map((entry) => (
          <Button
            key={entry.id}
            flex={1}
            px={1}
            fontSize="10px"
            bg={tab === entry.id ? 'teal.600' : 'transparent'}
            color={tab === entry.id ? 'white' : 'gray.400'}
            borderColor="editorShellBorder"
            _hover={{ bg: tab === entry.id ? 'teal.500' : 'whiteAlpha.100' }}
            onClick={() => activateOutdoorPlaceTab(entry.id)}
          >
            {entry.label}
          </Button>
        ))}
      </ButtonGroup>

      {tab !== 'markers' && (
        <Input
          size="xs"
          bg="gray.800"
          placeholder={`Search ${tab}…`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}

      {tab === 'buildings' && (
        <VStack align="stretch" spacing={2}>
          {refusal && (
            <Text fontSize="xs" color="red.300">
              {refusal}
            </Text>
          )}
          <SimpleGrid columns={2} spacing={2}>
            {buildings
              .filter((entry) => match(`${entry.name} ${entry.id}`))
              .map((building) => {
                const active = building.id === paletteBuildingId && activeTool === 'buildingPlace';
                return (
                  <Button
                    key={building.id}
                    variant="ghost"
                    h="auto"
                    py={2}
                    flexDirection="column"
                    gap={1}
                    border="1px solid"
                    borderColor={active ? 'teal.400' : 'editorShellBorder'}
                    bg={active ? 'whiteAlpha.200' : 'gray.800'}
                    onClick={() => {
                      setPaletteBuilding(building.id);
                      setActiveTool('buildingPlace');
                    }}
                  >
                    <ResourceThumbnail type="building" id={building.id} size={96} />
                    <Text fontSize="10px" noOfLines={1}>
                      {building.name}
                    </Text>
                  </Button>
                );
              })}
          </SimpleGrid>
        </VStack>
      )}

      {tab === 'objects' && (
        <VStack align="stretch" spacing={2}>
          <ButtonGroup size="xs" isAttached w="full">
            <Button
              flex={1}
              isActive={activeTool === 'objectPlace' && !scatterEnabled}
              onClick={() => {
                setScatterEnabled(false);
                setActiveTool('objectPlace');
              }}
            >
              Single
            </Button>
            <Button
              flex={1}
              isActive={activeTool === 'objectPlace' && scatterEnabled}
              colorScheme={scatterEnabled ? 'teal' : undefined}
              onClick={() => {
                setScatterEnabled(true);
                setActiveTool('objectPlace');
              }}
            >
              Scatter
            </Button>
            <Button flex={1} isActive={activeTool === 'objectSelect'} onClick={() => setActiveTool('objectSelect')}>
              Move
            </Button>
            <Button flex={1} isActive={activeTool === 'objectDelete'} onClick={() => setActiveTool('objectDelete')}>
              Delete
            </Button>
          </ButtonGroup>

          <HStack justify="space-between" fontSize="10px" color="gray.400">
            <Text textTransform="uppercase" fontWeight="bold">
              Placement
            </Text>
            <ButtonGroup size="xs" isAttached variant="outline">
              <Button
                px={2}
                fontSize="10px"
                bg={entitySnapMode === 'pixel' ? 'teal.600' : 'transparent'}
                color={entitySnapMode === 'pixel' ? 'white' : 'gray.400'}
                borderColor="editorShellBorder"
                onClick={() => setEntitySnapMode('pixel')}
              >
                Free
              </Button>
              <Button
                px={2}
                fontSize="10px"
                bg={entitySnapMode === 'grid' ? 'teal.600' : 'transparent'}
                color={entitySnapMode === 'grid' ? 'white' : 'gray.400'}
                borderColor="editorShellBorder"
                onClick={() => setEntitySnapMode('grid')}
              >
                Grid
              </Button>
            </ButtonGroup>
          </HStack>

          {scatterEnabled && activeTool === 'objectPlace' && (
            <VStack align="stretch" spacing={2} p={2} rounded="md" bg="gray.800" border="1px solid" borderColor="editorShellBorder">
              <Box>
                <HStack justify="space-between" mb={0.5}>
                  <Text fontSize="10px" color="gray.400" textTransform="uppercase" fontWeight="bold">
                    Radius
                  </Text>
                  <Text fontSize="xs" fontFamily="mono">
                    {scatterRadius.toFixed(1)} t
                  </Text>
                </HStack>
                <Slider min={0.5} max={12} step={0.5} value={scatterRadius} onChange={setScatterRadius} aria-label="Scatter radius">
                  <SliderTrack bg="gray.600"><SliderFilledTrack bg="teal.400" /></SliderTrack>
                  <SliderThumb boxSize={3} />
                </Slider>
              </Box>
              <Box>
                <HStack justify="space-between" mb={0.5}>
                  <Text fontSize="10px" color="gray.400" textTransform="uppercase" fontWeight="bold">
                    Min spacing
                  </Text>
                  <Text fontSize="xs" fontFamily="mono">
                    {scatterSpacing.toFixed(1)} t
                  </Text>
                </HStack>
                <Slider min={0.5} max={8} step={0.25} value={scatterSpacing} onChange={setScatterSpacing} aria-label="Scatter min spacing">
                  <SliderTrack bg="gray.600"><SliderFilledTrack bg="teal.400" /></SliderTrack>
                  <SliderThumb boxSize={3} />
                </Slider>
              </Box>
              <Box>
                <HStack justify="space-between" mb={0.5}>
                  <Text fontSize="10px" color="gray.400" textTransform="uppercase" fontWeight="bold">
                    Per click
                  </Text>
                  <Text fontSize="xs" fontFamily="mono">
                    {scatterCount}
                  </Text>
                </HStack>
                <Slider min={1} max={20} step={1} value={scatterCount} onChange={setScatterCount} aria-label="Scatter count">
                  <SliderTrack bg="gray.600"><SliderFilledTrack bg="teal.400" /></SliderTrack>
                  <SliderThumb boxSize={3} />
                </Slider>
              </Box>
              <HStack spacing={3}>
                <Checkbox size="sm" isChecked={scatterSkipRock} onChange={(e) => setScatterSkipRock(e.target.checked)}>
                  Skip rock
                </Checkbox>
                <Checkbox size="sm" isChecked={scatterSkipWater} onChange={(e) => setScatterSkipWater(e.target.checked)}>
                  Skip water
                </Checkbox>
              </HStack>
            </VStack>
          )}

          <SimpleGrid columns={2} spacing={2}>
            {objects
              .filter((entry) => match(`${entry.name} ${entry.id}`))
              .map((obj) => {
                const active = obj.id === selectedObjectId;
                return (
                  <Button
                    key={obj.id}
                    variant="ghost"
                    h="auto"
                    py={2}
                    flexDirection="column"
                    gap={1}
                    border="1px solid"
                    borderColor={active ? 'teal.400' : 'editorShellBorder'}
                    bg={active ? 'whiteAlpha.200' : 'gray.800'}
                    onClick={() => {
                      setSelectedObject(obj.id);
                      setActiveTool('objectPlace');
                    }}
                  >
                    <ResourceThumbnail type="object" id={obj.id} size={72} />
                    <Text fontSize="10px" noOfLines={1}>
                      {obj.name}
                    </Text>
                  </Button>
                );
              })}
          </SimpleGrid>
        </VStack>
      )}

      {tab === 'entities' && (
        <VStack align="stretch" spacing={2}>
          <ButtonGroup size="xs" isAttached w="full">
            <Button flex={1} isActive={activeTool === 'entityPlace'} onClick={() => setActiveTool('entityPlace')}>
              Place
            </Button>
            <Button flex={1} isActive={activeTool === 'entitySelect'} onClick={() => setActiveTool('entitySelect')}>
              Move
            </Button>
            <Button flex={1} isActive={activeTool === 'entityDelete'} onClick={() => setActiveTool('entityDelete')}>
              Delete
            </Button>
          </ButtonGroup>
          <HStack justify="space-between" fontSize="10px" color="gray.400">
            <Text textTransform="uppercase" fontWeight="bold">
              Placement
            </Text>
            <ButtonGroup size="xs" isAttached variant="outline">
              <Button
                px={2}
                fontSize="10px"
                bg={entitySnapMode === 'pixel' ? 'teal.600' : 'transparent'}
                color={entitySnapMode === 'pixel' ? 'white' : 'gray.400'}
                borderColor="editorShellBorder"
                onClick={() => setEntitySnapMode('pixel')}
              >
                Free
              </Button>
              <Button
                px={2}
                fontSize="10px"
                bg={entitySnapMode === 'grid' ? 'teal.600' : 'transparent'}
                color={entitySnapMode === 'grid' ? 'white' : 'gray.400'}
                borderColor="editorShellBorder"
                onClick={() => setEntitySnapMode('grid')}
              >
                Grid
              </Button>
            </ButtonGroup>
          </HStack>
          <SimpleGrid columns={2} spacing={2}>
            {entityTypes
              .filter((entry) => match(`${entry.displayName} ${entry.id}`))
              .map((entity) => {
                const active = entity.id === selectedEntityTypeId;
                return (
                  <Button
                    key={entity.id}
                    variant="ghost"
                    h="auto"
                    py={2}
                    flexDirection="column"
                    gap={1}
                    border="1px solid"
                    borderColor={active ? 'teal.400' : 'editorShellBorder'}
                    bg={active ? 'whiteAlpha.200' : 'gray.800'}
                    onClick={() => {
                      setSelectedEntityType(entity.id);
                      setActiveTool('entityPlace');
                    }}
                  >
                    <Icon as={FiUser} boxSize={4} />
                    <Text fontSize="10px" noOfLines={1}>
                      {entity.displayName}
                    </Text>
                  </Button>
                );
              })}
          </SimpleGrid>
        </VStack>
      )}

      {tab === 'stamps' && (
        <VStack align="stretch" spacing={2}>
          <ButtonGroup size="xs" isAttached w="full">
            <Button flex={1} isActive={activeTool === 'stampPlace'} onClick={() => setActiveTool('stampPlace')}>
              Place
            </Button>
            <Button flex={1} isActive={activeTool === 'stampSelect'} onClick={() => setActiveTool('stampSelect')}>
              Select
            </Button>
          </ButtonGroup>
          {[...tilesets.values()]
            .filter((entry) => !entry.baseTilesetId && match(`${entry.name} ${entry.id}`))
            .map((ts) => (
              <Flex
                key={ts.id}
                px={2}
                py={1.5}
                rounded="md"
                cursor="pointer"
                align="center"
                justify="space-between"
                bg={ts.id === activeTilesetId ? 'whiteAlpha.200' : 'gray.800'}
                border="1px solid"
                borderColor={ts.id === activeTilesetId ? 'teal.400' : 'editorShellBorder'}
                onClick={() => {
                  setActiveTileset(ts.id);
                  setActiveTool('stampPlace');
                }}
              >
                <Text fontSize="xs" noOfLines={1}>
                  {ts.name}
                </Text>
                <Text fontSize="10px" color="gray.500">
                  {ts.tileCount}
                </Text>
              </Flex>
            ))}
          <Text fontSize="10px" color="gray.500" fontStyle="italic">
            Select a tileset above, then click the map to place a stamp.
          </Text>
        </VStack>
      )}

      {tab === 'markers' && (
        <VStack align="stretch" spacing={2}>
          <Button
            size="sm"
            justifyContent="flex-start"
            leftIcon={<FiMapPin />}
            variant={activeTool === 'anchorPlace' ? 'solid' : 'outline'}
            colorScheme={activeTool === 'anchorPlace' ? 'teal' : 'gray'}
            onClick={() => setActiveTool('anchorPlace')}
          >
            Place Anchor
          </Button>
          <Button
            size="sm"
            justifyContent="flex-start"
            leftIcon={<FiZap />}
            variant={activeTool === 'triggerPlace' ? 'solid' : 'outline'}
            colorScheme={activeTool === 'triggerPlace' ? 'teal' : 'gray'}
            onClick={() => setActiveTool('triggerPlace')}
          >
            Draw Trigger Zone
          </Button>
          <Button
            size="sm"
            justifyContent="flex-start"
            leftIcon={<FiLink />}
            variant={activeTool === 'linkPlace' ? 'solid' : 'outline'}
            colorScheme={activeTool === 'linkPlace' ? 'teal' : 'gray'}
            onClick={() => setActiveTool('linkPlace')}
          >
            Link Trigger to Map
          </Button>
          <Box pt={2}>
            <Text fontSize="10px" color="gray.500" fontStyle="italic">
              Click any placed marker in Select mode to edit its ID, cutscene, or destination link.
            </Text>
          </Box>
        </VStack>
      )}
    </VStack>
  );
};
