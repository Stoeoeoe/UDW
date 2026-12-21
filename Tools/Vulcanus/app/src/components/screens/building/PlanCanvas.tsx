import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import type { Building } from '../../../types/building';
import { buildGrid, draggedRectangle, footprintEdges, innerWallCells, insideArea, isOpenAir, isWall, subtractArea } from '../../../lib/buildings/grid';
import { findRegions, roomsByRegion } from '../../../lib/buildings/rooms';
import { courtyardProblem, floorPlan, insideCourtyard, withFloor } from '../../../lib/buildings/plan';
import { blockedStairCells, stairFlight, stairLanding } from '../../../lib/buildings/stairs';
import type { PlanIssue } from '../../../lib/buildings/validate';
import {
  addOpening,
  addWall,
  eraseWall,
  openingRefusal,
  planAtOrigin,
  reconcile,
  wallLine,
} from '../../../lib/buildings/edit';
import {
  BUILDING_PLAN_DOOR_HEX,
  BUILDING_PLAN_FLOOR_HEX,
  BUILDING_PLAN_GHOST_HEX,
  BUILDING_PLAN_GRID_HEX,
  BUILDING_PLAN_LABEL_HEX,
  BUILDING_PLAN_PROBLEM_HEX,
  BUILDING_PLAN_SELECTION_HEX,
  BUILDING_PLAN_WALL_HEX,
  BUILDING_PLAN_WINDOW_HEX,
  BUILDING_PLAN_AREA_HEX,
} from '../../../lib/editorColors';

export type PlanTool = 'select' | 'wall' | 'erase' | 'door' | 'window' | 'stairs' | 'courtyard' |
  'footprint' | 'cut-footprint' | 'area';

/** A room, opening or tagged area of the plan, or an item of the massing. */
export type PlanSelection =
  | { kind: 'room' | 'opening' | 'area' | 'block' | 'hole' | 'window' | 'door' | 'wall' | 'feature' | 'facade-window-rule'; id: string }
  | { kind: 'entrance' }
  | { kind: 'stairs' }
  | null;

type Cell = { x: number; y: number };

/** What the select tool can drag on the plan. */
type Movable = { kind: 'opening' | 'area'; id: string } | { kind: 'stairs' };
const isMovable = (item: NonNullable<PlanSelection>): item is Movable =>
  item.kind === 'opening' || item.kind === 'area' || item.kind === 'stairs';
const sameItem = (item: NonNullable<PlanSelection>, other: PlanSelection) =>
  !!other && item.kind === other.kind && (!('id' in item) || ('id' in other && item.id === other.id));

/** Empty tiles round the plan, to paint the footprint into. */
export const PLAN_MARGIN = 3;

/** An object the rooms are furnished with, drawn from its tileset's sheet with its top-left at `x`, `y` in tiles. */
export interface PlanFurniture {
  sprite: HTMLImageElement;
  columns: number;
  tiles: { x: number; y: number; tileIndex: number }[];
  x: number;
  y: number;
}

/**
 * One floor's plan, drawn as its interior will look (or as a schematic until the kit is read), with what the inside
 * cannot show on top: room names, doors, windows, stairs, the selection, problems and the active
 * tool's ghost.
 */
export function PlanCanvas({
  building,
  floor,
  issues,
  tool,
  scale,
  selection,
  defaultFloor,
  furniture = [],
  onChange,
  onSelect,
}: {
  building: Building;
  floor: number;
  issues: PlanIssue[];
  tool: PlanTool;
  scale: number;
  selection: PlanSelection;
  defaultFloor: string;
  /** In drawing order. */
  furniture?: PlanFurniture[];
  onChange: (building: Building) => void;
  onSelect: (selection: PlanSelection) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const courtStart = useRef<Cell | null>(null);
  /** What a press with the select tool is dragging, from where, and whether it was selected before the press. */
  const moving = useRef<{ target: Movable; from: Cell; wasSelected: boolean } | null>(null);
  const [hover, setHover] = useState<Cell | null>(null);
  const [dragStart, setDragStart] = useState<Cell | null>(null);
  const plan = useMemo(() => floorPlan(building, floor), [building, floor]);
  const grid = useMemo(() => buildGrid(plan), [plan]);
  const ground = floor === 0;
  const top = floor === building.floors.length - 1;
  const stairsDown = floor > 0 ? building.floors[floor - 1].stairsUp : undefined;
  const shaft = useMemo(() => (stairsDown ? stairFlight(buildGrid(floorPlan(building, floor - 1)), stairsDown).run : []),
    [building, floor, stairsDown]);
  const changePlan = (next: typeof plan) => onChange(withFloor(building, floor, next));
  const regions = useMemo(() => findRegions(grid), [grid]);
  const tile = 16 * scale;
  const southWall = ({ x, y }: Cell) => plan.footprint ? footprintEdges(grid, x, y).some(({ side }) => side === 'south') : y === grid.depth - 1;
  const entrance =
    ground && plan.openings.find((entry) => entry.kind === 'door' && southWall(entry));
  const refusalAt = (kind: 'door' | 'window', cell: Cell) =>
    openingRefusal(plan, kind, cell.x, cell.y, ground);

  const drawFootprint = tool === 'footprint' || tool === 'cut-footprint';
  const area = (tool === 'courtyard' || tool === 'area' || drawFootprint) && hover && dragStart
    ? draggedRectangle(dragStart, hover) : undefined;
  const courtRefusal = (open: ReturnType<typeof draggedRectangle>) => {
    if (!ground) return 'Draw courtyards on the ground floor.';
    const issue = courtyardProblem(plan, open);
    if (issue) return issue;
    if (building.floors.some((level, index) =>
      level.innerWalls.some((run) => innerWallCells(run).some(({ x, y }) => insideCourtyard(open, x, y))) ||
      (level.stairsUp && stairFlight(buildGrid(floorPlan(building, index)), level.stairsUp).run
        .some(({ x, y }) => insideCourtyard(open, x, y)))))
      return 'Move the walls or stairs out of the courtyard first.';
  };
  const covers = (item: Movable, { x, y }: Cell) => {
    if (item.kind === 'stairs') return !!plan.stairsUp && stairFlight(grid, plan.stairsUp).run.some((cell) => cell.x === x && cell.y === y);
    if (item.kind === 'area') return plan.areas?.some((entry) => entry.id === item.id && insideArea(entry, x, y)) ?? false;
    return plan.openings.some((entry) => entry.id === item.id && entry.x === x && entry.y === y);
  };
  /** Where a dragged item lands when moved from `from` to `to`, the plan with it there, and why it may not go there. */
  const moved = ({ target, from }: { target: Movable; from: Cell }, to: Cell) => {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    if (target.kind === 'stairs') {
      const at = { x: plan.stairsUp!.x + dx, y: plan.stairsUp!.y + dy };
      return { cells: stairFlight(grid, at).run, next: { ...plan, stairsUp: at }, refusal: stairsRefusal(at) };
    }
    if (target.kind === 'area') {
      const tagged = plan.areas!.find(({ id }) => id === target.id)!;
      const at = { ...tagged, x: tagged.x + dx, y: tagged.y + dy };
      const inside = at.x >= 0 && at.y >= 0 && at.x + at.width <= grid.width && at.y + at.depth <= grid.depth;
      return {
        cells: Array.from({ length: at.width * at.depth }, (_, i) => ({ x: at.x + i % at.width, y: at.y + Math.floor(i / at.width) })),
        next: { ...plan, areas: plan.areas!.map((entry) => (entry === tagged ? at : entry)) },
        refusal: inside ? null : 'Keep the area inside the plan.',
      };
    }
    const opening = plan.openings.find(({ id }) => id === target.id)!;
    const at = { x: opening.x + dx, y: opening.y + dy };
    const others = { ...plan, openings: plan.openings.filter((entry) => entry !== opening) };
    const outerSouth = opening.kind === 'door' && ground && southWall(at) && isWall(grid, at.x, at.y);
    return {
      cells: [at],
      next: { ...plan, openings: plan.openings.map((entry) => (entry === opening ? { ...entry, ...at } : entry)) },
      refusal: openingRefusal(others, opening.kind, at.x, at.y, ground) ??
        (opening === entrance && !outerSouth ? 'The entrance stays in the south wall.' :
          opening !== entrance && entrance && outerSouth ? 'The south wall already has the entrance.' : null),
    };
  };
  const move = moving.current && dragStart && hover && (hover.x !== dragStart.x || hover.y !== dragStart.y)
    ? moved(moving.current, hover) : undefined;
  const ghost: Cell[] = move ? move.cells :
    area ? Array.from({ length: area.width * area.depth }, (_, i) => ({
      x: area.x + i % area.width, y: area.y + Math.floor(i / area.width),
    })) :
    (tool === 'wall' || tool === 'erase') && hover
      ? wallLine(plan, dragStart ?? hover, hover)
      : hover && tool !== 'select'
        ? tool === 'stairs'
          ? stairFlight(grid, hover).run
          : [hover]
        : [];
  const refusal = move ? move.refusal : !hover
    ? null
    : area && tool === 'courtyard' ? courtRefusal(area) : tool === 'door' || tool === 'window'
      ? refusalAt(tool, hover)
      : tool === 'stairs'
        ? stairsRefusal(hover)
        : null;


  function stairsRefusal(cell: Cell): string | null {
    if (top) return 'The top floor has no stairs up; add a floor above first.';
    const upper = buildGrid(floorPlan(building, floor + 1));
    const blocked = blockedStairCells(grid, upper, cell, shaft);
    if (blocked.lower.length) return 'The stairs need clear floor cells, with floor south of their start.';
    if (blocked.upper.length) return 'Upstairs, keep the stair opening clear, with a floor cell north, west or east of its top.';
    return null;
  }

  useEffect(() => {
    const context = ref.current!.getContext('2d')!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    // Plan cells from the origin, inside the margin.
    context.translate(PLAN_MARGIN * tile, PLAN_MARGIN * tile);
    for (let y = 0; y < grid.depth; y++)
      for (let x = 0; x < grid.width; x++) {
        if (isOpenAir(grid, x, y)) continue;
        context.fillStyle = isWall(grid, x, y) ? BUILDING_PLAN_WALL_HEX : BUILDING_PLAN_FLOOR_HEX;
        context.fillRect(x * tile, y * tile, tile, tile);
      }

    context.imageSmoothingEnabled = false;
    for (const { sprite, columns, tiles, x, y } of furniture)
      for (const piece of tiles)
        context.drawImage(sprite, (piece.tileIndex % columns) * 16, Math.floor(piece.tileIndex / columns) * 16, 16, 16,
          Math.round((x + piece.x) * 16) * scale, Math.round((y + piece.y) * 16) * scale, tile, tile);

    context.strokeStyle = BUILDING_PLAN_GRID_HEX;
    context.lineWidth = 1;
    const [first, lastX, lastY] = [-PLAN_MARGIN, grid.width + PLAN_MARGIN, grid.depth + PLAN_MARGIN];
    for (let x = first; x <= lastX; x++)
      line(context, x * tile + 0.5, first * tile, x * tile + 0.5, lastY * tile);
    for (let y = first; y <= lastY; y++)
      line(context, first * tile, y * tile + 0.5, lastX * tile, y * tile + 0.5);

    const outline = (cells: Cell[], color: string, width = 2) => {
      context.strokeStyle = color;
      context.lineWidth = width;
      for (const { x, y } of cells)
        context.strokeRect(x * tile + width / 2, y * tile + width / 2, tile - width, tile - width);
    };
    for (const opening of plan.openings)
      outline(
        [opening],
        opening.kind === 'door' ? BUILDING_PLAN_DOOR_HEX : BUILDING_PLAN_WINDOW_HEX,
      );
    if (plan.stairsUp) outline(stairFlight(grid, plan.stairsUp).run, BUILDING_PLAN_LABEL_HEX);
    if (stairsDown) {
      outline(shaft, BUILDING_PLAN_LABEL_HEX);
      const landing = stairLanding(grid, shaft);
      if (landing) outline([landing.cell], BUILDING_PLAN_DOOR_HEX);
    }
    for (const issue of issues)
      if (issue.floor === floor) outline(issue.cells, BUILDING_PLAN_PROBLEM_HEX);

    const { roomsIn } = roomsByRegion(plan, regions);
    context.font = `${Math.max(10, 4 * scale)}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    regions.regions.forEach((region, index) => {
      const room = roomsIn[index][0];
      if (!room) return;
      const centerX = (region.left + region.right + 1) / 2;
      const centerY = (region.top + region.bottom + 1) / 2;
      const overCourt = isOpenAir(grid, Math.floor(centerX), Math.floor(centerY));
      const cx = (overCourt ? room.at.x + 0.5 : centerX) * tile;
      const cy = (overCourt ? room.at.y + 0.5 : centerY) * tile;
      context.lineWidth = 3;
      context.strokeStyle = BUILDING_PLAN_WALL_HEX;
      context.strokeText(room.name, cx, cy);
      context.fillStyle = BUILDING_PLAN_LABEL_HEX;
      context.fillText(room.name, cx, cy);
      if (selection?.kind === 'room' && selection.id === room.id)
        outline(region.cells, BUILDING_PLAN_SELECTION_HEX, 3);
    });
    if (selection?.kind === 'stairs' && plan.stairsUp)
      outline(stairFlight(grid, plan.stairsUp).run, BUILDING_PLAN_SELECTION_HEX, 3);
    if (selection?.kind === 'opening') {
      const opening = plan.openings.find((entry) => entry.id === selection.id);
      if (opening) outline([opening], BUILDING_PLAN_SELECTION_HEX, 3);
    }
    // Tagged areas: a dashed frame with their tags in its top-left corner.
    context.textAlign = 'left';
    context.textBaseline = 'top';
    for (const tagged of plan.areas ?? []) {
      const selected = selection?.kind === 'area' && selection.id === tagged.id;
      context.strokeStyle = selected ? BUILDING_PLAN_SELECTION_HEX : BUILDING_PLAN_AREA_HEX;
      context.lineWidth = selected ? 3 : 2;
      context.setLineDash([4, 3]);
      context.strokeRect(tagged.x * tile + 2, tagged.y * tile + 2, tagged.width * tile - 4, tagged.depth * tile - 4);
      context.setLineDash([]);
      context.fillStyle = BUILDING_PLAN_AREA_HEX;
      context.fillText(tagged.tags.join(', ') || 'no tags', tagged.x * tile + 5, tagged.y * tile + 5);
    }

    context.fillStyle = refusal ? BUILDING_PLAN_PROBLEM_HEX : BUILDING_PLAN_GHOST_HEX;
    context.globalAlpha = 0.45;
    for (const { x, y } of ghost) context.fillRect(x * tile, y * tile, tile, tile);
    context.globalAlpha = 1;
  });

  const cellAt = (event: React.PointerEvent): Cell | null => {
    const rect = ref.current!.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) / tile) - PLAN_MARGIN;
    const y = Math.floor((event.clientY - rect.top) / tile) - PLAN_MARGIN;
    // Only the footprint tools reach into the margin, where they grow the plan.
    return drawFootprint || (x >= 0 && y >= 0 && x < grid.width && y < grid.depth) ? { x, y } : null;
  };

  const changeCourtyards = (courtyards: NonNullable<Building['courtyards']>) => {
    let next: Building = { ...building, courtyards: courtyards.length ? courtyards : undefined };
    building.floors.forEach((_, index) => {
      next = withFloor(next, index, reconcile(floorPlan(next, index), defaultFloor));
    });
    onChange(next);
    onSelect(null);
  };

  const click = (cell: Cell) => {
    if (tool === 'select') {
      // Everything under the cell, top first. Clicking the same cell again selects the next one down.
      const opening = plan.openings.find((o) => o.x === cell.x && o.y === cell.y);
      const stairs = plan.stairsUp && stairFlight(grid, plan.stairsUp).run.some(({ x, y }) => x === cell.x && y === cell.y);
      const areas = [...plan.areas ?? []].reverse().filter((entry) => insideArea(entry, cell.x, cell.y));
      const region = regions.regionAt[cell.y][cell.x] ?? -1;
      const room = region >= 0 ? roomsByRegion(plan, regions).roomsIn[region][0] : undefined;
      const under: NonNullable<PlanSelection>[] = [
        ...opening ? [{ kind: 'opening' as const, id: opening.id }] : [],
        ...stairs ? [{ kind: 'stairs' as const }] : [],
        ...areas.map(({ id }) => ({ kind: 'area' as const, id })),
        ...room ? [{ kind: 'room' as const, id: room.id }] : [],
      ];
      const current = under.findIndex((entry) => sameItem(entry, selection));
      const next = under[(current + 1) % under.length] ?? null;
      onSelect(next);
      return next;
    }
    if (tool === 'door' || tool === 'window') {
      if (refusalAt(tool, cell)) return;
      if (tool === 'door' && southWall(cell) && entrance) {
        changePlan({
          ...plan,
          openings: plan.openings.map((entry) =>
            entry === entrance ? { ...entry, ...cell } : entry,
          ),
        });
        onSelect({ kind: 'opening', id: entrance.id });
        return;
      }
      const next = addOpening(plan, tool, cell.x, cell.y);
      changePlan(next);
      onSelect({ kind: 'opening', id: next.openings[next.openings.length - 1].id });
    }
    if (tool === 'stairs' && !stairsRefusal(cell)) changePlan({ ...plan, stairsUp: cell });
  };

  return (
    <Box p={4}>
      <canvas
        ref={ref}
        aria-label="Building plan"
        width={(grid.width + 2 * PLAN_MARGIN) * tile}
        height={(grid.depth + 2 * PLAN_MARGIN) * tile}
        onPointerMove={(event) => setHover(cellAt(event))}
        onPointerLeave={() => {
          setHover(null);
          setDragStart(null);
          moving.current = null;
          courtStart.current = null;
        }}
        onPointerDown={(event) => {
          const cell = cellAt(event);
          if (!cell) return;
          if (tool === 'courtyard') {
            courtStart.current = cell;
            setDragStart(cell);
          } else if (tool === 'wall' || tool === 'erase' || tool === 'area' || drawFootprint) setDragStart(cell);
          else if (tool === 'select') {
            // A press on the selected item keeps it, to drag it; a press elsewhere selects what is there first.
            const under = selection && isMovable(selection) && covers(selection, cell) ? selection : undefined;
            const target = under ?? click(cell);
            moving.current = target && isMovable(target) ? { target, from: cell, wasSelected: !!under } : null;
            setDragStart(cell);
          } else click(cell);
        }}
        onPointerUp={(event) => {
          const cell = cellAt(event);
          const start = tool === 'courtyard' ? courtStart.current : dragStart;
          courtStart.current = null;
          const press = moving.current;
          moving.current = null;
          if (!start || !cell) return setDragStart(null);
          setDragStart(null);
          if (tool === 'select') {
            if (!press) return;
            if (cell.x === start.x && cell.y === start.y) {
              // A click on the item already selected selects the next one under it.
              if (press.wasSelected) click(cell);
              return;
            }
            const { next, refusal: refused } = moved(press, cell);
            if (!refused) changePlan(next);
            return;
          }
          if (drawFootprint) {
            const drawn = draggedRectangle(start, cell);
            const current = plan.footprint ?? [{ x: 0, y: 0, width: plan.width, depth: plan.depth }];
            const footprint = tool === 'footprint' ? [...current.flatMap((area) => subtractArea(area, drawn)), drawn] :
              current.flatMap((area) => subtractArea(area, drawn));
            if (!footprint.length) return;
            // Resize the plan to the new footprint first, so rooms are found in the area painted outside it.
            const painted = planAtOrigin(withFloor(building, floor, { ...plan, footprint }));
            const shifted = floorPlan(painted, floor);
            onChange(withFloor(painted, floor, { ...reconcile(shifted, defaultFloor), openings: shifted.openings }));
            return;
          }
          if (tool === 'area') {
            // A click on an area selects it; a drag draws a new one.
            const areas = plan.areas ?? [];
            const clicked = cell.x === start.x && cell.y === start.y &&
              [...areas].reverse().find(({ x, y, width, depth }) =>
                cell.x >= x && cell.x < x + width && cell.y >= y && cell.y < y + depth);
            if (clicked) return onSelect({ kind: 'area', id: clicked.id });
            const ids = areas.map(({ id }) => id);
            let n = 1;
            while (ids.includes(`area-${n}`)) n++;
            const id = `area-${n}`;
            changePlan({ ...plan, areas: [...areas, { id, ...draggedRectangle(start, cell), tags: [] }] });
            onSelect({ kind: 'area', id });
            return;
          }
          if (tool === 'courtyard') {
            if (!ground) return;
            const courtyards = building.courtyards ?? [];
            const existing = courtyards.find((entry) => insideCourtyard(entry, cell.x, cell.y));
            if (existing && cell.x === start.x && cell.y === start.y) {
              changeCourtyards(courtyards.filter((entry) => entry !== existing));
            } else {
              const open = draggedRectangle(start, cell);
              if (!courtRefusal(open)) changeCourtyards([...courtyards, open]);
            }
            return;
          }
          const cells = wallLine(plan, start, cell);
          changePlan(
            tool === 'wall'
              ? addWall(plan, cells, defaultFloor)
              : eraseWall(plan, cells, defaultFloor),
          );
        }}
      />
      <Text fontSize="xs" color="editorMutedText" mt={2} minH={4}>
        {refusal}
      </Text>
    </Box>
  );
}

function line(context: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}
