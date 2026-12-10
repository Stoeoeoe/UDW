// Furnishes buildings as an interior bake would, for a few seeds, and writes the result for render-furnished.py.
// Copy into Tools/Vulcanus/app/src/lib/buildings/, run with vitest, then delete the copy:
//   FURNISH_PROJECT=<project dir> FURNISH_BUILDINGS=<id,id> FURNISH_SEEDS=0,1,2 FURNISH_OUT=<file.json>
//   [FURNISH_KINDS=<json: { "<building id>": [{ "<room id>": "<kind id>" }, ...per floor] }]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { furnishFloor, furnishingObjects } from './furnish';
import { buildGrid } from './grid';
import { floorPlan } from './plan';

const env = (name: string) => process.env[name] ?? '';
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const resources = (folder: string, extension: string) =>
  readdirSync(`${env('FURNISH_PROJECT')}/${folder}`).filter((name) => name.endsWith(extension))
    .map((name) => read(`${env('FURNISH_PROJECT')}/${folder}/${name}`));

test('furnish preview', () => {
  const project = env('FURNISH_PROJECT');
  const tileSize = read(`${project}/${readdirSync(project).find((name) => name.endsWith('.vproj'))}`).tileSize;
  const tilesets = new Map(resources('tilesets', '.vts').map((tileset) => [tileset.id, tileset]));
  const definitions = resources('objects', '.object.json');
  const objects = furnishingObjects(definitions, (object, index) =>
    (tilesets.get(object.tilesetId)?.tiles[index]?.collision?.type ?? 'none') !== 'none', tileSize);
  const kits = resources('kits', '.kit.json');
  const buildings = resources('buildings', '.building.json');
  const kinds = process.env.FURNISH_KINDS ? JSON.parse(env('FURNISH_KINDS')) : {};
  const out = [];
  for (const id of env('FURNISH_BUILDINGS').split(',')) {
    const building = buildings.find((entry) => entry.id === id);
    if (!building) throw new Error(`No building ${id}.`);
    building.floors.forEach((floor: { rooms: { id: string; kind?: string }[] }, index: number) => {
      for (const room of floor.rooms) if (kinds[id]?.[index]?.[room.id]) room.kind = kinds[id][index][room.id];
    });
    const roomKinds = kits.find((kit) => kit.id === building.kit)?.roomKinds ?? [];
    for (const seed of env('FURNISH_SEEDS').split(',').map(Number))
      building.floors.forEach((_: unknown, index: number) => {
        const furnished = furnishFloor({ ...building, furnishingSeed: seed }, index, roomKinds, objects);
        const plan = floorPlan(building, index);
        out.push({ building: id, seed, floor: index, ...furnished, wall: buildGrid(plan).wall, openings: plan.openings,
          stairsUp: building.floors[index].stairsUp });
      });
  }
  writeFileSync(env('FURNISH_OUT'), JSON.stringify({ tileSize, objects: definitions, tilesets: [...tilesets.values()], floors: out }));
});
