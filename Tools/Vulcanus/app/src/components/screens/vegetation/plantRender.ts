import * as THREE from 'three';
import { gameCamera } from '../building/ArchitecturePreview';
import type { GameLight } from '../../../lib/gameLight';
import { isPlantVolume, type Plant, type PlantElement } from '../../../lib/plants';

export function showPlantCutter(scene: THREE.Scene, plant: Plant, elements: PlantElement[], selection: string | null, modelScale: number) {
  if (plant.nodes.find(node => node.id === selection)?.kind !== 'difference') return;
  const wire = plant.edges.find(edge => edge.to === selection && edge.input === 'Cutter');
  const source = plant.nodes.find(node => node.id === wire?.from);
  if (source?.kind !== 'volume') return;
  const element = elements.find(entry => entry.id === source.element);
  if (!element || !isPlantVolume(element)) return;
  const [width, height, depth] = element.size;
  let solid: THREE.BufferGeometry;
  if (element.kind === 'wedge') {
    const outline = new THREE.Shape();
    outline.moveTo(0, -height / 2);
    outline.lineTo(width / 2, height / 2);
    outline.lineTo(-width / 2, height / 2);
    outline.closePath();
    solid = new THREE.ExtrudeGeometry(outline, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
  } else if (element.kind === 'box') {
    solid = new THREE.BoxGeometry(width, height, depth);
  } else {
    solid = new THREE.SphereGeometry(0.5, 12, 8).scale(width, height, depth);
  }
  const edges = new THREE.EdgesGeometry(solid, 1);
  solid.dispose();
  const material = new THREE.LineBasicMaterial({ color: '#ffc46d', depthTest: false });
  const cutter = new THREE.LineSegments(edges, material);
  cutter.position.set(...source.center).multiplyScalar(modelScale);
  cutter.scale.setScalar(modelScale);
  cutter.renderOrder = 1;
  scene.add(cutter);
  return () => {
    scene.remove(cutter);
    edges.dispose();
    material.dispose();
  };
}

/** Scale uniformly in the game camera's X, Y-Z projection, leaving native pixels for ink and ground contact. */
function fitPlantSprite(model: THREE.Group, tileSize: number, size: NonNullable<Plant['spriteSize']>) {
  if (size.width > tileSize) throw new Error(`A plant sprite can be at most ${tileSize} px wide.`);
  model.updateWorldMatrix(true, true);
  const bounds = new THREE.Box2();
  const world = new THREE.Vector3();
  const projected = new THREE.Vector2();
  model.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    const vertices = part.geometry.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      world.fromBufferAttribute(vertices, i).applyMatrix4(part.matrixWorld);
      bounds.expandByPoint(projected.set(world.x, world.y - world.z));
    }
  });
  const extent = bounds.getSize(new THREE.Vector2());
  const margin = Math.min(size.height - 1, 1 + Math.ceil(size.width * 0.13));
  model.scale.multiplyScalar(Math.min((size.width - 1) / extent.x, (size.height - margin) / extent.y) / tileSize);
}

export function plantScene(model: THREE.Group, light: GameLight, tileSize: number, size?: Plant['spriteSize']) {
  if (size) fitPlantSprite(model, tileSize, size);
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight('#fff1c8', 2.4);
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
  sun.target.position.copy(center);
  sun.position.set(-light.shadeEast, 1, light.shadeNorth).setLength(2 * radius).add(center);
  Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: radius, far: radius * 3 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.006;
  sun.castShadow = true;
  model.traverse(part => {
    if (part instanceof THREE.Mesh) part.castShadow = part.receiveShadow = true;
  });
  scene.add(model, sun, sun.target, new THREE.HemisphereLight('#fff7e5', light.awayTint, 0.85));
  return { scene, model, sun, light };
}

export function renderPlant(canvas: HTMLCanvasElement, { scene, model, sun, light }: ReturnType<typeof plantScene>, tileSize: number) {
  const { camera, focus, width, height } = gameCamera({ model }, tileSize);
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
  try {
    // Leaves shadow each other in the game camera, where individual leaves read as clusters of a few pixels.
    renderer.shadowMap.enabled = true;
    renderer.setSize(width, height);
    renderer.render(scene, camera);
    const context = canvas.getContext('2d')!;
    canvas.width = width;
    canvas.height = height;
    context.drawImage(renderer.domElement, 0, 0);
    const bounds = new THREE.Box3().setFromObject(model);
    const pixels = context.getImageData(0, 0, width, height);
    finishPlantPixels(pixels,
      width / 2 - focus.x * tileSize, height / 2 + focus.y * tileSize,
      bounds.getSize(new THREE.Vector3()).x * tileSize, light);
    context.putImageData(pixels, 0, 0);
  } finally {
    sun.shadow.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

function finishPlantPixels({ data, width, height }: ImageData, rootX: number, rootY: number, plantWidth: number, light: GameLight) {
  const solid = (i: number) => data[i + 3] === 255;
  const shade = new THREE.Color(light.shadowTint).getRGB(new THREE.Color(), THREE.SRGBColorSpace);
  for (let x = 0; x < width; x++) {
    for (let y = 1; y < height; y++) {
      const i = 4 * (y * width + x);
      if (!solid(i)) continue;
      // Follow the canopy's top edge one art pixel above the first solid pixel in each column.
      const ink = i - 4 * width;
      data[ink] = Math.floor(data[i] * 0.19);
      data[ink + 1] = Math.floor(data[i + 1] * 0.27);
      data[ink + 2] = Math.floor(data[i + 2] * 0.24);
      data[ink + 3] = 255;
      break;
    }
  }

  // Discrete ground-shadow bands hug the stem at its projected foot, with a short tail away from the sun.
  const radiusX = plantWidth * 0.37;
  const radiusY = plantWidth * 0.13;
  const shadowX = rootX + light.shadowEast * radiusX * 0.35;
  const shadowY = rootY - light.shadowNorth * radiusY * 0.55;
  for (let y = Math.floor(shadowY - radiusY); y < shadowY + radiusY; y++) {
    for (let x = Math.floor(shadowX - radiusX); x < shadowX + radiusX; x++) {
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const i = 4 * (y * width + x);
      if (data[i + 3]) continue;
      const distance = ((x + 0.5 - shadowX) / radiusX) ** 2 + ((y + 0.5 - shadowY) / radiusY) ** 2;
      if (distance > 1) continue;
      data[i] = 35 * shade.r;
      data[i + 1] = 40 * shade.g;
      data[i + 2] = 30 * shade.b;
      data[i + 3] = distance < 0.40 ? 144 : 78;
    }
  }
}

export function plantPixelBounds(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3]) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
  if (right < left) throw new Error('The plant has no visible pixels.');
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

export function cropPlant(canvas: HTMLCanvasElement, tileSize: number, target?: Plant['spriteSize']) {
  const { left, top, width, height } = plantPixelBounds(canvas);
  if (width > tileSize) throw new Error(`The plant is ${width} px wide. A one-tile plant fits ${tileSize} px.`);
  if (target && (width > target.width || height > target.height))
    throw new Error(`The ${width} × ${height} px plant exceeds its ${target.width} × ${target.height} px frame.`);
  const sheet = document.createElement('canvas');
  sheet.width = tileSize;
  sheet.height = Math.ceil((target?.height ?? height) / tileSize) * tileSize;
  sheet.getContext('2d')!.drawImage(canvas, left, top, width, height,
    Math.floor((tileSize - width) / 2), sheet.height - height, width, height);
  return sheet;
}
