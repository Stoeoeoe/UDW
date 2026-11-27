export const sandbankWidth = 48;
export const sandbankHeight = 36;

export interface SandbankRecipe {
  seed: number;
  radius: number;
  elongation: number;
  irregularity: number;
}

export interface IslandCell {
  x: number;
  y: number;
}

export interface Sandbank {
  recipe: SandbankRecipe;
  levels: Uint8Array;
  arrival: IslandCell;
}

export const defaultSandbankRecipe: SandbankRecipe = {
  seed: 1,
  radius: 14,
  elongation: 1.55,
  irregularity: 0.18,
};

export const sandbankRecipeFields = [
  { key: 'seed', label: 'Seed', min: -1, max: 4294967295, step: 1 },
  { key: 'radius', label: 'Radius', min: 6, max: 17, step: 1 },
  { key: 'elongation', label: 'Elongation', min: 1, max: 2.5, step: 0.05 },
  { key: 'irregularity', label: 'Shoreline irregularity', min: 0, max: 0.25, step: 0.01 },
] as const;

export function isSandbankRecipe(value: unknown, allowRandomSeed = false): value is SandbankRecipe {
  if (!value || typeof value !== 'object') return false;
  const recipe = value as Partial<SandbankRecipe>;
  return sandbankRecipeFields.every(({ key, min, max }) => {
    const number = recipe[key];
    return (
      typeof number === 'number' &&
      number >= (key === 'seed' && !allowRandomSeed ? 0 : min) &&
      number <= max &&
      ((key !== 'seed' && key !== 'radius') || Number.isInteger(number))
    );
  });
}

export const sandbankIndex = (x: number, y: number) => y * sandbankWidth + x;

export function connectedLand(levels: Uint8Array, start: IslandCell, level = 1): Set<number> {
  const first = sandbankIndex(start.x, start.y);
  const visited = new Set([first]);
  for (const index of visited) {
    const x = index % sandbankWidth;
    const y = Math.floor(index / sandbankWidth);
    for (const [nx, ny] of [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ]) {
      if (nx < 0 || nx >= sandbankWidth || ny < 0 || ny >= sandbankHeight) continue;
      const neighbor = sandbankIndex(nx, ny);
      if (levels[neighbor] === level) visited.add(neighbor);
    }
  }
  return visited;
}

export function generateSandbank(recipe: SandbankRecipe): Sandbank {
  if (!isSandbankRecipe(recipe, true)) throw new Error('Sandbank recipe values are out of range.');

  const seed = recipe.seed === -1 ? crypto.getRandomValues(new Uint32Array(1))[0] : recipe.seed;
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const rotation = (next() - 0.5) * Math.PI * 0.65;
  const phases = [next(), next(), next()].map((value) => value * 2 * Math.PI);
  const levels = new Uint8Array(sandbankWidth * sandbankHeight);
  const center = { x: sandbankWidth / 2, y: sandbankHeight / 2 };
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  for (let y = 1; y < sandbankHeight - 1; y++) {
    for (let x = 1; x < sandbankWidth - 1; x++) {
      const dx = x - center.x;
      const dy = y - center.y;
      const u = (dx * cos + dy * sin) / recipe.radius;
      const v = ((dy * cos - dx * sin) * recipe.elongation) / recipe.radius;
      const angle = Math.atan2(v, u);
      const shoreline =
        1 +
        recipe.irregularity *
          (0.55 * Math.cos(3 * angle + phases[0]) +
            0.3 * Math.cos(5 * angle + phases[1]) +
            0.15 * Math.cos(8 * angle + phases[2]));
      if (Math.hypot(u, v) <= shoreline) levels[sandbankIndex(x, y)] = 1;
    }
  }

  const connected = connectedLand(levels, center);
  const arrival = { ...center };
  for (let i = 0; i < levels.length; i++) {
    if (!connected.has(i)) levels[i] = 0;
  }
  while (levels[sandbankIndex(arrival.x, arrival.y - 1)] === 1) arrival.y--;
  return { recipe: { ...recipe, seed }, levels, arrival };
}

export function sandbankValidationError({ levels, arrival }: Sandbank): string | undefined {
  const { x, y } = arrival;
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 1 ||
    x >= sandbankWidth - 1 ||
    y < 1 ||
    y >= sandbankHeight - 1 ||
    levels[sandbankIndex(x, y)] !== 1
  ) {
    return 'Place the arrival point on sand.';
  }
  let landCount = 0;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] === 0) continue;
    const x = i % sandbankWidth;
    const y = Math.floor(i / sandbankWidth);
    if (x === 0 || x === sandbankWidth - 1 || y === 0 || y === sandbankHeight - 1) {
      return 'Leave one cell of water at the map edge.';
    }
    landCount++;
  }
  if (connectedLand(levels, arrival).size !== landCount) {
    return 'Connect every sand cell to the arrival point by shared edges.';
  }
}
