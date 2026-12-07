import React, { useEffect, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import type { BlockRoof, BuildingArea, BuildingMassing, CompassSide } from '../../../types/building';
import { wallDirections } from '../../../lib/buildings/grid';
import { exteriorTiles } from '../../../lib/buildings/exterior';
import { exteriorFootprint } from '../../../lib/buildings/mapPlacement';
import { labelAnchor, massingAt, roofLabel } from '../../../lib/buildings/massingEdit';
import {
  BUILDING_PLAN_DOOR_HEX,
  BUILDING_PLAN_FLOOR_HEX,
  BUILDING_PLAN_GRID_HEX,
  BUILDING_PLAN_LABEL_HEX,
  BUILDING_PLAN_SELECTION_HEX,
  BUILDING_PLAN_WALL_HEX,
  BUILDING_PLAN_WINDOW_HEX,
} from '../../../lib/editorColors';
import type { PlanSelection } from './PlanCanvas';

type Point = { x: number; y: number };
/** A window or the entrance: a tile and the side of it the opening faces. */
type Marker = Point & { side: CompassSide };

const direction = (side: CompassSide) => wallDirections.find((entry) => entry.side === side)!;

/**
 * The exterior seen from above in exterior tiles: each block with its roof shape and label, the merged outer walls,
 * holes, and the entrance and windows as bars on the walls they open.
 */
export function MassingCanvas({ massing, scale, selection, onSelect }: {
  massing: BuildingMassing;
  scale: number;
  selection: PlanSelection;
  onSelect: (selection: PlanSelection) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<Point | null>(null);
  const tile = 16 * scale;
  // One empty tile around the blocks keeps the wall markers clear of the canvas edge.
  const margin = 1;
  const { width, depth } = exteriorFootprint(massing);
  const columns = width + 2 * margin;
  const rows = depth + 2 * margin;

  useEffect(() => {
    const context = ref.current!.getContext('2d')!;
    const at = (value: number) => (value + margin) * tile;
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.strokeStyle = BUILDING_PLAN_GRID_HEX;
    context.lineWidth = 1;
    for (let x = 0; x <= columns; x++) line(context, x * tile + 0.5, 0, x * tile + 0.5, rows * tile);
    for (let y = 0; y <= rows; y++) line(context, 0, y * tile + 0.5, columns * tile, y * tile + 0.5);

    // Overlapping blocks read darker, so the joins between them stay visible.
    context.globalAlpha = 0.55;
    context.fillStyle = BUILDING_PLAN_FLOOR_HEX;
    for (const block of massing.blocks) context.fillRect(at(block.x), at(block.y), block.width * tile, block.depth * tile);
    context.globalAlpha = 1;

    for (const hole of massing.holes ?? []) {
      context.clearRect(at(hole.x), at(hole.y), hole.width * tile, hole.depth * tile);
      context.save();
      context.beginPath();
      context.rect(at(hole.x), at(hole.y), hole.width * tile, hole.depth * tile);
      context.clip();
      context.strokeStyle = BUILDING_PLAN_GRID_HEX;
      context.lineWidth = 2;
      for (let offset = -hole.depth; offset < hole.width; offset += 0.5)
        line(context, at(hole.x + offset), at(hole.y + hole.depth), at(hole.x + offset + hole.depth), at(hole.y));
      context.restore();
    }

    context.setLineDash([tile / 6, tile / 8]);
    context.strokeStyle = BUILDING_PLAN_LABEL_HEX;
    context.lineWidth = 1.5;
    for (const block of massing.blocks) {
      context.globalAlpha = 0.6;
      context.strokeRect(at(block.x) + 0.5, at(block.y) + 0.5, block.width * tile - 1, block.depth * tile - 1);
      context.globalAlpha = 1;
      roofMarks(context, block, block.roof, at, tile);
    }
    context.setLineDash([]);

    // The merged shell's outer walls, as the mesher builds them.
    const tiles = exteriorTiles(massing);
    const solid = new Set(tiles.map(({ x, y }) => `${x},${y}`));
    context.strokeStyle = BUILDING_PLAN_LABEL_HEX;
    context.lineWidth = Math.max(3, scale);
    context.lineCap = 'square';
    for (const { x, y } of tiles)
      for (const { dx, dy } of wallDirections) {
        if (solid.has(`${x + dx},${y + dy}`)) continue;
        const [x1, y1, x2, y2] = edge({ x, y }, dx, dy);
        line(context, at(x1), at(y1), at(x2), at(y2));
      }
    context.lineCap = 'butt';

    const marker = (opening: Marker, color: string, length: number, selected: boolean) => {
      const { dx, dy } = direction(opening.side);
      const [x1, y1, x2, y2] = edge(opening, dx, dy, (1 - length) / 2);
      context.strokeStyle = selected ? BUILDING_PLAN_SELECTION_HEX : color;
      context.lineWidth = Math.max(5, 2 * scale);
      line(context, at(x1), at(y1), at(x2), at(y2));
    };
    for (const window of massing.windows ?? [])
      marker(window, BUILDING_PLAN_WINDOW_HEX, 0.5, selection?.kind === 'window' && selection.id === window.id);
    marker(massing.entrance, BUILDING_PLAN_DOOR_HEX, 0.7, selection?.kind === 'entrance');

    context.font = `${Math.max(10, 4 * scale)}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const lineHeight = Math.max(12, 5 * scale);
    for (const block of massing.blocks) {
      const label = labelAnchor(massing, block);
      const cx = at(label.x);
      const cy = at(label.y);
      const storeys = `${block.storeys} ${block.storeys === 1 ? 'storey' : 'storeys'}`;
      [block.id, roofLabel(block.roof), block.height === undefined ? storeys : `${storeys}, ${block.height} high`]
        .forEach((text, index) => {
          const y = cy + (index - 1) * lineHeight;
          const maxWidth = label.width * tile - 4;
          context.lineWidth = 3;
          context.strokeStyle = BUILDING_PLAN_WALL_HEX;
          context.strokeText(text, cx, y, maxWidth);
          context.fillStyle = BUILDING_PLAN_LABEL_HEX;
          context.fillText(text, cx, y, maxWidth);
        });
    }

    const selected = selection?.kind === 'block' ? massing.blocks.find(({ id }) => id === selection.id)
      : selection?.kind === 'hole' ? massing.holes?.find(({ id }) => id === selection.id) : undefined;
    if (selected) {
      context.strokeStyle = BUILDING_PLAN_SELECTION_HEX;
      context.lineWidth = 3;
      context.strokeRect(at(selected.x) + 1.5, at(selected.y) + 1.5, selected.width * tile - 3, selected.depth * tile - 3);
    }
  });

  const pointAt = (event: React.PointerEvent): Point => {
    const rect = ref.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / tile - margin, y: (event.clientY - rect.top) / tile - margin };
  };
  const hovered = hover && massingAt(massing, hover);
  const hoverText = !hover ? '' : hovered?.kind === 'entrance' ? 'Entrance'
    : hovered ? `${hovered.kind === 'block' ? 'Block' : hovered.kind === 'hole' ? 'Hole' : 'Window'} ${'id' in hovered ? hovered.id : ''}`
      : `(${Math.floor(hover.x)}, ${Math.floor(hover.y)})`;

  return (
    <Box p={4}>
      <canvas
        ref={ref}
        aria-label="Building massing"
        width={columns * tile}
        height={rows * tile}
        onPointerMove={(event) => setHover(pointAt(event))}
        onPointerLeave={() => setHover(null)}
        onPointerDown={(event) => onSelect(massingAt(massing, pointAt(event)))}
      />
      <Text fontSize="xs" color="editorMutedText" mt={2} minH={4}>
        {hoverText || 'Click a block, a hole, a window or the entrance to edit it.'}
      </Text>
    </Box>
  );
}

/** The edge of a tile on one side, inset along it by `inset` tiles at each end. */
function edge({ x, y }: Point, dx: number, dy: number, inset = 0): [number, number, number, number] {
  if (dx) {
    const across = x + (dx > 0 ? 1 : 0);
    return [across, y + inset, across, y + 1 - inset];
  }
  const across = y + (dy > 0 ? 1 : 0);
  return [x + inset, across, x + 1 - inset, across];
}

/** Dashed lines for a roof seen from above: the ridge, the hips, or an arrow down a shed's slope. */
function roofMarks(
  context: CanvasRenderingContext2D,
  { x, y, width, depth }: BuildingArea,
  roof: BlockRoof,
  at: (value: number) => number,
  tile: number,
) {
  const cx = x + width / 2;
  const cy = y + depth / 2;
  if (roof.kind === 'gable') {
    if (roof.ridge === 'x') line(context, at(x), at(cy), at(x + width), at(cy));
    else line(context, at(cx), at(y), at(cx), at(y + depth));
  } else if (roof.kind === 'hip') {
    // The shorter run sets the pitch, leaving a level ridge along the long axis.
    const run = Math.min(width, depth) / 2;
    const [ax, ay, bx, by] = width >= depth ? [x + run, cy, x + width - run, cy] : [cx, y + run, cx, y + depth - run];
    line(context, at(ax), at(ay), at(bx), at(by));
    for (const [px, py, qx, qy] of [[x, y, ax, ay], [x, y + depth, ax, ay], [x + width, y, bx, by], [x + width, y + depth, bx, by]])
      line(context, at(px), at(py), at(qx), at(qy));
  } else if (roof.kind === 'shed') {
    const { dx, dy } = direction(roof.side);
    const reach = (dx ? width : depth) / 2 - 0.25;
    const [tx, ty] = [cx + dx * reach, cy + dy * reach];
    line(context, at(cx - dx * reach), at(cy - dy * reach), at(tx), at(ty));
    const head = 0.25;
    context.setLineDash([]);
    line(context, at(tx), at(ty), at(tx - dx * head - dy * head), at(ty - dy * head - dx * head));
    line(context, at(tx), at(ty), at(tx - dx * head + dy * head), at(ty - dy * head + dx * head));
    context.setLineDash([tile / 6, tile / 8]);
  }
}

function line(context: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}
