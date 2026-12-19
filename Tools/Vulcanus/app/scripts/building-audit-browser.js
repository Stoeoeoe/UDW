import { DoubleSide, MeshBasicMaterial } from 'three';
import { drawGameCamera, loadArchitectureScene, showBuilding } from '../src/components/screens/building/ArchitecturePreview';
import { architecturePlanProblems, assembleArchitectureShell, parseArchitectureKit } from '../src/lib/buildings/architectureKit';
import { appearanceSchema } from '../src/lib/buildings/kitAppearance';
import { buildingMaterialSchema } from '../src/lib/buildings/buildingMaterial';
import { fileSystem } from '../src/lib/fileSystem';
import { countColors, measureInk, measureSprite } from './building-audit-metrics.mjs';

async function asset(path) {
  const response = await fetch('/project/' + path);
  if (!response.ok) throw new Error('Missing project asset ' + path);
  return response;
}
fileSystem.loadAsset = async (path) => (await asset(path)).blob();

window.auditBuilding = async ({ house, material, seed, kitPaths, materialPaths }) => {
  const building = await (await asset('buildings/' + house + '.building.json')).json();
  const definition = await (await asset(kitPaths[building.kit])).json();
  const library = await Promise.all(materialPaths.map(async (path) => buildingMaterialSchema.parse(await (await asset(path)).json())));
  const kit = parseArchitectureKit(definition.source, await (await asset(definition.source)).json(), library);
  kit.appearance = appearanceSchema.parse(definition.appearance);
  if (seed !== 'authored') building.id += '/audit/' + seed;
  if (material !== 'authored') building.roof.material = material;
  const problems = architecturePlanProblems(building, kit);
  if (problems.length) throw new Error(problems.join('\n'));
  const pieces = assembleArchitectureShell(building, kit);
  const preview = await loadArchitectureScene(kit, pieces, building, () => true);
  const marker = new MeshBasicMaterial({ color: 0xff00ff, side: DoubleSide });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const capture = () => {
    drawGameCamera(canvas, preview, kit.pixelsPerTile);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  };
  const posts = preview.model.children.filter((mesh) => mesh.userData.pieceId === 'exterior-wall-posts');
  const originals = posts.map((mesh) => mesh.material);
  try {
    showBuilding(preview);
    const art = capture();
    const colors = countColors(art);
    const png = canvas.toDataURL().split(',')[1];
    // Keep depth testing and all occluders. Disable grading and silhouette ink for the ID pass.
    Object.assign(kit.appearance.grade, { saturation: 1, contrast: 1, outlinePixels: 0 });
    posts.forEach((mesh) => { mesh.material = marker; });
    const mask = capture();
    const visible = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0; i < visible.length; i++) {
      const o = i * 4;
      visible[i] = mask.data[o] === 255 && mask.data[o + 1] === 0 && mask.data[o + 2] === 255;
    }
    const ink = new Uint8Array(visible.length);
    for (let i = 0; i < ink.length; i++) ink[i] = art.data[i * 4 + 3] === 255 && mask.data[i * 4 + 3] !== 255;
    const { misses, ...metrics } = measureSprite(art, visible);
    metrics.silhouette = measureInk(art, ink);
    metrics.colors = colors;
    for (const i of misses) art.data.set([255, 0, 255, 255], i * 4);
    ctx.putImageData(art, 0, 0);
    return { png, overlay: canvas.toDataURL().split(',')[1], metrics, buildingId: building.id };
  } finally {
    posts.forEach((mesh, i) => { mesh.material = originals[i]; });
    marker.dispose();
    preview.dispose();
  }
};
