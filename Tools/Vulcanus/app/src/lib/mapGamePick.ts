import * as THREE from 'three';

const DOWN_AND_NORTH = new THREE.Vector3(0, -1, -1).normalize();
const raycaster = new THREE.Raycaster();
const origin = new THREE.Vector3();

/**
 * The map point the game camera shows at a screen point, as the flat view's world position in pixels (x east, y
 * south from the map's north edge), or null off the map. The screen point is in tiles: across, and up the screen
 * (north plus height). The camera looks down and north, so the first surface the ray meets is the one you see; a hit
 * on a wall belongs to the ground on top of it, north of the wall.
 */
export function pickGameView(
  terrain: THREE.Object3D,
  screen: { x: number; y: number },
  map: { width: number; height: number },
  tileSize: number,
): { x: number; y: number } | null {
  // Start high above the map on the line of points the screen point shows (north = screen y - height).
  const start = Math.max(screen.y, 0) + 1000;
  raycaster.set(origin.set(screen.x, start, start - screen.y), DOWN_AND_NORTH);
  const [hit] = raycaster.intersectObject(terrain, false);
  if (!hit?.face) return null;
  const north = -hit.point.z + (Math.abs(hit.face.normal.y) < 0.5 ? 1e-3 : 0);
  const { x } = hit.point;
  if (x < 0 || x >= map.width || north < 0 || north >= map.height) return null;
  return { x: x * tileSize, y: (map.height - north) * tileSize };
}
