import React from 'react';
import { HStack, IconButton, Button, Box } from '@chakra-ui/react';
import { AddIcon, MinusIcon } from '@chakra-ui/icons';

interface ZoomControlsProps {
  zoomPercent: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  /** What the reset does. */
  resetLabel?: string;
}

export const ZoomControls: React.FC<ZoomControlsProps> = React.memo(({
  zoomPercent,
  onZoomIn,
  onZoomOut,
  onReset,
  resetLabel = 'Reset',
}) => {
  return (
    <HStack
      position="absolute"
      bottom="2"
      left="2"
      bg="gray.800"
      p={0.5}
      rounded="lg"
      border="1px"
      borderColor="editorBorderLight"
      spacing={0}
    >
      <IconButton
        aria-label="Zoom Out"
        icon={<MinusIcon />}
        size="xs"
        variant="ghost"
        onClick={onZoomOut}
      />
      <Button size="xs" variant="ghost" px={2} onClick={onReset} fontSize="xs" color="gray.300">
        {Math.round(zoomPercent)}%
      </Button>
      <IconButton
        aria-label="Zoom In"
        icon={<AddIcon />}
        size="xs"
        variant="ghost"
        onClick={onZoomIn}
      />
      <Box w="1px" h="4" bg="gray.700" mx={1} />
      <Button size="xs" variant="ghost" px={2} onClick={onReset}>
        {resetLabel}
      </Button>
    </HStack>
  );
});
