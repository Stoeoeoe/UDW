import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { projectGameLight } from '../src/lib/gameLight';
import { CELLS_PER_TILE } from '../src/lib/groundWeights';
import { createElevationLayer, createFlatRelief } from '../src/lib/mapElevation';
import { buildRockGeometry } from '../src/lib/rockArt';
import { rockSurface } from '../src/lib/rockSurfaces';
import { useTerrainStore } from '../src/store/useTerrainStore';
import { bakeRock } from '../src/components/screens/map/bakeRock';
import { fileSystem } from '../src/lib/fileSystem';

fileSystem.loadAsset = async (assetPath) => {
  const resp = await fetch(`/project/${assetPath}`);
  if (!resp.ok) throw new Error(`Missing asset: ${assetPath}`);
  return resp.blob();
};

const loadImage = (url) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });

const makePixelTexture = (img, repeat = false) => {
  const tex = new THREE.Texture(img);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
};

/** Render a rock/cliff type using Vulcanus's exact RockTypePreview pipeline. */
window.mcpRenderCliff = async ({ typeId, palette, project, scale = 3 }) => {
  useTerrainStore.setState({ palette });
  const WIDTH = 12;
  const HEIGHT = 9;
  const cellsWide = WIDTH * CELLS_PER_TILE;
  const cellsHigh = HEIGHT * CELLS_PER_TILE;
  const rockHeights = new Array(cellsWide * cellsHigh).fill(0);
  const masses = [
    { x: 5.5, y: 5, rx: 3.5, ry: 2.4, height: 80 },
    { x: 9, y: 3.2, rx: 1.8, ry: 1.4, height: 40 },
  ];
  for (let cy = 0; cy < cellsHigh; cy++) {
    for (let cx = 0; cx < cellsWide; cx++) {
      const x = (cx + 0.5) / CELLS_PER_TILE;
      const y = HEIGHT - (cy + 0.5) / CELLS_PER_TILE;
      for (const mass of masses) {
        const dist = Math.hypot((x - mass.x) / mass.rx, (y - mass.y) / mass.ry);
        const h = dist < 1 ? mass.height : dist < 1.3 ? (mass.height * (1.3 - dist)) / 0.3 : 0;
        rockHeights[cy * cellsWide + cx] = Math.max(rockHeights[cy * cellsWide + cx], Math.round(h));
      }
    }
  }
  const map = {
    id: 'mcp:rock-preview',
    name: 'Rock type preview',
    version: 1,
    width: WIDTH,
    height: HEIGHT,
    baseTilesetId: '',
    tilesetRefs: [],
    layers: [createElevationLayer([])],
    entities: [],
    relief: {
      ...createFlatRelief(WIDTH, HEIGHT),
      rockHeights,
      rockTypes: rockHeights.map((h) => (h ? typeId : '')),
    },
  };
  const light = projectGameLight(project);
  const rock = rockSurface(map);
  if (!rock) throw new Error(`Rock surface could not be built for "${typeId}".`);
  const geometry = buildRockGeometry(rock);
  try {
    const baked = await bakeRock(geometry, rock, light, null);
    try {
      const { data, width, height } = baked.texture.image;
      const src = document.createElement('canvas');
      src.width = width;
      src.height = height;
      src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
      const out = document.createElement('canvas');
      out.width = width * scale;
      out.height = height * scale;
      const ctx = out.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#181a1f';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(src, 0, 0, out.width, out.height);
      return { png: out.toDataURL('image/png').split(',')[1], width: out.width, height: out.height, bakeSize: [width, height] };
    } finally {
      baked.geometry.dispose();
      baked.texture.dispose();
    }
  } finally {
    geometry.dispose();
  }
};

/** Render one or more GLB pieces (a single kit part or composed feature/module). */
window.mcpRenderPieces = async ({ placements, manifestDirUrl, materialsById, orbitSun, orbitAmbient, size = 384 }) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#181a1f');
  const sun = new THREE.DirectionalLight(orbitSun?.color || '#fff0d2', orbitSun?.intensity ?? 1.8);
  sun.position.set(orbitSun?.x ?? -4, orbitSun?.y ?? 7, orbitSun?.z ?? 3);
  scene.add(sun);
  scene.add(new THREE.AmbientLight(orbitAmbient?.color || '#d8ceb8', orbitAmbient?.intensity ?? 1.1));

  const loader = new GLTFLoader();
  const group = new THREE.Group();
  const texCache = new Map();

  for (const item of placements) {
    const { entry, x = 0, y = 0, up = 0, turn = 0 } = item;
    const glbResp = await fetch(`${manifestDirUrl}/${entry.file}`);
    if (!glbResp.ok) throw new Error(`Missing GLB: ${entry.file}`);
    const gltf = await loader.parseAsync(await glbResp.arrayBuffer(), '');
    let geom = null;
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !geom) geom = obj.geometry;
    });
    if (!geom) throw new Error(`Piece ${entry.id} has no mesh.`);

    let map;
    if (entry.texture) {
      const key = `painted:${entry.texture}`;
      if (!texCache.has(key)) {
        const img = await loadImage(`${manifestDirUrl}/${entry.texture}`);
        const t = makePixelTexture(img, false);
        t.flipY = false;
        texCache.set(key, t);
      }
      map = texCache.get(key);
    } else if (entry.material && materialsById[entry.material]) {
      const matDef = materialsById[entry.material];
      const key = `mat:${entry.material}`;
      if (!texCache.has(key)) {
        const img = await loadImage(`/project/${matDef.texture}`);
        const t = makePixelTexture(img, true);
        texCache.set(key, t);
      }
      map = texCache.get(key);
    }
    const mesh = new THREE.Mesh(
      geom,
      new THREE.MeshLambertMaterial({
        map: map ?? null,
        color: map ? 0xffffff : 0xcbc2ae,
        alphaTest: entry.texture ? 0.5 : 0,
        side: THREE.DoubleSide,
      }),
    );
    mesh.position.set(x, up, y);
    if (turn) mesh.rotation.y = (turn * Math.PI) / 2;
    group.add(mesh);
  }

  scene.add(group);
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  const extent = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(extent.x, extent.y, extent.z, 0.5);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100);
  camera.position.set(center.x + maxDim * 1.15, center.y + maxDim * 0.95, center.z + maxDim * 1.65);
  camera.lookAt(center);

  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(size, size);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.render(scene, camera);
  const png = renderer.domElement.toDataURL('image/png').split(',')[1];
  renderer.dispose();
  return { png, width: size, height: size, bounds: [box.min.toArray(), box.max.toArray()] };
};
