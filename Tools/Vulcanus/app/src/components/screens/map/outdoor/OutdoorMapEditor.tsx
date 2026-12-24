import React, { useEffect } from 'react';
import { Box, Button, Flex, HStack, Select, Text, Tooltip } from '@chakra-ui/react';
import { useShallow } from 'zustand/react/shallow';
import { FiMaximize2, FiMinimize2, FiEye } from 'react-icons/fi';
import { useEditorStore } from '../../../../store/useEditorStore';
import { SEASONS, SEASON_NAMES, type Season } from '../../../../lib/seasons';
import { EditorHeaderActions } from '../../../common/EditorDocumentFrame';
import { MapViewportPixi } from '../MapViewportPixi';
import { activateOutdoorMode } from './outdoorModes';
import { OutdoorModeRail } from './OutdoorModeRail';
import { OutdoorRightPanel } from './OutdoorRightPanel';

const Readout: React.FC<{ mode: string }> = ({ mode }) => {
  const readout = useEditorStore((state) => state.outdoorStatusReadout);
  return <>{readout || `Mode: ${mode} · Alt+click picks · [ ] brush size · Space+drag pans · F fits`}</>;
};

/**
 * Terrain-first shell for outdoor maps ("Landscape Workshop"):
 * its view options in the document header, left mode rail, locked-height full-bleed viewport,
 * single contextual right rail (Tool / Outliner), and live status footer.
 */
export const OutdoorMapEditor: React.FC = React.memo(() => {
  // Only what the frame shows, so painting on the map does not draw it again.
  const currentMap = useEditorStore(useShallow(({ currentMap: map }) => {
    const { id, name, width, height, variations } = map!;
    return { id, name, width, height, variations };
  }));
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
  const mode = useEditorStore((state) => state.outdoorMode);

  const variations = currentMap.variations ?? [];

  // Outdoor maps always edit in the game camera view.
  useEffect(() => {
    setShowGameView(true);
    // A map opens with nothing to paint by accident.
    activateOutdoorMode('select');
  }, [currentMap.id, setShowGameView]);

  return (
    <Flex direction="column" h="full" w="full" overflow="hidden" bg="editorAppBg">
      <EditorHeaderActions>
        <Text fontSize="10px" color="gray.500" fontFamily="mono" whiteSpace="nowrap">
          Outdoor · {currentMap.width}×{currentMap.height}
        </Text>

        <Select
          aria-label="Season preview"
          size="xs"
          h={6}
          w="110px"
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
            h={6}
            w="120px"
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

        <HStack spacing={1}>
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
      </EditorHeaderActions>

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
        px={2}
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
          <Readout mode={mode} />
        </Text>
      </Flex>
    </Flex>
  );
});
