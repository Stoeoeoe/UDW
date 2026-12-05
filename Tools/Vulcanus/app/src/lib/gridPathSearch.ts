type Point = [number, number];

const DIRECTIONS: Point[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function searchGrid(
  start: Point,
  width: number,
  height: number,
  costAt: (x: number, y: number, from: number) => number,
  reached: (cell: number) => boolean,
  estimate: (x: number, y: number) => number,
  diagonals = false,
  /** What a diagonal step costs as a multiple of its cell's price; its true length by default. */
  diagonalCost = Math.SQRT2,
): { cells: number[]; totalCost: number } | null {
  const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  const step = (x: number, y: number, from: number) =>
    inBounds(x, y) ? costAt(x, y, from) : Infinity;
  const key = (x: number, y: number) => y * width + x;
  if (!inBounds(...start)) return null;

  const first = key(...start);
  const cost = new Map<number, number>([[first, 0]]);
  const cameFrom = new Map<number, number>();
  const closed = new Set<number>();
  const open = new MinHeap();
  const directions = diagonals ? DIRECTIONS : DIRECTIONS.slice(0, 4);
  let order = 0;
  open.push(estimate(...start), order++, first);

  while (open.size > 0) {
    const current = open.pop();
    if (closed.has(current)) continue;
    closed.add(current);
    const cx = current % width;
    const cy = Math.floor(current / width);
    if (reached(current)) {
      const cells = [current];
      for (let cell = current; cell !== first;) {
        cell = cameFrom.get(cell)!;
        cells.push(cell);
      }
      return { cells: cells.reverse(), totalCost: cost.get(current)! };
    }

    for (const [dx, dy] of directions) {
      const nx = cx + dx;
      const ny = cy + dy;
      const next = key(nx, ny);
      const price = step(nx, ny, current);
      if (price === Infinity || closed.has(next)) continue;
      const diagonal = dx !== 0 && dy !== 0;
      if (
        diagonal &&
        (step(cx + dx, cy, current) === Infinity || step(cx, cy + dy, current) === Infinity)
      )
        continue;
      const candidate = cost.get(current)! + price * (diagonal ? diagonalCost : 1);
      const known = cost.get(next);
      if (known !== undefined && known <= candidate) continue;
      cost.set(next, candidate);
      cameFrom.set(next, current);
      open.push(candidate + estimate(nx, ny), order++, next);
    }
  }
  return null;
}

/** Binary heap ordered by (f, insertion order), like the SortedSet in Unity. */
class MinHeap {
  private readonly items: [number, number, number][] = [];
  get size() {
    return this.items.length;
  }
  push(f: number, order: number, cell: number) {
    const items = this.items;
    items.push([f, order, cell]);
    for (let i = items.length - 1; i > 0;) {
      const parent = (i - 1) >> 1;
      if (!less(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }
  pop(): number {
    const items = this.items;
    const top = items[0][2];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      for (let i = 0; ;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < items.length && less(items[l], items[smallest])) smallest = l;
        if (r < items.length && less(items[r], items[smallest])) smallest = r;
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest], items[i]];
        i = smallest;
      }
    }
    return top;
  }
}

const less = (a: [number, number, number], b: [number, number, number]) =>
  a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
