import React, { useEffect, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import type { BlockRoof, Building, BuildingArea, BuildingMassing, CompassSide } from '../../../types/building';
import { wallDirections } from '../../../lib/buildings/grid';
import { exteriorTiles } from '../../../lib/buildings/exterior';
import { exteriorFootprint } from '../../../lib/buildings/mapPlacement';
import {
  areaHandle,
  draggedArea,
  draggedRectangle,
  labelAnchor,
  massingAt,
  roofLabel,
  unlinkedDoors,
  wallEdgeAt,
  withArea,
  withDoorAt,
  withDrawnArea,
  withOpeningAt,
  withWindowAt,
  type AreaHandle,
  type MassingItem,
} from '../../../lib/buildings/massingEdit';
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

export type MassingTool = 'select' | 'block' | 'hole' | 'window' | 'door';
/** A drag in progress: moving or resizing an item, or drawing a new block or hole. */
type Drag = { from: Point; to: Point } &
  ({ kind: 'move'; item: MassingItem; handle?: AreaHandle } | { kind: 'draw'; area: 'block' | 'hole' });

const direction = (side: CompassSide) => wallDirections.find((entry) => entry.side === side)!;
const sameSpot = (a: Marker, b: Marker) => a.x === b.x && a.y === b.y && a.side === b.side;
const isOpening = (item: MassingItem | null) => item?.kind === 'window' || item?.kind === 'door' || item?.kind === 'entrance';
const ITEM_NAMES = { block: 'Block', hole: 'Hole', window: 'Window', door: 'Door' } as const;
const handleCursor = (handle: AreaHandle) =>
  (handle.west || handle.east) && (handle.north || handle.south)
    ? (handle.west ? handle.north : handle.south) ? 'nwse-resize' : 'nesw-resize'
    : handle.west || handle.east ? 'ew-resize' : 'ns-resize';

/**
 * The exterior seen from above in exterior tiles: each block with its roof shape and label, the merged outer walls,
 * holes, and the entrance and windows as bars on the walls they open.
 */
export function MassingCanvas({ building, tool, scale, selection, onSelect, onChange }: {
  building: Building;
  tool: MassingTool;
  scale: number;
  selection: PlanSelection;
  onSelect: (selection: PlanSelection) => void;
  onChange: (massing: BuildingMassing) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<Point | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const saved = building.massing!;
  const bounds = { width: building.width, depth: building.depth };
  const tile = 16 * scale;
  // One empty tile around the plan bounds keeps the wall markers clear of the canvas edge.
  const margin = 1;
  const footprint = exteriorFootprint(saved);
  const columns = Math.max(bounds.width, footprint.width) + 2 * margin;
  const rows = Math.max(bounds.depth, footprint.depth) + 2 * margin;

  const selectedArea = (item: PlanSelection | MassingItem, within: BuildingMassing) =>
    item?.kind === 'block' ? within.blocks.find(({ id }) => id === item.id)
      : item?.kind === 'hole' ? within.holes?.find(({ id }) => id === item.id) : undefined;
  /** The massing as the drag in progress would leave it, and the ID of a drawn item. */
  const dragged = (current: Drag): { massing: BuildingMassing; id?: string } => {
    if (current.kind === 'draw') return withDrawnArea(saved, current.area, draggedRectangle(current.from, current.to, bounds));
    const { item } = current;
    if (item.kind === 'block' || item.kind === 'hole') {
      const by = { x: current.to.x - current.from.x, y: current.to.y - current.from.y };
      return { massing: withArea(saved, item.kind, draggedArea(selectedArea(item, saved)!, by, bounds, current.handle)) };
    }
    const at = wallEdgeAt(saved, current.to);
    return { massing: at ? withOpeningAt(saved, item, at) : saved };
  };
  const massing = drag ? dragged(drag).massing : saved;
  const doorToLink = unlinkedDoors(building)[0];
  const placing = tool === 'window' || (tool === 'door' && doorToLink);
  const spot = placing && hover ? wallEdgeAt(massing, hover) : null;

  useEffect(() => {
    const context = ref.current!.getContext('2d')!;
    const at = (value: number) => (value + margin) * tile;
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.strokeStyle = BUILDING_PLAN_GRID_HEX;
    context.lineWidth = 1;
    for (let x = 0; x <= columns; x++) line(context, x * tile + 0.5, 0, x * tile + 0.5, rows * tile);
    for (let y = 0; y <= rows; y++) line(context, 0, y * tile + 0.5, columns * tile, y * tile + 0.5);
    // The interior plan's bounds, which every block and hole stays inside.
    context.lineWidth = 3;
    context.strokeRect(at(0), at(0), bounds.width * tile, bounds.depth * tile);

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
      const thickness = Math.max(5, 2 * scale);
      context.strokeStyle = color;
      context.lineWidth = thickness;
      line(context, at(x1), at(y1), at(x2), at(y2));
      if (!selected) return;
      // A box round the marker, as round a selected block, so the marker keeps its own colour.
      const pad = thickness;
      context.strokeStyle = BUILDING_PLAN_SELECTION_HEX;
      context.lineWidth = 2;
      context.strokeRect(Math.min(at(x1), at(x2)) - pad, Math.min(at(y1), at(y2)) - pad,
        Math.abs(at(x2) - at(x1)) + 2 * pad, Math.abs(at(y2) - at(y1)) + 2 * pad);
    };
    for (const window of massing.windows ?? [])
      marker(window, BUILDING_PLAN_WINDOW_HEX, 0.5, selection?.kind === 'window' && selection.id === window.id);
    for (const door of massing.doors ?? [])
      marker(door, BUILDING_PLAN_DOOR_HEX, 0.7, selection?.kind === 'door' && selection.id === door.id);
    marker(massing.entrance, BUILDING_PLAN_DOOR_HEX, 0.7, selection?.kind === 'entrance');
    if (spot) {
      context.globalAlpha = 0.6;
      if (tool === 'window') marker(spot, BUILDING_PLAN_WINDOW_HEX, 0.5, false);
      else marker(spot, BUILDING_PLAN_DOOR_HEX, 0.7, false);
      context.globalAlpha = 1;
    }

    context.font = `${Math.max(10, 4 * scale)}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const lineHeight = Math.max(12, 5 * scale);
    for (const block of massing.blocks) {
      const label = labelAnchor(massing, block);
      const cx = at(label.x);
      const cy = at(label.y);
      const storeys = `${block.storeys} ${block.storeys === 1 ? 'storey' : 'storeys'}`;
      // Zoomed out, a small block keeps only the lines that fit, its ID first.
      const fits = Math.max(1, Math.min(3, Math.floor(label.depth * tile / lineHeight)));
      [block.id, roofLabel(block.roof), block.height === undefined ? storeys : `${storeys}, ${block.height} high`]
        .slice(0, fits)
        .forEach((text, index) => {
          const y = cy + (index - (fits - 1) / 2) * lineHeight;
          const maxWidth = label.width * tile - 4;
          context.lineWidth = 3;
          context.strokeStyle = BUILDING_PLAN_WALL_HEX;
          context.strokeText(text, cx, y, maxWidth);
          context.fillStyle = BUILDING_PLAN_LABEL_HEX;
          context.fillText(text, cx, y, maxWidth);
        });
    }

    const selected = drag?.kind === 'draw' ? draggedRectangle(drag.from, drag.to, bounds) : selectedArea(selection, massing);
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
  const toItem = (item: MassingItem): PlanSelection => item.kind === 'entrance' ? item : { kind: item.kind, id: item.id };

  const press = (point: Point) => {
    if (tool === 'block' || tool === 'hole') return setDrag({ kind: 'draw', area: tool, from: point, to: point });
    if (tool === 'window' || tool === 'door') {
      const at = wallEdgeAt(saved, point);
      if (!at) return;
      // An opening already on that edge is selected instead.
      if (sameSpot(saved.entrance, at)) return onSelect({ kind: 'entrance' });
      const door = saved.doors?.find((entry) => sameSpot(entry, at));
      if (door) return onSelect({ kind: 'door', id: door.id });
      const window = saved.windows?.find((entry) => sameSpot(entry, at));
      if (window) return onSelect({ kind: 'window', id: window.id });
      const added = tool === 'window' ? withWindowAt(saved, at) : withDoorAt(building, at);
      if (!added) return;
      onChange(added.massing);
      return onSelect({ kind: tool, id: added.id });
    }
    const hit = massingAt(saved, point);
    // The selected block's or hole's edges resize it, except where an opening sits on them.
    const area = selectedArea(selection, saved);
    const handle = area && !isOpening(hit) ? areaHandle(area, point) : null;
    if (handle && selection && 'id' in selection && (selection.kind === 'block' || selection.kind === 'hole'))
      return setDrag({ kind: 'move', item: { kind: selection.kind, id: selection.id }, handle, from: point, to: point });
    onSelect(hit && toItem(hit));
    if (hit) setDrag({ kind: 'move', item: hit, from: point, to: point });
  };
  const release = (point: Point) => {
    if (!drag) return;
    const result = dragged({ ...drag, to: point });
    setDrag(null);
    if (JSON.stringify(result.massing) === JSON.stringify(saved)) return;
    onChange(result.massing);
    if (drag.kind === 'draw') onSelect({ kind: drag.area, id: result.id! });
  };

  const hovered = hover && massingAt(massing, hover);
  const selectedHandle = tool === 'select' && hover && !drag ? (() => {
    const area = selectedArea(selection, massing);
    return area && !isOpening(hovered) ? areaHandle(area, hover) : null;
  })() : null;
  const drawn = drag?.kind === 'draw' ? draggedRectangle(drag.from, drag.to, bounds) : undefined;
  const hoverText = drawn ? `${drag?.kind === 'draw' && drag.area === 'hole' ? 'Hole' : 'Block'} ${drawn.width} × ${drawn.depth} at (${drawn.x}, ${drawn.y})`
    : tool === 'block' ? 'Drag to draw a block inside the plan bounds.'
    : tool === 'hole' ? 'Drag to cut a hole through the blocks.'
    : tool === 'window' ? spot ? `Add a window on the ${spot.side} wall at (${spot.x}, ${spot.y})` : 'Click an outer wall to add a window.'
    : tool === 'door' ? !doorToLink ? 'Every ground floor door has an outside end. Add a door to the interior plan first.'
      : spot ? `Add the outside end of door ${doorToLink.id} on the ${spot.side} wall at (${spot.x}, ${spot.y})`
      : `Click a wall, such as one facing a hole, to add the outside end of door ${doorToLink.id}.`
    : selectedHandle ? 'Drag to resize.'
    : !hover ? ''
    : hovered?.kind === 'entrance' ? 'Entrance — drag it along the walls to move it.'
    : hovered ? `${ITEM_NAMES[hovered.kind]} ${hovered.id} — drag to move it.`
    : `(${Math.floor(hover.x)}, ${Math.floor(hover.y)})`;
  const cursor = drag?.kind === 'move' && drag.handle ? handleCursor(drag.handle)
    : selectedHandle ? handleCursor(selectedHandle)
    : tool !== 'select' ? 'crosshair'
    : drag || hovered ? 'move' : 'default';

  return (
    <Box p={4}>
      <Box as="span" display="inline-block" cursor={cursor}>
        <canvas
          ref={ref}
          aria-label="Building massing"
          width={columns * tile}
          height={rows * tile}
          onPointerMove={(event) => {
            const point = pointAt(event);
            setHover(point);
            if (drag) setDrag({ ...drag, to: point });
          }}
          onPointerLeave={() => {
            setHover(null);
            setDrag(null);
          }}
          onPointerDown={(event) => press(pointAt(event))}
          onPointerUp={(event) => release(pointAt(event))}
        />
      </Box>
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
