import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import { projectGameLight } from '../../../lib/gameLight';
import { CELLS_PER_TILE } from '../../../lib/groundWeights';
import { createElevationLayer, createFlatRelief } from '../../../lib/mapElevation';
import { buildRockGeometry } from '../../../lib/rockArt';
import { rockSurface } from '../../../lib/rockSurfaces';
import { checkRockType } from '../../../lib/rockTypes';
import { useEditorStore } from '../../../store/useEditorStore';
import { useTerrainStore } from '../../../store/useTerrainStore';
import type { Map as GameMap } from '../../../types/schema';
import { bakeRock } from '../map/bakeRock';

/** How long the preview waits after an edit before baking again, in milliseconds. */
const BAKE_DELAY = 250;
/** Screen pixels per bake pixel. */
const SCALE = 3;
const WIDTH = 12;
const HEIGHT = 9;

/**
 * A sample of the rock type on flat ground, baked as the game view bakes a map's rock and lit with the project's
 * game light: a cliff five levels high with a broad top, and a lower shelf beside it, so faces, layers, rims and the
 * outline all show.
 */
function sampleMap(typeId: string): GameMap {
  const cellsWide = WIDTH * CELLS_PER_TILE;
  const cellsHigh = HEIGHT * CELLS_PER_TILE;
  const rockHeights = new Array<number>(cellsWide * cellsHigh).fill(0);
  // Each mass: its centre and radii in tiles from the south-west, and its height in texels.
  const masses = [{ x: 5.5, y: 5, rx: 3.5, ry: 2.4, height: 80 }, { x: 9, y: 3.2, rx: 1.8, ry: 1.4, height: 40 }];
  for (let cy = 0; cy < cellsHigh; cy++)
    for (let cx = 0; cx < cellsWide; cx++) {
      const [x, y] = [(cx + 0.5) / CELLS_PER_TILE, HEIGHT - (cy + 0.5) / CELLS_PER_TILE];
      for (const mass of masses) {
        const distance = Math.hypot((x - mass.x) / mass.rx, (y - mass.y) / mass.ry);
        const height = distance < 1 ? mass.height : distance < 1.3 ? mass.height * (1.3 - distance) / 0.3 : 0;
        rockHeights[cy * cellsWide + cx] = Math.max(rockHeights[cy * cellsWide + cx], Math.round(height));
      }
    }
  return {
    id: 'preview:rock-type', name: 'Rock type preview', version: 1, width: WIDTH, height: HEIGHT, baseTilesetId: '',
    tilesetRefs: [], layers: [createElevationLayer([])], entities: [],
    relief: { ...createFlatRelief(WIDTH, HEIGHT), rockHeights, rockTypes: rockHeights.map((height) => (height ? typeId : '')) },
  };
}

export function RockTypePreview({ typeId }: { typeId: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  const map = useMemo(() => sampleMap(typeId), [typeId]);
  const type = useTerrainStore((state) => state.palette?.rockTypes?.find((entry) => entry.id === typeId));
  const project = useEditorStore((state) => state.project);
  const light = useMemo(() => projectGameLight(project), [project]);

  useEffect(() => {
    if (!type) return;
    try {
      checkRockType(type, type.id);
    } catch {
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      const rock = rockSurface(map)!;
      const geometry = buildRockGeometry(rock);
      bakeRock(geometry, rock, light, null).then((baked) => {
        if (current && canvas.current) {
          const { data, width, height } = baked.texture.image as { data: Uint8ClampedArray; width: number; height: number };
          canvas.current.width = width;
          canvas.current.height = height;
          canvas.current.style.width = `${width * SCALE}px`;
          canvas.current.style.height = `${height * SCALE}px`;
          canvas.current.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
          setError('');
        }
        baked.geometry.dispose();
        baked.texture.dispose();
      }, (reason: unknown) => current && setError(String(reason))).finally(() => geometry.dispose());
    }, BAKE_DELAY);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [type, map, light]);

  return (
    <Box>
      <Box display="inline-block" p={3} bg="editorCanvasBg" borderWidth="1px" borderColor="editorShellBorder">
        <canvas ref={canvas} aria-label="Rock type preview" style={{ imageRendering: 'pixelated', display: 'block' }} />
      </Box>
      {error && <Text fontSize="xs" role="alert">{error}</Text>}
    </Box>
  );
}
