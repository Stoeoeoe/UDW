import React, { useMemo } from 'react';
import {
  Box,
  Button,
  Checkbox,
  FormControl,
  HStack,
  IconButton,
  Input,
  Select,
  Slider,
  SliderFilledTrack,
  SliderThumb,
  SliderTrack,
  Text,
  VStack,
} from '@chakra-ui/react';
import { AddIcon, DeleteIcon } from '@chakra-ui/icons';
import type { Path } from '../../../../types/schema';
import { useEditorStore } from '../../../../store/useEditorStore';
import { paintableGround } from '../../../../lib/terrainPalette';
import { useTerrainStore } from '../../../../store/useTerrainStore';
import { isRoadPath, newRoadSurface, roadSurfaceId, setRoadSurfaceTags } from './outdoorModes';

export const OutdoorRoadPanel: React.FC = () => {
  const currentMap = useEditorStore((state) => state.currentMap);
  const selectedRoadId = useEditorStore((state) => state.selectedRoadId);
  const selectRoad = useEditorStore((state) => state.selectRoad);
  const addRoadPath = useEditorStore((state) => state.addRoadPath);
  const updateRoadPath = useEditorStore((state) => state.updateRoadPath);
  const removeRoadPath = useEditorStore((state) => state.removeRoadPath);
  const palette = useTerrainStore((state) => state.palette);
  const materials = useMemo(() => paintableGround(palette), [palette]);
  const materialOf = (road: Path) => materials.find(({ ids }) => ids.includes(roadSurfaceId(road)));

  const roads = (currentMap?.spatialPrimitives?.paths ?? []).filter(isRoadPath);
  const selected = roads.find((entry) => entry.id === selectedRoadId) ?? null;

  const createRoad = () => {
    addRoadPath({
      id: `road-${Date.now()}`,
      name: `Road ${roads.length + 1}`,
      points: [],
      closed: false,
      width: 1.5,
      tags: ['island-road', `surface:${newRoadSurface()}`],
    });
  };

  return (
    <VStack align="stretch" spacing={3}>
      <HStack justify="space-between">
        <Text fontSize="xs" fontWeight="bold" color="gray.300">
          Roads ({roads.length})
        </Text>
        <Button size="xs" leftIcon={<AddIcon fontSize="9px" />} onClick={createRoad}>
          New road
        </Button>
      </HStack>

      {roads.length === 0 ? (
        <Text fontSize="xs" color="gray.500" fontStyle="italic">
          Click on the map or press &ldquo;New road&rdquo; to start a spline.
        </Text>
      ) : (
        <VStack align="stretch" spacing={1} maxH="140px" overflowY="auto">
          {roads.map((road) => {
            const active = road.id === selected?.id;
            return (
              <HStack
                key={road.id}
                px={2}
                py={1.5}
                rounded="md"
                cursor="pointer"
                bg={active ? 'whiteAlpha.200' : 'transparent'}
                border="1px solid"
                borderColor={active ? 'teal.400' : 'transparent'}
                _hover={{ bg: active ? 'whiteAlpha.200' : 'whiteAlpha.100' }}
                onClick={() => selectRoad(road.id)}
              >
                <Box flex={1} minW={0}>
                  <Text fontSize="xs" color="white" noOfLines={1}>
                    {road.name || road.id}
                  </Text>
                  <Text fontSize="10px" color="gray.500">
                    {materialOf(road)?.name ?? roadSurfaceId(road)} · {road.width ?? 1}t · {road.points.length} pts
                  </Text>
                </Box>
                <IconButton
                  aria-label={`Delete ${road.name || road.id}`}
                  icon={<DeleteIcon fontSize="10px" />}
                  size="xs"
                  variant="ghost"
                  colorScheme="red"
                  onClick={(event) => {
                    event.stopPropagation();
                    removeRoadPath(road.id);
                  }}
                />
              </HStack>
            );
          })}
        </VStack>
      )}

      {selected && (
        <VStack align="stretch" spacing={3} pt={2} borderTop="1px" borderColor="editorShellBorder">
          <FormControl>
            <Text fontSize="10px" color="gray.400" mb={1} textTransform="uppercase" fontWeight="bold">
              Name
            </Text>
            <Input
              size="xs"
              bg="gray.800"
              value={selected.name}
              onChange={(event) => updateRoadPath(selected.id, { name: event.target.value })}
            />
          </FormControl>

          <FormControl>
            <Text fontSize="10px" color="gray.400" mb={1} textTransform="uppercase" fontWeight="bold">
              Surface material
            </Text>
            <Select
              size="xs"
              bg="gray.800"
              value={materialOf(selected)?.id ?? roadSurfaceId(selected)}
              onChange={(event) =>
                updateRoadPath(selected.id, {
                  tags: setRoadSurfaceTags(selected, event.target.value),
                })
              }
            >
              {materials.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </FormControl>

          <Box>
            <HStack justify="space-between" mb={1}>
              <Text fontSize="10px" color="gray.400" textTransform="uppercase" fontWeight="bold">
                Width
              </Text>
              <Text fontSize="xs" color="gray.200">
                {(selected.width ?? 1).toFixed(1)} tiles
              </Text>
            </HStack>
            <Slider
              aria-label="Road width"
              min={0.5}
              max={6}
              step={0.25}
              value={selected.width ?? 1}
              onChange={(width) => updateRoadPath(selected.id, { width })}
            >
              <SliderTrack bg="gray.600">
                <SliderFilledTrack bg="teal.400" />
              </SliderTrack>
              <SliderThumb boxSize={3.5} />
            </Slider>
          </Box>

          <VStack align="stretch" spacing={1}>
            <Checkbox
              size="sm"
              isChecked={selected.tags.includes('look:patchy')}
              onChange={(event) =>
                updateRoadPath(selected.id, {
                  tags: setRoadSurfaceTags(selected, roadSurfaceId(selected), { patchy: event.target.checked }),
                })
              }
            >
              Patchy trail
            </Checkbox>
            <Checkbox
              size="sm"
              isChecked={selected.tags.includes('fades-in')}
              onChange={(event) =>
                updateRoadPath(selected.id, {
                  tags: setRoadSurfaceTags(selected, roadSurfaceId(selected), { fadesIn: event.target.checked }),
                })
              }
            >
              Fade in at start
            </Checkbox>
            <Checkbox
              size="sm"
              isChecked={selected.tags.includes('fades-out')}
              onChange={(event) =>
                updateRoadPath(selected.id, {
                  tags: setRoadSurfaceTags(selected, roadSurfaceId(selected), { fadesOut: event.target.checked }),
                })
              }
            >
              Fade out at end
            </Checkbox>
          </VStack>

          <HStack justify="space-between">
            <Text fontSize="10px" color="gray.500">
              {selected.points.length} control point{selected.points.length === 1 ? '' : 's'}
            </Text>
            <Button
              size="xs"
              variant="outline"
              isDisabled={selected.points.length === 0}
              onClick={() => updateRoadPath(selected.id, { points: [] })}
            >
              Clear points
            </Button>
          </HStack>

          <Text fontSize="10px" color="gray.500" fontStyle="italic">
            Click ground to add a point · Drag handles to bend · Right-click a handle to remove it.
          </Text>
        </VStack>
      )}
    </VStack>
  );
};
