import { Viewport } from 'pixi-viewport';

interface ViewportEventsLike {
  domElement?: Element | null;
}

interface ViewportOptionsLike {
  events?: ViewportEventsLike;
}

function getViewportCanvas(viewport: Viewport): HTMLCanvasElement | null {
  const options = (viewport as Viewport & { options?: ViewportOptionsLike }).options;
  const domEl = options?.events?.domElement;
  if (domEl instanceof HTMLCanvasElement) return domEl;

  const fallback = document.querySelector('canvas');
  return fallback instanceof HTMLCanvasElement ? fallback : null;
}

// Converts screen (client) coordinates to world pixel coordinates using the provided viewport.
export function screenToWorld(
  viewport: Viewport | null,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (!viewport || !viewport.worldTransform) return null;

  try {
    const canvas = getViewportCanvas(viewport);
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    const worldPos = viewport.toWorld(x, y);
    return { x: worldPos.x, y: worldPos.y };
  } catch {
    return null;
  }
}

// Converts screen (client) coordinates to tile coordinates using the provided viewport.
export function worldToMapCell(world: { x: number; y: number }, tileSize: number) {
  return { x: Math.floor(world.x / tileSize), y: Math.floor(world.y / tileSize) };
}

export function screenToTile(
  viewport: Viewport | null,
  clientX: number,
  clientY: number,
  tileSize: number,
): { x: number; y: number } | null {
  const world = screenToWorld(viewport, clientX, clientY);
  return world && worldToMapCell(world, tileSize);
}
