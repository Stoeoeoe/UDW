import { Container, Graphics } from 'pixi.js';
import type { Building } from '../../../types/building';
import type { BuildingInstance, Layer } from '../../../types/schema';
import { entranceColumn, entranceRow, footprintCells } from '../../../lib/buildings/mapPlacement';
import { wallDirections } from '../../../lib/buildings/grid';
import { useEditorStore } from '../../../store/useEditorStore';

const SELECTION_COLOR = 0xffffff;
const DOOR_COLOR = 0xfacc15;
const REFUSED_COLOR = 0xef4444;
const FOOTPRINT_COLOR = 0x94a3b8;

function footprint(
  building: Building,
  origin: Pick<BuildingInstance, 'x' | 'y'>,
  tileSize: number,
  color: number,
  showEntrance: boolean,
) {
  const view = new Graphics();
  view.position.set(origin.x * tileSize, origin.y * tileSize);
  const cells = footprintCells(building);
  const occupied = new Set(cells.map(({ x, y }) => `${x},${y}`));
  for (const { x, y } of cells) {
    for (const { dx, dy } of wallDirections) {
      if (occupied.has(`${x + dx},${y + dy}`)) continue;
      const left = x + (dx > 0 ? 1 : 0);
      const top = y + (dy > 0 ? 1 : 0);
      view.moveTo(left * tileSize, top * tileSize)
        .lineTo((left + Math.abs(dy)) * tileSize, (top + Math.abs(dx)) * tileSize);
    }
  }
  view.stroke({ width: 2, color, alpha: 0.95 });
  const column = entranceColumn(building);
  if (showEntrance && column !== undefined)
    view
      .rect(column * tileSize, entranceRow(building) * tileSize, tileSize, tileSize)
      .stroke({ width: 2, color: DOOR_COLOR, alpha: 0.95 });
  return view;
}

export function buildingLayerView(
  layer: Layer,
  selectedInstanceId: string | null,
  tileSize: number,
) {
  const { buildings } = useEditorStore.getState();
  const placed = (layer.buildings ?? []).flatMap((instance) => {
    const building = buildings.find((entry) => entry.id === instance.buildingId);
    return building
      ? [{ instance, building, bottom: instance.y + entranceRow(building) + 1 }]
      : [];
  });
  const container = new Container();
  placed
    .sort((a, b) => a.bottom - b.bottom)
    .forEach(({ instance, building }) => {
      const selected = instance.id === selectedInstanceId;
      container.addChild(
        footprint(
          building,
          instance,
          tileSize,
          selected ? SELECTION_COLOR : FOOTPRINT_COLOR,
          selected,
        ),
      );
    });
  return container;
}

export function buildingGhost(
  building: Building,
  origin: Pick<BuildingInstance, 'x' | 'y'>,
  refused: boolean,
  tileSize: number,
) {
  const view = footprint(
    building,
    origin,
    tileSize,
    refused ? REFUSED_COLOR : FOOTPRINT_COLOR,
    true,
  );
  view.alpha = refused ? 0.35 : 0.7;
  return view;
}
