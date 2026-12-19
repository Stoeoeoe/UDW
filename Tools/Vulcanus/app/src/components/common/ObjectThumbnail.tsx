import React from 'react';
import { Box } from '@chakra-ui/react';
import { useEditorStore } from '../../store/useEditorStore';
import { objectSize } from '../../lib/objects';
import type { ObjectDefinition } from '../../types/object';

/** An object drawn from its tileset's tiles, `scale` screen pixels to an art pixel; blank until the sheet is loaded. */
export const ObjectThumbnail: React.FC<{ object: ObjectDefinition; scale?: number }> = ({ object, scale = 1.25 }) => {
  const tileset = useEditorStore((state) => state.tilesets.get(object.tilesetId));
  const sprite = useEditorStore((state) => (tileset ? state.loadedSprites.get(tileset.spriteSheet) : undefined));
  const tileSize = useEditorStore((state) => state.project?.tileSize ?? 16);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const size = objectSize(object.tiles);
  const scaled = tileSize * scale;
  const width = Math.ceil(Math.max(1, size.width) * scaled);
  const height = Math.ceil(Math.max(1, size.height) * scaled);

  React.useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = false;
    if (!sprite || !tileset) {
      ctx.fillStyle = '#1f2937';
      ctx.fillRect(0, 0, width, height);
      return;
    }
    for (const tile of object.tiles) {
      ctx.drawImage(sprite, (tile.tileIndex % tileset.columns) * tileSize, Math.floor(tile.tileIndex / tileset.columns) * tileSize,
        tileSize, tileSize, tile.x * scaled, tile.y * scaled, scaled, scaled);
    }
  }, [height, object.tiles, scaled, sprite, tileSize, tileset, width]);

  return (
    <Box bg="editorCanvasBg" borderRadius="sm" p={1.5} display="flex" justifyContent="center">
      <canvas ref={canvasRef} className="image-pixelated" width={width} height={height} aria-label={object.name} role="img" />
    </Box>
  );
};
