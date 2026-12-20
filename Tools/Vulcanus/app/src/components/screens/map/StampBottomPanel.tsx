import React from 'react';
import { Box, Button, Flex, HStack, Text } from '@chakra-ui/react';
import { useEditorStore } from '../../../store/useEditorStore';
import { TilesetPalette } from '../../tileset/TilesetPalette';

/** Tiles to place as a stamp on the selected stamp layer, and the placed stamp that is selected. */
export const StampBottomPanel: React.FC = () => {
  const currentMap = useEditorStore((state) => state.currentMap)!;
  const selectedLayerId = useEditorStore((state) => state.selectedLayerId);
  const selectedInstanceId = useEditorStore((state) => state.selectedStampInstanceId);
  const inVariation = useEditorStore((state) => !!state.activeVariationId);

  const layer = currentMap.layers.find((entry) => entry.id === selectedLayerId)!;
  const instance = layer.stamps?.find((entry) => entry.id === selectedInstanceId);

  return (
    <HStack h="full" align="stretch" spacing={0} bg="editorPanelBg">
      <Flex flex={1} minW={0} direction="column">
        <TilesetPalette enableMultiSelect={true} />
      </Flex>
      {instance && (
        <Box w="240px" flexShrink={0} p={3} borderLeftWidth="1px" borderColor="editorShellBorder">
          <Text fontSize="sm" fontWeight="semibold" noOfLines={1}>
            {instance.tilesetId}
          </Text>
          <Text fontSize="xs" color="editorMutedText" mb={2}>
            {instance.width}×{instance.height} tiles at ({instance.x}, {instance.y})
          </Text>
          <Button
            size="xs"
            variant="outline"
            colorScheme="red"
            isDisabled={inVariation || layer.locked}
            title={inVariation ? 'Stamps are placed on the base map.' : undefined}
            onClick={() => useEditorStore.getState().removeStamp(layer.id, instance.id)}
          >
            Remove from map
          </Button>
        </Box>
      )}
    </HStack>
  );
};
