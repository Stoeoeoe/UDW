import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, ButtonGroup, Text } from '@chakra-ui/react';
import type { Building, BuildingMassing, CompoundWall } from '../../../types/building';
import { compoundWallStyle } from '../../../lib/buildings/kitAppearance';
import { fenceRailBands } from '../../../lib/buildings/compoundWalls';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { blockHeight } from '../../../lib/buildings/exterior';
import { exteriorFootprint } from '../../../lib/buildings/mapPlacement';
import {
  elevationAt,
  elevationOutline,
  elevationSpan,
  snapHeight,
  wallElevationAt,
  wallElevationSpan,
  withDraggedHeight,
  type ElevationHit,
  type ElevationView,
} from '../../../lib/buildings/massingElevation';
import {
  BUILDING_PLAN_FLOOR_HEX,
  BUILDING_PLAN_GRID_HEX,
  BUILDING_PLAN_LABEL_HEX,
  BUILDING_PLAN_SELECTION_HEX,
  BUILDING_PLAN_WALL_HEX,
} from '../../../lib/editorColors';
import type { PlanSelection } from './PlanCanvas';
import { MASSING_MARGIN } from './MassingCanvas';

type Point = { x: number; y: number };
/** A block's wall head or roof peak, or the top of a free-standing wall, being dragged. */
type Drag = { id: string; handle: 'wall' | 'roof' | 'compound'; from: Point; to: Point };

/**
 * The blocks seen from the south or the east, in tiles: walls up to their heads, roofs above them and storey lines,
 * with the free-standing walls. Dragging a wall head sets the block's height; dragging a roof's peak sets its rise;
 * dragging the top of a free-standing wall sets its height.
 */
export function MassingElevation({ building, kit, scale, selection, onSelect, onChange }: {
  building: Building;
  kit: ArchitectureKit;
  scale: number;
  selection: PlanSelection;
  onSelect: (selection: PlanSelection) => void;
  onChange: (massing: BuildingMassing) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<ElevationView>('front');
  const [hover, setHover] = useState<Point | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const saved = building.massing!;
  const tile = 16 * scale;
  // The same margin as the massing above, so the front view lines up with it, and a tile under the ground line.
  const margin = MASSING_MARGIN;
  const below = 1;
  const footprint = exteriorFootprint(saved);
  const across = view === 'front' ? footprint.width : footprint.depth;
  const planDepth = footprint.depth;

  const wallHeight = (wall: CompoundWall) => wall.height ??
    (compoundWallStyle(kit.appearance, wall.fence) ?? kit.appearance.compoundWall).height;
  const dragged = (current: Drag): BuildingMassing => {
    const by = current.to.y - current.from.y;
    const { handle } = current;
    if (handle === 'compound')
      return { ...saved, walls: saved.walls!.map((wall) => wall.id === current.id
        ? { ...wall, height: snapHeight(wallHeight(wall) + by) } : wall) };
    return { ...saved, blocks: saved.blocks.map((block) => block.id === current.id
      ? withDraggedHeight(block, handle, blockHeight(block, kit), by) : block) };
  };
  const massing = drag ? dragged(drag) : saved;
  const walls = massing.walls ?? [];
  const heads = new Map(massing.blocks.map((block) => [block.id, blockHeight(block, kit)]));
  const wallHeights = new Map(walls.map((wall) => [wall.id, wallHeight(wall)]));
  // Sized from the saved blocks, so the ground stays put while a drag grows a roof.
  const tallest = Math.max(...saved.blocks.map((block) => blockHeight(block, kit) +
    (block.roof.kind === 'flat' ? 0 : block.roof.rise)), ...(saved.walls ?? []).map(wallHeight));
  const columns = across + 2 * margin;
  // Room above the tallest roof to drag it higher.
  const rows = Math.ceil(tallest) + 2 + below;
  const selectedId = selection?.kind === 'block' ? selection.id : undefined;
  const selectedWall = selection?.kind === 'wall' ? selection.id : undefined;

  useEffect(() => {
    const context = ref.current!.getContext('2d')!;
    const at = (value: number) => (value + margin) * tile;
    const up = (height: number) => (rows - below - height) * tile;
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.strokeStyle = BUILDING_PLAN_GRID_HEX;
    context.lineWidth = 1;
    for (let x = 0; x <= columns; x++) line(context, x * tile + 0.5, 0, x * tile + 0.5, up(0));
    for (let y = 0; y <= rows - below; y++) line(context, 0, y * tile + 0.5, columns * tile, y * tile + 0.5);
    context.strokeStyle = BUILDING_PLAN_LABEL_HEX;
    context.lineWidth = 2;
    line(context, 0, up(0), columns * tile, up(0));

    const [wall, slab] = ['exterior_wall', 'floor_slab'].map((piece) => kit.geometry.find(({ id }) => id === piece)!.sizeTiles[1]);
    // Far blocks and walls first, so nearer ones stand in front of them.
    const order = [
      ...massing.blocks.map((block) => ({ block, near: elevationSpan(block, view, planDepth).near })),
      ...walls.map((wall) => ({ wall, near: wallElevationSpan(wall, view, planDepth).near })),
    ].sort((a, b) => a.near - b.near);
    for (const item of order) {
      if ('wall' in item) {
        const { wall } = item;
        const { from, length } = wallElevationSpan(wall, view, planDepth);
        const height = wallHeights.get(wall.id)!;
        context.globalAlpha = 0.85;
        context.fillStyle = BUILDING_PLAN_WALL_HEX;
        const style = compoundWallStyle(kit.appearance, wall.fence);
        if (style?.railCount) {
          for (const { top, thickness } of fenceRailBands(height, style.railCount, kit.pixelsPerTile))
            context.fillRect(at(from), up(top), length * tile, thickness * tile);
        } else {
          context.fillRect(at(from), up(height), length * tile, height * tile);
        }
        context.globalAlpha = 1;
        context.strokeStyle = wall.id === selectedWall ? BUILDING_PLAN_SELECTION_HEX : BUILDING_PLAN_LABEL_HEX;
        context.lineWidth = wall.id === selectedWall ? 3 : 1.5;
        context.strokeRect(at(from), up(height), length * tile, height * tile);
        continue;
      }
      const { block } = item;
      const head = heads.get(block.id)!;
      const outline = elevationOutline(block, view, planDepth, head);
      const { from, length } = elevationSpan(block, view, planDepth);
      context.beginPath();
      outline.forEach(({ x, y }, index) => index ? context.lineTo(at(x), up(y)) : context.moveTo(at(x), up(y)));
      context.closePath();
      context.globalAlpha = 0.75;
      context.fillStyle = BUILDING_PLAN_FLOOR_HEX;
      context.fill();
      context.globalAlpha = 1;
      // The roof above the wall head reads darker than the walls.
      context.save();
      context.clip();
      context.globalAlpha = 0.6;
      context.fillStyle = BUILDING_PLAN_WALL_HEX;
      context.fillRect(at(from), 0, length * tile, up(head));
      context.restore();
      context.strokeStyle = block.id === selectedId ? BUILDING_PLAN_SELECTION_HEX : BUILDING_PLAN_LABEL_HEX;
      context.lineWidth = block.id === selectedId ? 3 : 1.5;
      context.stroke();
      context.lineWidth = 1.5;
      line(context, at(from), up(head), at(from + length), up(head));
      context.setLineDash([tile / 6, tile / 8]);
      context.globalAlpha = 0.6;
      for (let storey = 1; storey < block.storeys; storey++) {
        // Each upper storey starts at the head of the storey below.
        const floor = storey * wall + (storey - 1) * slab;
        if (floor < head) line(context, at(from), up(floor), at(from + length), up(floor));
      }
      context.globalAlpha = 1;
      context.setLineDash([]);
    }
  });

  const pointAt = (event: React.PointerEvent): Point => {
    const rect = ref.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / tile - margin, y: rows - below - (event.clientY - rect.top) / tile };
  };
  const hitAt = (point: Point): ElevationHit | null =>
    elevationAt(massing.blocks, heads, view, planDepth, point, selectedId);
  // A wall's top wins over the blocks behind it; its body only where no block is.
  const wallAt = (point: Point) => wallElevationAt(walls, wallHeights, view, planDepth, point, selectedWall);
  const press = (point: Point) => {
    const onWall = wallAt(point);
    if (onWall && (onWall.top || !hitAt(point))) {
      onSelect({ kind: 'wall', id: onWall.id });
      if (onWall.top) setDrag({ id: onWall.id, handle: 'compound', from: point, to: point });
      return;
    }
    const hit = hitAt(point);
    onSelect(hit && { kind: 'block', id: hit.id });
    if (hit?.handle) setDrag({ id: hit.id, handle: hit.handle, from: point, to: point });
  };
  const release = (point: Point) => {
    if (!drag) return;
    const next = dragged({ ...drag, to: point });
    setDrag(null);
    if (JSON.stringify(next) !== JSON.stringify(saved)) onChange(next);
  };

  const hoveredWall = !drag && hover ? wallAt(hover) : null;
  const hovered = !drag && hover && !(hoveredWall && (hoveredWall.top || !hitAt(hover))) ? hitAt(hover) : null;
  const shownWall = drag?.handle === 'compound' ? { id: drag.id, top: true } : hovered ? null : hoveredWall;
  const shown = drag?.handle === 'compound' ? null : drag ?? hovered;
  const block = shown && massing.blocks.find(({ id }) => id === shown.id);
  const describe = shownWall ? `${shownWall.id}: wall ${wallHeights.get(shownWall.id)} high`
    : block && `${block.id}: wall ${heads.get(block.id)}` +
    (block.roof.kind === 'flat' ? ', flat roof' : `, roof rise ${block.roof.rise}`);

  return (
    <Box px={4} pb={4}>
      <ButtonGroup size="xs" isAttached variant="outline" mb={2}>
        <Button isActive={view === 'front'} title="Seen from the south" onClick={() => setView('front')}>Front</Button>
        <Button isActive={view === 'side'} title="Seen from the east" onClick={() => setView('side')}>Side</Button>
      </ButtonGroup>
      <Box as="span" display="inline-block"
        cursor={drag || hovered?.handle || shownWall?.top ? 'ns-resize' : hovered || shownWall ? 'pointer' : 'default'}>
        <canvas
          ref={ref}
          aria-label="Building elevation"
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
      <Text fontSize="xs" color="editorMutedText" mt={2} minH={4}>{describe}</Text>
    </Box>
  );
}

function line(context: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}
