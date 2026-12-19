import * as THREE from 'three';
import type { Building } from '../../../types/building';
import { assembleInteriorCutaway, exteriorSide, stairOpening, type ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { buildGrid } from '../../../lib/buildings/grid';
import { floorPlan } from '../../../lib/buildings/plan';
import { buildingColorFilter } from '../../../lib/buildings/buildingArt';
import {
  floorBase,
  INTERIOR_CUT_HEIGHT,
  interiorFloorId,
  wallPivot,
  overVoid,
  withOuterBound,
  wallTops,
  withDaylightWindows,
  withDoorNotches,
  withInnerDoorways,
  withoutSouthFaces,
  withSideWallTops,
  withStairwell,
  withStairEdges,
  withStairsShown,
  withWallBorder,
  withWallOutline,
  withWallShadows,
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
function drawFrame(
  { scene, model, appearance }: Scene, frame: InteriorFrame, base: number, tileSize: number, graded = true,
): Pixels {
  const width = frame.width * tileSize;
  const height = frame.height * tileSize;
  const camera = new THREE.OrthographicCamera(-frame.width / 2, frame.width / 2, frame.height / 2, -frame.height / 2, 0, 200);
  // The game view: screen up is height minus southing. The plan's south edge sits the frame's `bottom` rows above its
  // bottom, and the frame's top `margin` rows lie north of the plan for the north walls to rise into.
  const focusX = frame.width / 2;
  const focusY = base + frame.height / 2 - frame.bottom;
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
    if (graded) context.filter = buildingColorFilter(appearance.grade);
    context.drawImage(renderer.domElement, 0, 0);
    return context.getImageData(0, 0, width, height);
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** The visible parts of the scene coloured by the way each surface faces, half of each normal axis plus a half. */
function drawFacing(scene: Scene, frame: InteriorFrame, base: number, tileSize: number): Pixels {
  const facing = new THREE.ShaderMaterial({
    vertexShader: `varying vec3 facing;
      void main() {
        facing = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `varying vec3 facing;
      void main() { gl_FragColor = vec4(normalize(facing) * 0.5 + 0.5, 1.0); }`,
  });
  const meshes = scene.model.children as THREE.Mesh[];
  const materials = meshes.map(({ material }) => material);
  for (const mesh of meshes) mesh.material = facing;
  try {
    return drawFrame(scene, frame, base, tileSize, false);
  } finally {
    meshes.forEach((mesh, index) => { mesh.material = materials[index]; });
    facing.dispose();
  }
}

/**
 * One floor's cutaway through the game camera, as its floor layer, shaded beside the walls and laid over black, and its
 * walls layer, both framed by the kit's outer bound where the building meets the dark, with the wall tops drawn as one
 * border round the rooms and nothing below the cut south walls.
 */
export async function renderInteriorFloor(
  building: Building,
  kit: ArchitectureKit,
  frame: InteriorFrame,
  tileSize: number,
  index: number,
): Promise<[BakedImage, BakedImage]> {
  const pieces = assembleInteriorCutaway(building, kit, index, INTERIOR_CUT_HEIGHT);
  const scene = await loadArchitectureScene(kit, pieces, undefined, () => true);
  if (!scene) throw new Error('The interior could not be drawn.');
  try {
    const floor = interiorFloorId(index);
    const base = floorBase(building, kit, index);
    const show = (shown: (id: string) => boolean) => {
      for (const part of scene.model.children) part.visible = shown(part.userData.pieceId);
    };
    const plan = floorPlan(building, index);
    const grid = buildGrid(plan);
    const { grade, shadows, interior } = kit.appearance;
    show((id) => id === 'floor_slab');
    const slabs = drawFrame(scene, frame, base, tileSize);
    show((id) => id === 'stairs_below');
    const below = drawFrame(scene, frame, base, tileSize);
    show((id) => id === 'stairs');
    const stairs = drawFrame(scene, frame, base, tileSize);
    show((id) => id !== 'floor_slab' && id !== 'stairs_below');
    const withStairs = drawFrame(scene, frame, base, tileSize);
    show((id) => id !== 'floor_slab' && id !== 'stairs_below' && id !== 'stairs');
    const bare = withSideWallTops(drawFrame(scene, frame, base, tileSize), grid, frame, tileSize);
    const drawn = withStairEdges(withStairsShown(bare, withStairs, stairs), stairs, grade.outlineColor, shadows.sidePixels);
    const [cleared, notched, notchedTops] = withDoorNotches(
      withoutSouthFaces([slabs, drawn], grid, frame, tileSize, INTERIOR_CUT_HEIGHT),
      wallTops(withSideWallTops(drawFacing(scene, frame, base, tileSize), grid, frame, tileSize)),
      grid, frame, tileSize, INTERIOR_CUT_HEIGHT);
    const doors = plan.openings.filter(({ kind }) => kind === 'door');
    const [opened, tops] = withInnerDoorways(notched, notchedTops, doors, grid, frame, tileSize);
    const windows = plan.openings.filter((opening) => opening.kind === 'window' && exteriorSide(grid, opening) === 'north');
    const upright = withDaylightWindows(opened, cleared, windows, frame, tileSize, interior.borderLineColor);
    const opening = building.floors[index - 1]?.stairsUp ? stairOpening(building, index - 1) : [];
    const well = withStairwell(cleared, upright, below, opening, frame, tileSize, grade.outlineColor);
    const grounded = withWallOutline(withWallShadows(well, upright, tileSize), upright, grade);
    const [ground, walls] = withWallBorder(...withOuterBound(grounded, upright, interior), tops, interior);
    return [
      { floor, part: 'floor', image: overVoid(ground) },
      { floor, part: 'walls', image: walls, pivot: (column, row) => wallPivot(grid, frame, column, row) },
    ];
  } finally {
    scene.dispose();
  }
}

/** Every floor's cutaway, floor by floor. */
export async function renderInteriorFloors(
  building: Building,
  kit: ArchitectureKit,
  frame: InteriorFrame,
  tileSize: number,
): Promise<BakedImage[]> {
  const images: BakedImage[] = [];
  for (const [index] of building.floors.entries())
    images.push(...await renderInteriorFloor(building, kit, frame, tileSize, index));
  return images;
}
