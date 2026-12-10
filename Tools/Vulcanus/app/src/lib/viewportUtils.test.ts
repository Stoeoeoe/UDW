import { expect, it } from 'vitest';
import type { Viewport } from 'pixi-viewport';
import { screenToTile } from './viewportUtils';

it('locates the painted cell with the project tile size and viewport transform', () => {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => new DOMRect(100, 50, 640, 480);
  const viewport = {
    options: { events: { domElement: canvas } },
    worldTransform: {},
    toWorld: (x: number, y: number) => ({ x: (x - 12) / 2, y: (y - 8) / 2 }),
  } as unknown as Viewport;
  expect(screenToTile(viewport, 259, 157, 24)).toEqual({ x: 3, y: 2 });
});
