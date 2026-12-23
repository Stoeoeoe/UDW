import React from 'react';
import { Box, HStack, IconButton, Text, VStack } from '@chakra-ui/react';
import { BsEye, BsEyeSlash } from 'react-icons/bs';
import { useEditorStore } from '../../../../store/useEditorStore';
import { activateOutdoorMode, activateOutdoorPlaceTab, isRoadPath } from './outdoorModes';

interface OutlinerRowProps {
  label: string;
  count: number;
  visible?: boolean;
  onToggleVisibility?: () => void;
  onClick: () => void;
}

const OutlinerRow: React.FC<OutlinerRowProps> = ({ label, count, visible, onToggleVisibility, onClick }) => (
  <HStack
    px={2}
    py={2}
    rounded="md"
    cursor="pointer"
    _hover={{ bg: 'whiteAlpha.100' }}
    onClick={onClick}
    spacing={2}
  >
    <Box flex={1} minW={0}>
      <Text fontSize="xs" color={visible === false ? 'gray.500' : 'gray.100'} noOfLines={1}>
        {label}
      </Text>
    </Box>
    <Text fontSize="10px" color="gray.500" fontFamily="mono">
      {count}
    </Text>
    {onToggleVisibility && (
      <IconButton
        aria-label={`Toggle ${label} visibility`}
        icon={visible === false ? <BsEyeSlash size={12} /> : <BsEye size={12} />}
        size="xs"
        variant="ghost"
        color={visible === false ? 'gray.600' : 'teal.300'}
        onClick={(event) => {
          event.stopPropagation();
          onToggleVisibility();
        }}
      />
    )}
  </HStack>
);

export const OutdoorOutliner: React.FC = () => {
  const map = useEditorStore((state) => state.currentMap);
  const toggleLayerVisibility = useEditorStore((state) => state.toggleLayerVisibility);

  if (!map) return null;

  const findLayer = (kind: string) => map.layers.find((layer) => layer.kind === kind);
  const elevationLayer = findLayer('elevation');
  const waterLayer = findLayer('water');
  const stampLayer = findLayer('stamp');
  const buildingLayer = findLayer('building');
  const objectLayers = map.layers.filter((layer) => layer.kind === 'object');
  const entityLayers = map.layers.filter((layer) => layer.kind === 'entity');
  const navLayer = findLayer('navigation');

  const roadCount = (map.spatialPrimitives?.paths ?? []).filter(isRoadPath).length;
  const rockCells = map.relief?.rockHeights?.filter((h) => h > 0).length ?? 0;
  const waterBodies = waterLayer?.waterBodies?.length ?? 0;
  const stampCount = map.layers.filter((l) => l.kind === 'stamp').reduce((sum, l) => sum + (l.stamps?.length ?? 0), 0);
  const buildingCount = map.layers.filter((l) => l.kind === 'building').reduce((sum, l) => sum + (l.buildings?.length ?? 0), 0);
  const objectCount = objectLayers.reduce((sum, l) => sum + (l.objectInstances?.length ?? 0), 0);
  const entityCount = (map.entities?.length ?? 0) + entityLayers.reduce((sum, l) => sum + (l.entities?.length ?? 0), 0);
  const markerCount = (map.spatialPrimitives?.anchors?.length ?? 0) + (map.spatialPrimitives?.triggers?.length ?? 0);

  return (
    <VStack align="stretch" spacing={0.5}>
      <OutlinerRow
        label="Land & Terraces"
        count={map.width * map.height}
        visible={elevationLayer?.visible !== false}
        onToggleVisibility={elevationLayer ? () => toggleLayerVisibility(elevationLayer.id) : undefined}
        onClick={() => activateOutdoorMode('terrace')}
      />
      <OutlinerRow
        label="Rock & Mountains"
        count={rockCells}
        onClick={() => activateOutdoorMode('rock')}
      />
      <OutlinerRow
        label="Water Bodies"
        count={waterBodies}
        visible={waterLayer?.visible !== false}
        onToggleVisibility={waterLayer ? () => toggleLayerVisibility(waterLayer.id) : undefined}
        onClick={() => activateOutdoorMode('water')}
      />
      <OutlinerRow
        label="Roads & Trails"
        count={roadCount}
        onClick={() => activateOutdoorMode('roads')}
      />
      <OutlinerRow
        label="Ground Stamps"
        count={stampCount}
        visible={stampLayer?.visible !== false}
        onToggleVisibility={stampLayer ? () => toggleLayerVisibility(stampLayer.id) : undefined}
        onClick={() => {
          activateOutdoorMode('place');
          activateOutdoorPlaceTab('stamps');
        }}
      />
      <OutlinerRow
        label="Buildings"
        count={buildingCount}
        visible={buildingLayer?.visible !== false}
        onToggleVisibility={buildingLayer ? () => toggleLayerVisibility(buildingLayer.id) : undefined}
        onClick={() => {
          activateOutdoorMode('place');
          activateOutdoorPlaceTab('buildings');
        }}
      />
      <OutlinerRow
        label="Scenery Objects"
        count={objectCount}
        visible={objectLayers.every((l) => l.visible !== false)}
        onToggleVisibility={
          objectLayers.length > 0
            ? () => {
                for (const layer of objectLayers) toggleLayerVisibility(layer.id);
              }
            : undefined
        }
        onClick={() => {
          activateOutdoorMode('place');
          activateOutdoorPlaceTab('objects');
        }}
      />
      <OutlinerRow
        label="Entities"
        count={entityCount}
        visible={entityLayers.every((l) => l.visible !== false)}
        onToggleVisibility={
          entityLayers.length > 0
            ? () => {
                for (const layer of entityLayers) toggleLayerVisibility(layer.id);
              }
            : undefined
        }
        onClick={() => {
          activateOutdoorMode('place');
          activateOutdoorPlaceTab('entities');
        }}
      />
      <OutlinerRow
        label="Anchors & Triggers"
        count={markerCount}
        visible={navLayer?.visible !== false}
        onToggleVisibility={navLayer ? () => toggleLayerVisibility(navLayer.id) : undefined}
        onClick={() => {
          activateOutdoorMode('place');
          activateOutdoorPlaceTab('markers');
        }}
      />
      <Text fontSize="10px" color="gray.500" fontStyle="italic" px={2} pt={3}>
        Semantic world overview — no tile layers, z-orders, or add-layer modals.
      </Text>
    </VStack>
  );
};
