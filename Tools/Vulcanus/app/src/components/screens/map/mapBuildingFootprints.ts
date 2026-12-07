import { Container, Graphics } from 'pixi.js';
import type { Building } from '../../../types/building';
import type { BuildingInstance, Layer } from '../../../types/schema';
import { compactWing, entranceColumn, exteriorFootprint } from '../../../lib/buildings/mapPlacement';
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
  const { width, depth } = exteriorFootprint(building);
  const wing = compactWing(building);
  view.position.set(origin.x * tileSize, origin.y * tileSize);
  if (wing) {
    view.poly([
      0, 0, width, 0, width, wing.y, width + wing.width, wing.y,
      width + wing.width, wing.y + wing.depth, width, wing.y + wing.depth,
      width, depth, 0, depth,
    ].map((coordinate) => coordinate * tileSize));
  } else {
    view.rect(0, 0, width * tileSize, depth * tileSize);
  }
  view.stroke({ width: 2, color, alpha: 0.95 });
  const column = entranceColumn(building);
  if (showEntrance && column !== undefined)
    view
      .rect(column * tileSize, (depth - 1) * tileSize, tileSize, tileSize)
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
      ? [{ instance, building, bottom: instance.y + exteriorFootprint(building).depth }]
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
