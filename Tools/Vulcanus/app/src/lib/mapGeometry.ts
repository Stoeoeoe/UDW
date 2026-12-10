export function snapMapPixel(value: number, tileSize: number, mode: 'grid' | 'pixel') {
  return mode === 'grid' ? Math.floor(value / tileSize) * tileSize : Math.round(value);
}

export function pointInPolygon(x: number, y: number, points: readonly [number, number][]) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function resizeMapRectangle(
  { x, y, w, h }: { x: number; y: number; w: number; h: number },
  handle: string,
  px: number,
  py: number,
): { position: [number, number]; size: [number, number] } {
  const left = handle === 'left' || handle === 'nw' || handle === 'sw' ? px : x;
  const top = handle === 'top' || handle === 'nw' || handle === 'ne' ? py : y;
  const right = handle === 'right' || handle === 'ne' || handle === 'se' ? px : x + w;
  const bottom = handle === 'bottom' || handle === 'sw' || handle === 'se' ? py : y + h;
  return {
    position: [Math.round(left), Math.round(top)],
    size: [Math.round(Math.max(1, right - left)), Math.round(Math.max(1, bottom - top))],
  };
}
