/**
 * One-off: turns a map's ground level per tile (`relief.levels`) into ground levels on 4×4 cells per tile
 * (`relief.levelCells`). Rewrites the files it is given: `node scripts/convert-relief-cells.mjs <map.vmap>...`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CELLS_PER_TILE = 4;

/** The map with its relief on cells, or null where it has no levels per tile. */
export function convertReliefCells(map) {
  const levels = map.relief?.levels;
  if (!levels) return null;
  const { width, height } = map;
  if (levels.length !== width * height) throw new Error(`Map '${map.id}' does not have one level per tile.`);
  const rle = [];
  // Cells run from the north-west; tiles are stored from the south-west.
  for (let row = 0; row < height * CELLS_PER_TILE; row++)
    for (let column = 0; column < width * CELLS_PER_TILE; column++) {
      const level = levels[(height - 1 - Math.floor(row / CELLS_PER_TILE)) * width + Math.floor(column / CELLS_PER_TILE)];
      if (rle.length > 0 && rle[rle.length - 2] === level) rle[rle.length - 1]++;
      else rle.push(level, 1);
    }
  // The new field takes the old one's place among the others.
  const relief = Object.fromEntries(Object.entries(map.relief).map(([key, value]) =>
    key === 'levels' ? ['levelCells', { cellsPerTile: CELLS_PER_TILE, rle }] : [key, value]));
  return { ...map, relief };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const file of process.argv.slice(2)) {
    const text = readFileSync(file, 'utf8');
    const converted = convertReliefCells(JSON.parse(text));
    if (!converted) {
      console.log(`${file}: nothing to convert`);
      continue;
    }
    // Written as Vulcanus saves it, keeping the file's line endings.
    const written = JSON.stringify(converted, null, 2);
    writeFileSync(file, text.includes('\r\n') ? written.replace(/\n/g, '\r\n') : written);
    console.log(`${file}: converted`);
  }
}
