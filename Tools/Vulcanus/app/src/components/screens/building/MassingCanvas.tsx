import React, { useEffect, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import type { BlockRoof, Building, BuildingArea, BuildingMassing, CompassSide } from '../../../types/building';
import { draggedRectangle, wallDirections } from '../../../lib/buildings/grid';
import { exteriorTiles } from '../../../lib/buildings/exterior';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { exteriorFootprint } from '../../../lib/buildings/mapPlacement';
import {
  areaHandle,
  draggedMassing,
  handleCursor,
  labelAnchor,
  massingArea,
  massingAt,
  placedOpening,
  roofLabel,
  unlinkedDoors,
  wallEdgeAt,
  withDrawnWall,
  type MassingDrag as Drag,
  type MassingItem,
} from '../../../lib/buildings/massingEdit';
import {
  BUILDING_PLAN_AREA_HEX,
  BUILDING_PLAN_DOOR_HEX,
  BUILDING_PLAN_FLOOR_HEX,
  BUILDING_PLAN_GHOST_HEX,
  BUILDING_PLAN_GRID_HEX,
  BUILDING_PLAN_LABEL_HEX,
  BUILDING_PLAN_SELECTION_HEX,
  BUILDING_PLAN_WALL_HEX,
  BUILDING_PLAN_WINDOW_HEX,
} from '../../../lib/editorColors';
import type { PlanSelection } from './PlanCanvas';
import { compoundWallSegments, segmentCells } from '../../../lib/buildings/compoundWalls';
import {
  sideRunsAcross, straightOn, wallPointAt, wallSideAt, withCornerAt, withGateToggled, withoutCorner, withWall,
} from '../../../lib/buildings/compoundWallEdit';
import { stampFeature } from '../../../lib/buildings/features';
import { standsOnTiles } from '../../../lib/buildings/kitAppearance';

type Point = { x: number; y: number };
/** A window or the entrance: a tile and the side of it the opening faces. */
type Marker = Point & { side: CompassSide };

export type MassingTool = 'select' | 'block' | 'hole' | 'window' | 'door' | 'wall' | 'gate';
/** Empty tiles round the blocks, to drag and draw them into. The elevation below lines up with the same margin. */
export const MASSING_MARGIN = 3;
const direction = (side: CompassSide) => wallDirections.find((entry) => entry.side === side)!;
const isOpening = (item: MassingItem | null) => item?.kind === 'window' || item?.kind === 'door' || item?.kind === 'entrance';
/**
 * The exterior seen from above in exterior tiles: each block with its roof shape and label, the merged outer walls,
 * holes, and the entrance and windows as bars on the walls they open.
 */
export function MassingCanvas({ building, kit, tool, scale, selection, onSelect, onChange }: {
  building: Building;
  /** Places new windows on a wall above a lower block clear of its roof. */
  kit?: ArchitectureKit;
  tool: MassingTool;
  scale: number;
  selection: PlanSelection;
  onSelect: (selection: PlanSelection) => void;
  onChange: (massing: BuildingMassing) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<Point | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // The points of a wall being drawn a click at a time.
  const [path, setPath] = useState<Point[] | null>(null);
  // An open feature being dragged: it moves in quarter tiles, as it stamps nothing onto the tile grid.
  const [featureDrag, setFeatureDrag] = useState<{ id: string; from: Point; to: Point } | null>(null);
  const saved = building.massing!;
  const tile = 16 * scale;
  const margin = MASSING_MARGIN;
  const footprint = exteriorFootprint(saved);
  // Open features may stand beyond the blocks; the plan reaches far enough to show them.
  const placed = (saved.features ?? []).flatMap((feature) => {
    const module = kit?.appearance.modules.find(({ id }) => id === feature.module);
    return module ? [{ east: feature.x + module.width, south: feature.y + module.depth }] : [];
  });
  const columns = Math.ceil(Math.max(footprint.width, ...placed.map(({ east }) => east))) + 2 * margin;
  const rows = Math.ceil(Math.max(footprint.depth, ...placed.map(({ south }) => south))) + 2 * margin;

  const selectedArea = (item: PlanSelection | MassingItem, within: BuildingMassing) => massingArea(within, item);
  const dragged = (current: Drag) => draggedMassing(saved, current);
  const massing = drag ? dragged(drag).massing : saved;
  const doorToLink = unlinkedDoors(building)[0];
  const placing = tool === 'window' || (tool === 'door' && doorToLink);
  const spot = placing && hover ? wallEdgeAt(massing, hover, tool === 'window') : null;
  const nextPoint = path && hover ? straightOn(path[path.length - 1], hover) : null;
  const quarter = (value: number) => Math.max(0, Math.round(value * 4) / 4);
  const openFeatures = (saved.features ?? []).flatMap((feature) => {
    const module = kit?.appearance.modules.find(({ id }) => id === feature.module);
    if (!module || standsOnTiles(module)) return [];
    const moved = featureDrag?.id === feature.id ? {
      ...feature,
      x: quarter(feature.x + featureDrag.to.x - featureDrag.from.x),
      y: quarter(feature.y + featureDrag.to.y - featureDrag.from.y),
    } : feature;
    return [{ feature: moved, module }];
  });
  const openFeatureAt = (point: Point) => [...openFeatures].reverse().find(({ feature: { x, y }, module }) =>
    point.x >= x && point.x <= x + module.width && point.y >= y && point.y <= y + module.depth);

  const finishPath = (points: Point[], closed: boolean) => {
    setPath(null);
    if (points.length < 2) return;
    const drawn = withDrawnWall(saved, closed ? { points, closed } : { points });
    onChange(drawn.massing);
    onSelect({ kind: 'wall', id: drawn.id });
  };
  useEffect(() => setPath(null), [tool]);
  useEffect(() => {
    if (!path) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPath(null);
      if (event.key === 'Enter') finishPath(path, false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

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

    // Free-standing walls through the tile centres, open at their gates, the selected one with its points.
    const centre = (value: number) => at(value + 0.5);
    const wallLine = (cells: Point[], color: string, alpha = 1) => {
      context.globalAlpha = alpha;
      context.strokeStyle = color;
      context.lineWidth = Math.max(4, 1.5 * scale);
      context.lineCap = 'square';
      cells.slice(1).forEach((cell, i) => line(context, centre(cells[i].x), centre(cells[i].y), centre(cell.x), centre(cell.y)));
      context.lineCap = 'butt';
      context.globalAlpha = 1;
    };
    for (const wall of massing.walls ?? []) {
      const selectedWall = selection?.kind === 'wall' && selection.id === wall.id;
      const gates = new Set((wall.gates ?? []).map(({ x, y }) => `${x},${y}`));
      for (const segment of compoundWallSegments(wall)) {
        let run: Point[] = [];
        for (const cell of segmentCells(segment)) {
          if (!gates.has(`${cell.x},${cell.y}`)) {
            run.push(cell);
            continue;
          }
          wallLine(run, selectedWall ? BUILDING_PLAN_SELECTION_HEX : BUILDING_PLAN_LABEL_HEX);
          run = [];
          context.strokeStyle = BUILDING_PLAN_DOOR_HEX;
          context.lineWidth = 2;
          context.strokeRect(at(cell.x) + tile / 4, at(cell.y) + tile / 4, tile / 2, tile / 2);
        }
        wallLine(run, selectedWall ? BUILDING_PLAN_SELECTION_HEX : BUILDING_PLAN_LABEL_HEX);
      }
      if (selectedWall) {
        // Corner handles, outlined so they stand out from the selected wall's own colour.
        context.fillStyle = BUILDING_PLAN_SELECTION_HEX;
        context.strokeStyle = BUILDING_PLAN_LABEL_HEX;
        context.lineWidth = 2;
        for (const point of wall.points) {
          context.fillRect(centre(point.x) - tile / 4, centre(point.y) - tile / 4, tile / 2, tile / 2);
          context.strokeRect(centre(point.x) - tile / 4, centre(point.y) - tile / 4, tile / 2, tile / 2);
        }
      }
    }
    const ghost = path && [...path, ...(nextPoint ? [nextPoint] : [])];
    if (ghost) {
      const cells = ghost.slice(1).flatMap((point, i) => segmentCells([ghost[i], point]));
      wallLine(cells.length ? cells : ghost, BUILDING_PLAN_GHOST_HEX);
    }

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

    // Open features as dashed outlines of their module, named.
    context.setLineDash([tile / 5, tile / 6]);
    context.strokeStyle = BUILDING_PLAN_AREA_HEX;
    context.fillStyle = BUILDING_PLAN_AREA_HEX;
    context.lineWidth = 2;
    for (const { feature, module } of openFeatures) {
      context.strokeRect(at(feature.x) + 1, at(feature.y) + 1, module.width * tile - 2, module.depth * tile - 2);
      context.fillText(module.name, at(feature.x + module.width / 2), at(feature.y + module.depth / 2), module.width * tile - 4);
    }
    context.setLineDash([]);

    const selectedFeature = selection?.kind === 'feature' && (massing.blocks.find(({ feature }) => feature === selection.id) ??
      openFeatures.map(({ feature, module }) => ({ ...feature, width: module.width, depth: module.depth }))
        .find(({ id }) => id === selection.id));
    const selected = drag?.kind === 'draw' ? draggedRectangle(drag.from, drag.to) :
      selectedFeature || selectedArea(selection, massing);
    if (selected) {
      context.strokeStyle = BUILDING_PLAN_SELECTION_HEX;
      context.lineWidth = 3;
      context.strokeRect(at(selected.x) + 1.5, at(selected.y) + 1.5, selected.width * tile - 3, selected.depth * tile - 3);
    }
  });

  const pointAt = (event: React.MouseEvent): Point => {
    const rect = ref.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / tile - margin, y: (event.clientY - rect.top) / tile - margin };
  };
  const toItem = (item: MassingItem): PlanSelection => item.kind === 'entrance' ? item : { kind: item.kind, id: item.id };

  const press = (point: Point, shift = false) => {
    if (tool === 'block' || tool === 'hole') return setDrag({ kind: 'draw', area: tool, from: point, to: point });
    if (tool === 'wall') {
      if (!path) return setDrag({ kind: 'draw', area: 'wall', from: point, to: point });
      const next = straightOn(path[path.length - 1], point);
      const last = path[path.length - 1];
      if (next.x === last.x && next.y === last.y) return finishPath(path, false);
      if (path.length > 2 && next.x === path[0].x && next.y === path[0].y) return finishPath(path, true);
      return setPath([...path, next]);
    }
    if (tool === 'gate') {
      const toggled = withGateToggled(saved, point);
      if (!toggled) return;
      onChange(toggled.massing);
      return onSelect({ kind: 'wall', id: toggled.id });
    }
    if (tool === 'window' || tool === 'door') {
      const at = wallEdgeAt(saved, point, tool === 'window');
      const placed = at && placedOpening(building, tool, at, kit);
      if (!placed) return;
      if (placed.massing) onChange(placed.massing);
      return onSelect(toItem(placed.item));
    }
    const hit = massingAt(saved, point);
    const feature = !isOpening(hit) && !shift ? openFeatureAt(point) : undefined;
    if (feature) {
      onSelect({ kind: 'feature', id: feature.feature.id });
      return setFeatureDrag({ id: feature.feature.id, from: point, to: point });
    }
    // The selected wall's points move on their own, its neighbours following so its runs stay straight.
    const selectedWall = selection?.kind === 'wall' ? saved.walls?.find(({ id }) => id === selection.id) : undefined;
    // Its sides push out and in; Shift and drag moves the whole wall.
    const pointIndex = selectedWall && !shift ? wallPointAt(selectedWall, point) : -1;
    const sideIndex = selectedWall && !shift && pointIndex < 0 ? wallSideAt(selectedWall, point) : -1;
    if (selectedWall && pointIndex >= 0)
      return setDrag({ kind: 'move', item: { kind: 'wall', id: selectedWall.id }, point: pointIndex, from: point, to: point });
    if (selectedWall && sideIndex >= 0)
      return setDrag({ kind: 'move', item: { kind: 'wall', id: selectedWall.id }, side: sideIndex, from: point, to: point });
    // The selected block's or hole's edges resize it, except where an opening sits on them.
    const area = selectedArea(selection, saved);
    const handle = area && !isOpening(hit) ? areaHandle(area, point) : null;
    if (handle && selection && 'id' in selection && (selection.kind === 'block' || selection.kind === 'hole'))
      return setDrag({ kind: 'move', item: { kind: selection.kind, id: selection.id }, handle, from: point, to: point });
    onSelect(hit && toItem(hit));
    if (hit) setDrag({ kind: 'move', item: hit, from: point, to: point });
  };
  const release = (point: Point) => {
    if (featureDrag) {
      const moved = openFeatures.find(({ feature }) => feature.id === featureDrag.id)!;
      setFeatureDrag(null);
      const before = saved.features!.find(({ id }) => id === featureDrag.id)!;
      if (moved.feature.x !== before.x || moved.feature.y !== before.y) onChange(stampFeature(saved, moved.module, moved.feature));
      return;
    }
    if (!drag) return;
    const result = dragged({ ...drag, to: point });
    setDrag(null);
    // A click without a drag starts a wall drawn a point at a time.
    if (drag.kind === 'draw' && drag.area === 'wall' &&
      Math.floor(drag.from.x) === Math.floor(point.x) && Math.floor(drag.from.y) === Math.floor(point.y))
      return setPath([{ x: Math.floor(point.x), y: Math.floor(point.y) }]);
    if (JSON.stringify(result.massing) === JSON.stringify(saved)) return;
    onChange(result.massing);
    if (drag.kind === 'draw') onSelect({ kind: drag.area, id: result.id! });
  };

  // A double-click on the selected wall's side adds a corner there; on a corner, takes it away where the wall allows.
  const toggleCorner = (point: Point) => {
    const wall = selection?.kind === 'wall' ? saved.walls?.find(({ id }) => id === selection.id) : undefined;
    if (!wall) return;
    const corner = wallPointAt(wall, point);
    const changed = corner >= 0 ? withoutCorner(wall, corner) : withCornerAt(wall, point);
    if (changed) onChange(withWall(saved, wall.id, () => changed));
  };

  const hovered = hover && massingAt(massing, hover);
  const hoveredWall = tool === 'select' && hover && !drag && selection?.kind === 'wall'
    ? massing.walls?.find(({ id }) => id === selection.id) : undefined;
  const wallCursor = hoveredWall && hover ? (wallPointAt(hoveredWall, hover) >= 0 ? 'move'
    : (() => {
      const side = wallSideAt(hoveredWall, hover);
      return side < 0 ? null : sideRunsAcross(hoveredWall, side) ? 'ns-resize' : 'ew-resize';
    })()) : null;
  const selectedHandle = tool === 'select' && hover && !drag ? (() => {
    const area = selectedArea(selection, massing);
    return area && !isOpening(hovered) ? areaHandle(area, hover) : null;
  })() : null;
  const drawn = drag?.kind === 'draw' ? draggedRectangle(drag.from, drag.to) : undefined;
  // Only what the pointer is doing right now: the size being drawn, or why the Door tool has nothing to place.
  const hoverText = drawn && drag?.kind === 'draw' && drag.area === 'wall' ? `Wall ${drawn.width} × ${drawn.depth}`
    : path ? 'Click to add a corner. Click the first point to close the yard, the last point again or Enter to finish; Esc cancels.'
    : tool === 'wall' ? 'Drag a rectangle for a walled yard, or click to start a wall a corner at a time.'
    : tool === 'gate' ? 'Click a wall between its corners to open or close a gate.'
    : drawn ? `${drag?.kind === 'draw' && drag.area === 'hole' ? 'Hole' : 'Block'} ${drawn.width} × ${drawn.depth}`
    : tool === 'door' && !doorToLink ? 'Add a door to the interior plan first; this places its outside end.'
    : '';
  const cursor = wallCursor ? wallCursor
    : drag?.kind === 'move' && drag.handle ? handleCursor(drag.handle)
    : selectedHandle ? handleCursor(selectedHandle)
    : tool !== 'select' ? 'crosshair'
    : drag || featureDrag || hovered || (tool === 'select' && hover && openFeatureAt(hover)) ? 'move' : 'default';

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
            if (featureDrag) setFeatureDrag({ ...featureDrag, to: point });
          }}
          onPointerLeave={() => {
            setFeatureDrag(null);
            setHover(null);
            setDrag(null);
          }}
          onPointerDown={(event) => press(pointAt(event), event.shiftKey)}
          onPointerUp={(event) => release(pointAt(event))}
          onDoubleClick={(event) => path ? finishPath(path, false) : tool === 'select' && toggleCorner(pointAt(event))}
        />
      </Box>
      <Text fontSize="xs" color="editorMutedText" mt={2} minH={4}>{hoverText}</Text>
    </Box>
  );
}

/** The edge of a tile on one side, inset along it by `inset` tiles at each end. */
function edge({ x, y, halfStep }: Point & { halfStep?: boolean }, dx: number, dy: number, inset = 0):
  [number, number, number, number] {
  // A half-step window is centred on the line to the next tile along the wall.
  const step = halfStep ? 0.5 : 0;
  if (dx) {
    y += step;
    const across = x + (dx > 0 ? 1 : 0);
    return [across, y + inset, across, y + 1 - inset];
  }
  const across = y + (dy > 0 ? 1 : 0);
  x += step;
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
