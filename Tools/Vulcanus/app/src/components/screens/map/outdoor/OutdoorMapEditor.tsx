import React from 'react';
import { Box, Button, ButtonGroup, Flex, HStack, Select, Text, Tooltip } from '@chakra-ui/react';
import { FiMaximize2, FiMinimize2, FiEye } from 'react-icons/fi';
import { FaMountain } from 'react-icons/fa';
import { useEditorStore } from '../../../../store/useEditorStore';
import { SEASONS, SEASON_NAMES, type Season } from '../../../../lib/seasons';
import { MapViewportPixi } from '../MapViewportPixi';
import { OutdoorModeRail } from './OutdoorModeRail';
import { OutdoorRightPanel } from './OutdoorRightPanel';

/**
 * Terrain-first shell for outdoor maps ("Landscape Workshop"):
 * compact context header, left mode rail, locked-height full-bleed viewport,
 * single contextual right rail (Tool / Outliner), and live status footer.
 */
export const OutdoorMapEditor: React.FC = () => {
  const currentMap = useEditorStore((state) => state.currentMap)!;
  const showGameView = useEditorStore((state) => state.showGameView);
  const setShowGameView = useEditorStore((state) => state.setShowGameView);
  const xRay = useEditorStore((state) => state.outdoorXRay);
  const setXRay = useEditorStore((state) => state.setOutdoorXRay);
  const contours = useEditorStore((state) => state.outdoorContours);
  const setContours = useEditorStore((state) => state.setOutdoorContours);
  const walkability = useEditorStore((state) => state.outdoorWalkability);
  const setWalkability = useEditorStore((state) => state.setOutdoorWalkability);
  const mapFullscreen = useEditorStore((state) => state.mapFullscreen);
  const setMapFullscreen = useEditorStore((state) => state.setMapFullscreen);
  const previewSeason = useEditorStore((state) => state.previewSeason);
  const setPreviewSeason = useEditorStore((state) => state.setPreviewSeason);
  const activeVariationId = useEditorStore((state) => state.activeVariationId);
  const setActiveVariation = useEditorStore((state) => state.setActiveVariation);
  const readout = useEditorStore((state) => state.outdoorStatusReadout);
  const zoom = useEditorStore((state) => state.outdoorGameZoom);
  const mode = useEditorStore((state) => state.outdoorMode);

  const variations = currentMap.variations ?? [];

  return (
    <Flex direction="column" h="full" w="full" overflow="hidden" bg="editorAppBg">
      {/* Compact outdoor context bar */}
      <Flex
        px={3}
        py={1.5}
        gap={3}
        align="center"
        bg="editorPanelBg"
        borderBottom="1px"
        borderColor="editorShellBorder"
        flexShrink={0}
      >
        <Text fontSize="xs" fontWeight="bold" color="gray.100" noOfLines={1}>
          {currentMap.name}
        </Text>
        <Text fontSize="10px" color="gray.500" fontFamily="mono">
          Outdoor · {currentMap.width}×{currentMap.height}
        </Text>

        <Select
          aria-label="Season preview"
          size="xs"
          w="120px"
          bg="gray.800"
          borderColor="editorShellBorder"
          value={previewSeason ?? ''}
          onChange={(event) => setPreviewSeason((event.target.value as Season) || null)}
        >
          <option value="">No season</option>
          {SEASONS.map((season) => (
            <option key={season} value={season}>
              {SEASON_NAMES[season]}
            </option>
          ))}
        </Select>

        {variations.length > 0 && (
          <Select
            aria-label="Map variation"
            size="xs"
            w="130px"
            bg="gray.800"
            borderColor="editorShellBorder"
            value={activeVariationId ?? ''}
            onChange={(event) => setActiveVariation(event.target.value || null)}
          >
            <option value="">Base Map</option>
            {variations.map((variation) => (
              <option key={variation.id} value={variation.id}>
                {variation.displayName}
              </option>
            ))}
          </Select>
        )}

        <Box flex={1} />

        <HStack spacing={2}>
          <ButtonGroup size="xs" isAttached variant="outline">
            <Button
              leftIcon={<FaMountain />}
              bg={showGameView ? 'teal.600' : 'transparent'}
              color={showGameView ? 'white' : 'gray.400'}
              borderColor="editorShellBorder"
              onClick={() => setShowGameView(true)}
            >
              Game Cam
            </Button>
            <Button
              bg={!showGameView ? 'teal.600' : 'transparent'}
              color={!showGameView ? 'white' : 'gray.400'}
              borderColor="editorShellBorder"
              onClick={() => setShowGameView(false)}
            >
              Top-Down
            </Button>
          </ButtonGroup>

          <Tooltip label="Make rock and buildings translucent to inspect ground behind them" fontSize="xs">
            <Button
              size="xs"
              leftIcon={<FiEye />}
              variant={xRay ? 'solid' : 'outline'}
              colorScheme={xRay ? 'teal' : 'gray'}
              onClick={() => setXRay(!xRay)}
              aria-label="Toggle X-Ray view"
            >
              X-Ray
            </Button>
          </Tooltip>

          <Tooltip label="Show 1-level terrace contour lines" fontSize="xs">
            <Button
              size="xs"
              variant={contours ? 'solid' : 'outline'}
              colorScheme={contours ? 'yellow' : 'gray'}
              onClick={() => setContours(!contours)}
              aria-label="Toggle contour lines"
            >
              Contours
            </Button>
          </Tooltip>

          <Tooltip label="Show walkable ground (green), ramps/ladders (amber), and blocked rock/water/sea/buildings (red)" fontSize="xs">
            <Button
              size="xs"
              variant={walkability ? 'solid' : 'outline'}
              colorScheme={walkability ? 'green' : 'gray'}
              onClick={() => setWalkability(!walkability)}
              aria-label="Toggle walkability overlay"
            >
              Walkable
            </Button>
          </Tooltip>

          <Tooltip label={mapFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen (Ctrl+Shift+F)'} fontSize="xs">
            <Button
              size="xs"
              variant="outline"
              onClick={() => setMapFullscreen(!mapFullscreen)}
              aria-label={mapFullscreen ? 'Exit fullscreen map' : 'Fullscreen map'}
            >
              {mapFullscreen ? <FiMinimize2 /> : <FiMaximize2 />}
            </Button>
          </Tooltip>
        </HStack>
      </Flex>

      {/* Locked-height workspace — no jumping bottom drawer */}
      <Flex flex={1} minH={0} overflow="hidden">
        {!mapFullscreen && <OutdoorModeRail />}
        <Box flex={1} minW={0} position="relative" overflow="hidden">
          <MapViewportPixi />
        </Box>
        {!mapFullscreen && <OutdoorRightPanel />}
      </Flex>

      {/* Live outdoor status bar */}
      <Flex
        px={3}
        py={1}
        bg="editorChromeBg"
        borderTop="1px"
        borderColor="editorShellBorder"
        fontSize="10px"
        fontFamily="mono"
        color="gray.400"
        align="center"
        justify="space-between"
        flexShrink={0}
      >
        <Text noOfLines={1}>
          {readout || `Mode: ${mode} · Alt+click picks · [ ] brush size · Space+drag pans · F fits`}
        </Text>
        <Text color="gray.500" flexShrink={0} ml={3}>
          {showGameView ? `${zoom}%` : 'Top-Down'}
        </Text>
      </Flex>
    </Flex>
  );
};
