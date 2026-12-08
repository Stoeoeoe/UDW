import * as THREE from 'three';
import type { Building } from '../../../types/building';
import { assembleInteriorCutaway, type ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { buildGrid } from '../../../lib/buildings/grid';
import { floorPlan } from '../../../lib/buildings/plan';
import { buildingColorFilter } from '../../../lib/buildings/buildingArt';
import {
  floorBase,
  INTERIOR_CUT_HEIGHT,
  interiorFloorId,
  wallPivot,
  type BakedImage,
  type InteriorFrame,
  type Pixels,
} from '../../../lib/buildings/interiorBake';
import { gameCameraUvs, loadArchitectureScene } from './ArchitecturePreview';

type Scene = NonNullable<Awaited<ReturnType<typeof loadArchitectureScene>>>;

/**
 * Draws the visible parts of the scene through the game camera onto the map's frame: the floor's ground at `base`
 * lands on the plan's rows below the frame's margin, one tile per `tileSize` pixels.
 */
function drawFrame({ scene, model, appearance }: Scene, frame: InteriorFrame, base: number, tileSize: number): Pixels {
  const width = frame.width * tileSize;
  const height = frame.height * tileSize;
  const camera = new THREE.OrthographicCamera(-frame.width / 2, frame.width / 2, frame.height / 2, -frame.height / 2, 0, 200);
  // The game view: screen up is height minus southing. The plan's south edge sits on the frame's bottom, and the
  // frame's top `margin` rows lie north of the plan for the north walls to rise into.
  const focusX = frame.width / 2;
  const focusY = base + frame.height / 2;
  camera.matrixWorldInverse.set(1, 0, 0, -focusX, 0, 1, -1, -focusY, 0, 1, 1, -100, 0, 0, 0, 1);
  camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
  camera.matrixWorldAutoUpdate = false;
  const renderer = new THREE.WebGLRenderer({ alpha: true });
  try {
    const restoreUvs = gameCameraUvs(model);
    try {
      renderer.setSize(width, height);
      renderer.render(scene, camera);
    } finally {
      for (const part of model.children) (part as THREE.Mesh).geometry.dispose();
      restoreUvs();
    }
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    context.filter = buildingColorFilter(appearance.grade);
    context.drawImage(renderer.domElement, 0, 0);
    return context.getImageData(0, 0, width, height);
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** Each floor's cutaway through the game camera, as its floor layer and its walls layer. */
export async function renderInteriorFloors(
  building: Building,
  kit: ArchitectureKit,
  frame: InteriorFrame,
  tileSize: number,
): Promise<BakedImage[]> {
  const images: BakedImage[] = [];
  for (const [index] of building.floors.entries()) {
    const pieces = assembleInteriorCutaway(building, kit, index, INTERIOR_CUT_HEIGHT);
    const scene = await loadArchitectureScene(kit, pieces, undefined, () => true);
    if (!scene) throw new Error('The interior could not be drawn.');
    try {
      const floor = interiorFloorId(index);
      const base = floorBase(building, kit, index);
      const show = (slabs: boolean) => {
        for (const part of scene.model.children) part.visible = (part.userData.pieceId === 'floor_slab') === slabs;
      };
      show(true);
      images.push({ floor, part: 'floor', image: drawFrame(scene, frame, base, tileSize) });
      show(false);
      const grid = buildGrid(floorPlan(building, index));
      images.push({
        floor,
        part: 'walls',
        image: drawFrame(scene, frame, base, tileSize),
        pivot: (column, row) => wallPivot(grid, frame, column, row),
      });
    } finally {
      scene.dispose();
    }
  }
  return images;
}
