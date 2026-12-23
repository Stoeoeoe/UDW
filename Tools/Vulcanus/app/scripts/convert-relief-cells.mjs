/**
 * One-off: turns a map's ground level per tile (`relief.levels`) into ground levels on 4×4 cells per tile
 * (`relief.levelCells`), in the shape the tiles' cliffs were drawn in: through the middles of the tile edges between
 * levels, so steps run as diagonals, straight beside ramps, ladders and map edges. Every tile keeps its level, and the
 * sea keeps its tiles. Rewrites the files it is given: `node scripts/convert-relief-cells.mjs <map.vmap>...`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CELLS_PER_TILE = 4;

/** The tiles the ramps and ladders stand on and need as they are (`accessTiles` in `mapElevation`). */
function accessTiles({ slopes = [], ladders = [] }, width) {
  const tiles = new Set(ladders.flatMap(({ x, y }) => {
    const foot = y * width + x;
    return [foot - 1, foot, foot + 1, foot + width - 1, foot + width, foot + width + 1, foot + 2 * width];
  }));
  slopes.forEach((slope, tile) => {
    if (slope === 1 || slope === 2) {
      const lower = slope === 1 ? tile : tile - width;
      for (const step of [-1, 0, 1, 2]) tiles.add(lower + step * width);
    } else if (slope !== 0) for (const step of [-1, 0, 1]) tiles.add(tile + step);
  });
  return tiles;
}

/** The value most of a tile's cells have; of those that tie, the lowest (`tileLevels` in `reliefCells`). */
function mostFrequent(values) {
  let [best, times] = [values[0], 0];
  for (const value of values) {
    const count = values.filter((other) => other === value).length;
    if (count > times || (count === times && value < best)) [best, times] = [value, count];
  }
  return best;
}

/**
 * The cells of one tile, row-major from the north-west. A cell right on a line goes to the higher ground, or, with
 * `keepOwn`, stays as its tile is.
 */
function tileValues(map, access, tile, keepOwn) {
  const { width, height } = map;
  const { levels, slopes = [] } = map.relief;
  const [tx, ty] = [tile % width, Math.floor(tile / width)];
  // Beyond the map's edge the ground goes on as it is there.
  const at = (x, y) => Math.min(Math.max(y, 0), height - 1) * width + Math.min(Math.max(x, 0), width - 1);
  const ladderTiles = new Set(map.relief.ladders.flatMap(({ x, y }) => [y * width + x, (y + 1) * width + x]));
  const own = levels[tile];
  return Array.from({ length: CELLS_PER_TILE ** 2 }, (_, cell) => {
    if (own < 0 || access.has(tile)) return own;
    // The cell's centre from the tile's south-west corner.
    const x = ((cell % CELLS_PER_TILE) + 0.5) / CELLS_PER_TILE;
    const y = (CELLS_PER_TILE - 0.5 - Math.floor(cell / CELLS_PER_TILE)) / CELLS_PER_TILE;
    // The square between four tile centres that the cell lies in, its corners anticlockwise from the south-west.
    const i = tx - (x < 0.5 ? 1 : 0);
    const j = ty - (y < 0.5 ? 1 : 0);
    const corners = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
    if (corners.some((corner) => slopes[corner] || ladderTiles.has(corner))) return own;
    const u = tx + x - (i + 0.5);
    const v = ty + y - (j + 0.5);
    const places = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const values = corners.map((corner) => Math.max(levels[corner], 0));
    let level = 0;
    for (const step of [...new Set(values)].sort((a, b) => a - b)) {
      if (step === 0) continue;
      const high = values.map((value) => value >= step);
      const count = high.filter(Boolean).length;
      // How far the cell is from a corner, across and along added: half a tile is right on the line round it.
      const from = (k) => Math.abs(u - places[k][0]) + Math.abs(v - places[k][1]);
      const onLine = keepOwn ? own >= step : true;
      const within = (k) => from(k) < 0.5 || (from(k) === 0.5 && onLine);
      let inside;
      if (count === 4) inside = true;
      else if (count === 1) inside = within(high.indexOf(true));
      else if (count === 3) {
        const low = high.indexOf(false);
        inside = from(low) > 0.5 || (from(low) === 0.5 && onLine);
      } else if (high[0] === high[2]) inside = high.some((is, k) => is && within(k));
      // Two neighbouring corners: the line runs along the tile edge.
      else inside = own >= step;
      if (inside) level = step;
    }
    return level;
  });
}

/** The map with its relief on cells, or null where it has no levels per tile. */
export function convertReliefCells(map) {
  const levels = map.relief?.levels;
  if (!levels) return null;
  const { width, height } = map;
  if (levels.length !== width * height) throw new Error(`Map '${map.id}' does not have one level per tile.`);
  const access = accessTiles(map.relief, width);
  const cellsWide = width * CELLS_PER_TILE;
  const cells = new Array(levels.length * CELLS_PER_TILE ** 2);
  levels.forEach((own, tile) => {
    let values = tileValues(map, access, tile, false);
    if (mostFrequent(values) !== own) values = tileValues(map, access, tile, true);
    if (mostFrequent(values) !== own) throw new Error(`Map '${map.id}': tile ${tile % width}, ${Math.floor(tile / width)} would change its level.`);
    // Cells run from the north-west; tiles are stored from the south-west.
    const column = (tile % width) * CELLS_PER_TILE;
    const row = (height - 1 - Math.floor(tile / width)) * CELLS_PER_TILE;
    values.forEach((value, at) => {
      cells[(row + Math.floor(at / CELLS_PER_TILE)) * cellsWide + column + (at % CELLS_PER_TILE)] = value;
    });
  });
  const rle = [];
  for (const level of cells) {
    if (rle.length > 0 && rle[rle.length - 2] === level) rle[rle.length - 1]++;
    else rle.push(level, 1);
  }
  // The new field takes the old one's place among the others.
  const relief = Object.fromEntries(Object.entries(map.relief).map(([key, value]) =>
    key === 'levels' ? ['levelCells', { cellsPerTile: CELLS_PER_TILE, rle }] : [key, value]));
  return { ...map, relief };
}

/** The tiles, as "x,y" from the south-west, whose cells are not all of one level. */
export function cutTilesOf(map) {
  const { width, height, relief: { levelCells: { rle } } } = map;
  const cells = [];
  for (let i = 0; i < rle.length; i += 2) for (let run = 0; run < rle[i + 1]; run++) cells.push(rle[i]);
  const cellsWide = width * CELLS_PER_TILE;
  const cut = new Set();
  const first = new Map();
  cells.forEach((level, cell) => {
    const tile = `${Math.floor((cell % cellsWide) / CELLS_PER_TILE)},${height - 1 - Math.floor(cell / cellsWide / CELLS_PER_TILE)}`;
    if (!first.has(tile)) first.set(tile, level);
    else if (first.get(tile) !== level) cut.add(tile);
  });
  return [...cut];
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
    const cut = cutTilesOf(converted);
    console.log(`${file}: converted, every tile keeps its level; ${cut.length} tiles are cut: ${cut.join(' ')}`);
  }
}
