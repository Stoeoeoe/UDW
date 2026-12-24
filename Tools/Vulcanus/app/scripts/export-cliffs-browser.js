// The browser side of `export-cliffs.mjs`: the editor's own export, over the project's files.
import { exportCliffs } from '../src/lib/cliffExport';
import { fileSystem } from '../src/lib/fileSystem';
import { deserializeMap } from '../src/lib/mapMigration';

const get = async (relative) => {
  const response = await fetch(`/project/${relative}`);
  if (!response.ok) throw new Error(`Missing ${relative}.`);
  return response;
};
fileSystem.loadAsset = async (relative) => (await get(relative)).blob();
fileSystem.readJson = async (folder, name) => (await get(folder ? `${folder}/${name}` : name)).json();
fileSystem.saveProjectFile = async (relative, blob) => {
  const url = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
  await window.saveFile(relative, url.slice(url.indexOf(',') + 1));
};
fileSystem.deleteProjectFile = (relative) => window.deleteFile(relative);

window.exportMapCliffs = async (file) => {
  const map = deserializeMap(await (await get(file)).json());
  await exportCliffs(map, `maps/baked/${file.slice(file.lastIndexOf('/') + 1).replace(/\.vmap$/, '')}`);
};
