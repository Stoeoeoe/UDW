import {
  connectedLand,
  sandbankHeight,
  sandbankIndex,
  sandbankWidth,
  type IslandCell,
  type Sandbank,
} from './sandbank';

// PixelWorld's two-tile-wide pine stands five tiles above its ground pivot.
export const islandTreeHeight = 5;

export function forestValidationError({ levels, arrival }: Sandbank, trees: IslandCell[]) {
  const open = levels.slice();
  for (const cell of trees) {
    if (
      !cell ||
      !Number.isInteger(cell.x) ||
      !Number.isInteger(cell.y) ||
      cell.x < 1 ||
      cell.x >= sandbankWidth - 1 ||
      cell.y < 1 ||
      cell.y >= sandbankHeight - 1 ||
      open[sandbankIndex(cell.x, cell.y)] !== 1
    ) {
      return 'Each tree needs its own land cell.';
    }
    open[sandbankIndex(cell.x, cell.y)] = 0;
  }

  if (open[sandbankIndex(arrival.x, arrival.y)] !== 1)
    return 'Keep the arrival cell clear of trees.';
  for (const { x, y } of trees) {
    for (let north = y + 1; north <= Math.min(y + islandTreeHeight, sandbankHeight - 1); north++) {
      for (let column = x - 1; column <= x + 1; column++) {
        if (open[sandbankIndex(column, north)])
          return 'A tree hides open ground from the PixelWorld camera.';
      }
    }
  }
  if (connectedLand(open, arrival).size !== open.reduce((count, level) => count + level, 0)) {
    return 'Keep the open ground connected to the arrival by shared edges.';
  }
}

export function generateIslandTrees(terrain: Sandbank): IslandCell[] {
  const north = Math.floor(terrain.levels.lastIndexOf(1) / sandbankWidth);
  const trees: IslandCell[] = [];
  // Plant from the north shore inward so trees can border other trees without hiding clear ground.
  for (let y = north; y > north - 3; y--) {
    for (let x = 1; x < sandbankWidth - 1; x++) {
      if (terrain.levels[sandbankIndex(x, y)] !== 1) continue;
      trees.push({ x, y });
      if (forestValidationError(terrain, trees)) trees.pop();
    }
  }
  return trees;
}
