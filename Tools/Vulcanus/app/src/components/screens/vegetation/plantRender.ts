import * as THREE from 'three';
import { gameCamera } from '../building/ArchitecturePreview';
import type { GameLight } from '../../../lib/gameLight';

export function plantScene(model: THREE.Group, light: GameLight) {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight('#fff1c8', 2.0);
  sun.position.set(-light.shadeEast, 1, light.shadeNorth);
  scene.add(model, sun, new THREE.HemisphereLight('#fff7e5', light.awayTint, 1.25));
  return scene;
}

export function renderPlant(canvas: HTMLCanvasElement, scene: THREE.Scene, model: THREE.Group, tileSize: number) {
  const { camera, width, height } = gameCamera({ model }, tileSize);
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
  try {
    renderer.setSize(width, height);
    renderer.render(scene, camera);
    const context = canvas.getContext('2d')!;
    canvas.width = width;
    canvas.height = height;
    context.drawImage(renderer.domElement, 0, 0);
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

export function cropPlant(canvas: HTMLCanvasElement, tileSize: number) {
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
  const spriteWidth = right - left + 1;
  const spriteHeight = bottom - top + 1;
  if (spriteWidth > tileSize) throw new Error(`The plant is ${spriteWidth} px wide. A one-tile plant fits ${tileSize} px.`);
  const sheet = document.createElement('canvas');
  sheet.width = tileSize;
  sheet.height = Math.ceil(spriteHeight / tileSize) * tileSize;
  sheet.getContext('2d')!.drawImage(canvas, left, top, spriteWidth, spriteHeight,
    Math.floor((tileSize - spriteWidth) / 2), sheet.height - spriteHeight, spriteWidth, spriteHeight);
  return sheet;
}
