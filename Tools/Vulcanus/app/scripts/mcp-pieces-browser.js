import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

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
