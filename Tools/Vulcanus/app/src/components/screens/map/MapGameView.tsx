import React, { useEffect, useMemo, useRef } from 'react';
import { Box } from '@chakra-ui/react';
import * as THREE from 'three';
import { useEditorStore } from '../../../store/useEditorStore';
import { DEFAULT_TILE_SIZE } from '../../../config/constants';
import { EDITOR_CANVAS_HEX } from '../../../lib/editorColors';
import { buildMapGameMesh } from '../../../lib/mapGameMesh';

/**
 * An outdoor map through the game's camera: top-down with its shear, so a point at height h shows h tiles further up
 * the screen and south faces show as walls. Dragging pans and the wheel zooms about the pointer.
 */
export const MapGameView: React.FC = () => {
  const map = useEditorStore((state) => state.shownMap);
  const terrainTypes = useEditorStore((state) => state.terrainTypes);
  const tileSize = useEditorStore((state) => state.project?.tileSize ?? DEFAULT_TILE_SIZE);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<GameViewRenderer | null>(null);

  const mesh = useMemo(
    () => (map ? buildMapGameMesh(map, terrainTypes, tileSize) : null),
    [map, terrainTypes, tileSize],
  );

  useEffect(() => {
    if (!host.current) return;
    const renderer = new GameViewRenderer(host.current);
    view.current = renderer;
    return () => {
      view.current = null;
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    if (map && mesh) view.current?.show(mesh, map.id, map.width, map.height, tileSize);
  }, [map, mesh, tileSize]);

  return <Box ref={host} position="absolute" inset={0} bg="editorCanvasBg" aria-label="Game view" />;
};

/** The three.js side of the game view: one terrain mesh, the game camera, panning and zooming. */
class GameViewRenderer {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: false });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  private readonly terrain = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  private readonly resize: ResizeObserver;
  /** The screen point at the view's centre, in tiles: across, and up the screen (north plus height). */
  private focus = new THREE.Vector2();
  private pixelsPerTile = DEFAULT_TILE_SIZE;
  private mapId: string | null = null;
  private depthOffset = 100;
  private drag: { x: number; y: number } | null = null;

  constructor(private readonly host: HTMLDivElement) {
    const canvas = this.renderer.domElement;
    canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab';
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(EDITOR_CANVAS_HEX);
    host.appendChild(canvas);
    this.scene.add(this.terrain);
    this.camera.matrixWorldAutoUpdate = false;
    this.resize = new ResizeObserver(() => this.render());
    this.resize.observe(host);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.preventMenu);
  }

  show(mesh: ReturnType<typeof buildMapGameMesh>, mapId: string, width: number, height: number, tileSize: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    this.terrain.geometry.dispose();
    this.terrain.geometry = geometry;
    // Depth runs along north and down; keep the whole map between the camera's near and far planes.
    this.depthOffset = height + 40;
    if (this.mapId !== mapId) {
      this.mapId = mapId;
      this.pixelsPerTile = tileSize;
      this.focus.set(width / 2, height / 2);
    }
    this.render();
  }

  dispose() {
    this.resize.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('wheel', this.onWheel);
    canvas.removeEventListener('contextmenu', this.preventMenu);
    this.terrain.geometry.dispose();
    (this.terrain.material as THREE.Material).dispose();
    this.renderer.dispose();
    canvas.remove();
  }

  private render() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    const halfWidth = width / (2 * this.pixelsPerTile);
    const halfHeight = height / (2 * this.pixelsPerTile);
    Object.assign(this.camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight });
    this.camera.near = 0;
    this.camera.far = 2 * this.depthOffset;
    this.camera.updateProjectionMatrix();
    // The game's view: across stays across, up the screen is north plus height, depth runs along north and down.
    const { x, y } = this.focus;
    this.camera.matrixWorldInverse.set(1, 0, 0, -x, 0, 1, -1, -y, 0, 1, 1, -this.depthOffset, 0, 0, 0, 1);
    this.camera.matrixWorld.copy(this.camera.matrixWorldInverse).invert();
    this.renderer.render(this.scene, this.camera);
  }

  private onPointerDown = (event: PointerEvent) => {
    this.drag = { x: event.clientX, y: event.clientY };
    this.renderer.domElement.setPointerCapture(event.pointerId);
    this.renderer.domElement.style.cursor = 'grabbing';
  };

  private onPointerMove = (event: PointerEvent) => {
    if (!this.drag) return;
    this.focus.x -= (event.clientX - this.drag.x) / this.pixelsPerTile;
    this.focus.y += (event.clientY - this.drag.y) / this.pixelsPerTile;
    this.drag = { x: event.clientX, y: event.clientY };
    this.render();
  };

  private onPointerUp = (event: PointerEvent) => {
    this.drag = null;
    this.renderer.domElement.releasePointerCapture(event.pointerId);
    this.renderer.domElement.style.cursor = 'grab';
  };

  /** Zooms in whole steps of the tile size about the point under the pointer. */
  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const bounds = this.renderer.domElement.getBoundingClientRect();
    const offset = new THREE.Vector2(
      event.clientX - bounds.left - bounds.width / 2,
      bounds.height / 2 - (event.clientY - bounds.top),
    );
    const before = this.pixelsPerTile;
    const step = DEFAULT_TILE_SIZE / 4;
    this.pixelsPerTile = THREE.MathUtils.clamp(before + (event.deltaY < 0 ? step : -step), step, DEFAULT_TILE_SIZE * 8);
    this.focus.addScaledVector(offset, 1 / before - 1 / this.pixelsPerTile);
    this.render();
  };

  private preventMenu = (event: Event) => event.preventDefault();
}
