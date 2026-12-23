import { cropPlant, plantPixelBounds, plantScene, renderPlant } from '../src/components/screens/vegetation/plantRender';
import { fileSystem } from '../src/lib/fileSystem';
import { projectGameLight } from '../src/lib/gameLight';
import { buildPlant } from '../src/lib/plantGeometry';
import { plantElementSchema } from '../src/lib/plants';

fileSystem.loadAsset = async (assetPath) => {
  const response = await fetch(`/project/${assetPath}`);
  if (!response.ok) throw new Error(`Missing asset: ${assetPath}`);
  return response.blob();
};

const png = canvas => canvas.toDataURL('image/png').split(',')[1];

/** Preview the same rows and bottom-centered pivot as Unity's imported wind poses. */
function windPose(sprite, tileSize, windPixels, bend) {
  const { width, height } = sprite;
  const pixels = sprite.getContext('2d').getImageData(0, 0, width, height);
  const firstVisible = pixels.data.findIndex((value, i) => i % 4 === 3 && value > 0);
  const top = height - 1 - Math.floor(firstVisible / (4 * width));
  const pinned = Math.min(Math.floor(tileSize / 2), Math.floor(top / 3));
  const pose = document.createElement('canvas');
  pose.width = width + 2 * windPixels;
  pose.height = height;
  const context = pose.getContext('2d');
  for (let y = 0; y <= top; y++) {
    const fraction = Math.max(0, y - pinned) / Math.max(1, top - pinned);
    const offset = Math.round(bend * fraction * fraction);
    const sourceRow = height - 1 - y;
    context.drawImage(sprite, 0, sourceRow, width, 1, windPixels + offset, sourceRow, width, 1);
  }
  return pose;
}

window.mcpRenderPlant = async ({ plant, elements, project, scale, bend }) => {
  const { tileSize } = project;
  if (!Number.isInteger(tileSize) || tileSize <= 0) throw new Error('The project needs a valid tile size.');
  const light = projectGameLight(project);
  const { model, dispose } = await buildPlant(plant, elements.map(element => plantElementSchema.parse(element)));
  try {
    const canvas = document.createElement('canvas');
    renderPlant(canvas, plantScene(model, light, tileSize, plant.spriteSize), tileSize);
    const { width: artWidth, height: artHeight } = plantPixelBounds(canvas);
    const still = cropPlant(canvas, tileSize, plant.spriteSize);
    const sprite = bend ? windPose(still, tileSize, plant.windPixels, bend) : still;
    const preview = document.createElement('canvas');
    preview.width = sprite.width * scale;
    preview.height = sprite.height * scale;
    const context = preview.getContext('2d');
    context.imageSmoothingEnabled = false;
    context.drawImage(sprite, 0, 0, preview.width, preview.height);
    return { png: png(sprite), preview: png(preview), width: sprite.width, height: sprite.height, artWidth, artHeight };
  } finally {
    dispose();
  }
};
