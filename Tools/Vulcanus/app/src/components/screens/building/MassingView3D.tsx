import { useEffect, useRef, useState } from 'react';
import { Box, Text } from '@chakra-ui/react';
import * as THREE from 'three';
import type { Building, BuildingMassing } from '../../../types/building';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { blockHeight, exteriorOpeningFrames } from '../../../lib/buildings/exterior';
import { blockHandles, massingMesh } from '../../../lib/buildings/massingMesh';
import { withDraggedHeight } from '../../../lib/buildings/massingElevation';
import {
  areaHandle,
  draggedMassing,
  handleCursor,
  massingArea,
  placedOpening,
  unlinkedDoors,
  wallEdgeAt,
  type MassingDrag,
  type MassingItem,
} from '../../../lib/buildings/massingEdit';
import {
  BUILDING_PLAN_DOOR_HEX,
  BUILDING_PLAN_FLOOR_HEX,
  BUILDING_PLAN_LABEL_HEX,
  BUILDING_PLAN_SELECTION_HEX,
  BUILDING_PLAN_WALL_HEX,
  BUILDING_PLAN_WINDOW_HEX,
} from '../../../lib/editorColors';
import { mountOrbitView } from './ArchitecturePreview';
import type { MassingTool } from './MassingCanvas';
import type { PlanSelection } from './PlanCanvas';

/** Pointer travel in screen pixels that still counts as a click rather than an orbit. */
const CLICK_SLOP = 4;
/** Radius of the height handles, in tiles. */
const HANDLE_SIZE = 0.22;

/** A drag on the plan, measured on a level plane, or of a block's wall head or roof peak, measured up and down. */
type Drag =
  | { kind: 'plan'; drag: MassingDrag; level: number }
  | { kind: 'height'; id: string; handle: 'wall' | 'roof'; from: number; to: number; across: THREE.Plane };

const same = (item: MassingItem, selection: PlanSelection) =>
  !!selection && item.kind === selection.kind && (item.kind === 'entrance' || ('id' in selection && item.id === selection.id));
const toSelection = (item: MassingItem): PlanSelection => item.kind === 'entrance' ? item : { kind: item.kind, id: item.id };
const isOpening = (item: MassingItem) => item.kind === 'window' || item.kind === 'door' || item.kind === 'entrance';

function itemColor(item: MassingItem, index: number) {
  if (item.kind === 'hole') return new THREE.Color(BUILDING_PLAN_WALL_HEX);
  if (item.kind === 'window') return new THREE.Color(BUILDING_PLAN_WINDOW_HEX);
  if (item.kind !== 'block') return new THREE.Color(BUILDING_PLAN_DOOR_HEX);
  // Neighbouring blocks get slightly different shades so their seams read.
  return new THREE.Color(BUILDING_PLAN_FLOOR_HEX).offsetHSL(0, 0, (index % 3) * 0.06);
}

/** The massing a drag in progress would leave, and the ID of a drawn block or hole. */
function draggedBy(building: Building, kit: ArchitectureKit, drag: Drag): { massing: BuildingMassing; id?: string } {
  const massing = building.massing!;
  if (drag.kind === 'plan') return draggedMassing(massing, building, drag.drag);
  const block = massing.blocks.find(({ id }) => id === drag.id)!;
  const moved = withDraggedHeight(block, drag.handle, blockHeight(block, kit), drag.to - drag.from);
  return { massing: { ...massing, blocks: massing.blocks.map((entry) => entry === block ? moved : entry) } };
}

/**
 * The massing as plain lit solids to orbit and edit, with the same tools as the plan view: drag to move and resize
 * blocks and holes, draw new ones, add windows and doors on the walls and slide openings along them. The selected
 * block's handles set its wall head and roof rise. Each drag is one undo step.
 */
export function MassingView3D({ building, kit, tool, selection, onSelect, onChange }: {
  building: Building;
  kit: ArchitectureKit;
  tool: MassingTool;
  selection: PlanSelection;
  onSelect: (selection: PlanSelection) => void;
  onChange: (massing: BuildingMassing) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<{ model: THREE.Group; orbit: ReturnType<typeof mountOrbitView>; framed: boolean }>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // The pointer listeners outlive renders, so they read the current props and drag through this.
  const latest = useRef({ building, kit, tool, selection, onSelect, onChange, drag });
  latest.current = { building, kit, tool, selection, onSelect, onChange, drag };

  useEffect(() => {
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404858, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(-4, 9, 6);
    scene.add(sun);
    const model = new THREE.Group();
    scene.add(model);
    const orbit = mountOrbitView(host.current!, scene, '3D massing');
    view.current = { model, orbit, framed: false };
    const { canvas, camera, controls } = orbit;

    const raycaster = new THREE.Raycaster();
    const aim = (event: PointerEvent) => {
      const bounds = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
      ), camera);
    };
    const hits = (filter: (object: THREE.Object3D) => boolean) =>
      raycaster.intersectObjects(model.children.filter(filter));
    const onLevel = (level: number) => {
      const point = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -level), new THREE.Vector3());
      return point && { x: point.x, y: point.z };
    };
    const firstItem = () => hits((object) => !!object.userData.item)[0];
    const onBlocks = () => {
      const hit = hits((object) => object.userData.item?.kind === 'block')[0];
      return hit && { x: hit.point.x, y: hit.point.z };
    };
    const start = (next: Drag) => {
      controls.enabled = false;
      latest.current.drag = next;
      setDrag(next);
    };

    let pressed: { x: number; y: number } | null = null;
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      pressed = { x: event.clientX, y: event.clientY };
      aim(event);
      const { building: current, tool: active, selection: selected } = latest.current;
      const massing = current.massing!;
      if (active === 'block' || active === 'hole') {
        const point = onLevel(0);
        if (point) start({ kind: 'plan', level: 0, drag: { kind: 'draw', area: active, from: point, to: point } });
        return;
      }
      if (active === 'window' || active === 'door') {
        controls.enabled = false;
        const point = onBlocks();
        const at = point && wallEdgeAt(massing, point);
        const placed = at && placedOpening(current, active, at);
        if (!placed) return;
        if (placed.massing) latest.current.onChange(placed.massing);
        latest.current.onSelect(toSelection(placed.item));
        return;
      }
      const handle = hits((object) => !!object.userData.handle)[0];
      if (handle) {
        const facing = camera.getWorldDirection(new THREE.Vector3()).setY(0);
        const normal = facing.lengthSq() ? facing.normalize() : new THREE.Vector3(0, 0, 1);
        start({ kind: 'height', id: handle.object.userData.block, handle: handle.object.userData.handle,
          from: handle.point.y, to: handle.point.y, across: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, handle.point) });
        return;
      }
      const hit = firstItem();
      if (!hit) return;
      const item = hit.object.userData.item as MassingItem;
      const point = { x: hit.point.x, y: hit.point.z };
      // The selected block's or hole's edges resize it, as in the plan view.
      const area = massingArea(massing, selected);
      const edges = area && !isOpening(item) ? areaHandle(area, point) : null;
      if (edges && selected && 'id' in selected && (selected.kind === 'block' || selected.kind === 'hole')) {
        start({ kind: 'plan', level: hit.point.y,
          drag: { kind: 'move', item: { kind: selected.kind, id: selected.id }, handle: edges, from: point, to: point } });
        return;
      }
      latest.current.onSelect(toSelection(item));
      start({ kind: 'plan', level: hit.point.y, drag: { kind: 'move', item, from: point, to: point } });
    };
    const move = (event: PointerEvent) => {
      aim(event);
      const current = latest.current.drag;
      if (current?.kind === 'height') {
        const point = raycaster.ray.intersectPlane(current.across, new THREE.Vector3());
        if (point) setDrag(latest.current.drag = { ...current, to: point.y });
        return;
      }
      if (current) {
        const opening = current.drag.kind === 'move' && isOpening(current.drag.item);
        const to = opening ? onBlocks() : onLevel(current.level);
        if (to) setDrag(latest.current.drag = { ...current, drag: { ...current.drag, to } });
        return;
      }
      const { tool: active, selection: selected, building: shown } = latest.current;
      if (active !== 'select') return void (canvas.style.cursor = 'crosshair');
      if (hits((object) => !!object.userData.handle).length) return void (canvas.style.cursor = 'row-resize');
      const hit = firstItem();
      const area = massingArea(shown.massing!, selected);
      const edges = hit && area && !isOpening(hit.object.userData.item) ? areaHandle(area, { x: hit.point.x, y: hit.point.z }) : null;
      canvas.style.cursor = edges ? handleCursor(edges) : hit ? 'move' : 'grab';
    };
    const up = (event: PointerEvent) => {
      const current = latest.current.drag;
      const clicked = pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= CLICK_SLOP;
      pressed = null;
      controls.enabled = true;
      if (!current) {
        // A click on nothing with the select tool clears the selection.
        if (clicked && latest.current.tool === 'select' && event.button === 0) {
          aim(event);
          if (!firstItem() && !hits((object) => !!object.userData.handle).length) latest.current.onSelect(null);
        }
        return;
      }
      latest.current.drag = null;
      setDrag(null);
      const { building: shown, kit: shownKit } = latest.current;
      const result = draggedBy(shown, shownKit, current);
      if (JSON.stringify(result.massing) === JSON.stringify(shown.massing)) return;
      latest.current.onChange(result.massing);
      if (current.kind === 'plan' && current.drag.kind === 'draw') latest.current.onSelect({ kind: current.drag.area, id: result.id! });
    };
    // Capture runs before the orbit controls see the press, so a drag can switch them off first.
    const element = host.current!;
    element.addEventListener('pointerdown', down, { capture: true });
    canvas.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      element.removeEventListener('pointerdown', down, { capture: true });
      canvas.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      for (const part of model.children) disposePart(part);
      orbit.dispose();
      view.current = null;
    };
  }, []);

  const massing = drag ? draggedBy(building, kit, drag).massing : building.massing!;
  useEffect(() => {
    const current = view.current!;
    const { model, orbit } = current;
    for (const part of [...model.children]) {
      disposePart(part);
      model.remove(part);
    }
    const heads = new Map(massing.blocks.map((block) => [block.id, blockHeight(block, kit)]));
    const blocks = massing.blocks.map(({ id }) => id);
    for (const { item, positions } of massingMesh(massing, heads, exteriorOpeningFrames(massing, kit))) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
      const selected = same(item, selection);
      const color = selected ? new THREE.Color(BUILDING_PLAN_SELECTION_HEX)
        : itemColor(item, item.kind === 'block' ? blocks.indexOf(item.id) : 0);
      // Blocks overlap as separate solids; where their faces lie in one plane, later blocks and the selection win.
      // Hole floors and opening marks lie on top of them all.
      const order = item.kind !== 'block' ? blocks.length + 1 : selected ? blocks.length : blocks.indexOf(item.id);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, flatShading: true, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -order, polygonOffsetUnits: -order }));
      mesh.userData.item = item;
      model.add(mesh);
      model.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25),
        new THREE.LineBasicMaterial({ color: selected ? BUILDING_PLAN_SELECTION_HEX : BUILDING_PLAN_WALL_HEX })));
    }
    const block = selection?.kind === 'block' ? massing.blocks.find(({ id }) => id === selection.id) : undefined;
    if (block && tool === 'select') {
      const handles = blockHandles(block, heads.get(block.id)!);
      for (const [handle, at] of Object.entries(handles)) {
        // Handles show through the roof, so they can be grabbed from any side.
        const knob = new THREE.Mesh(new THREE.SphereGeometry(HANDLE_SIZE, 16, 8),
          new THREE.MeshBasicMaterial({ color: BUILDING_PLAN_LABEL_HEX, depthTest: false }));
        knob.position.set(...at);
        knob.renderOrder = 1;
        knob.userData = { handle, block: block.id };
        model.add(knob);
      }
    }
    // Ground a tile wider than the massing all round, and the plan bounds that blocks and holes stay inside.
    const left = Math.min(...massing.blocks.map(({ x }) => x)) - 1;
    const top = Math.min(...massing.blocks.map(({ y }) => y)) - 1;
    const right = Math.max(...massing.blocks.map(({ x, width }) => x + width)) + 1;
    const bottom = Math.max(...massing.blocks.map(({ y, depth }) => y + depth)) + 1;
    model.add(new THREE.Mesh(new THREE.PlaneGeometry(right - left, bottom - top).rotateX(-Math.PI / 2)
      .translate((left + right) / 2, -0.01, (top + bottom) / 2), new THREE.MeshLambertMaterial({ color: BUILDING_PLAN_WALL_HEX })));
    const { width, depth } = building;
    model.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
      [[0, 0], [width, 0], [width, depth], [0, depth]].map(([x, y]) => new THREE.Vector3(x, 0.01, y))),
    new THREE.LineBasicMaterial({ color: BUILDING_PLAN_SELECTION_HEX, transparent: true, opacity: 0.5 })));
    if (current.framed) orbit.render();
    else {
      orbit.frame();
      current.framed = true;
    }
  }, [massing, kit, selection, tool, building]);

  const doorMissing = tool === 'door' && !unlinkedDoors(building).length;

  return (
    <Box h="full" display="flex" flexDirection="column">
      <Box ref={host} flex={1} minH="240px" />
      {doorMissing && (
        <Text px={4} py={2} fontSize="xs" color="editorMutedText">
          Add a door to the interior plan first; this places its outside end.
        </Text>
      )}
    </Box>
  );
}

function disposePart(part: THREE.Object3D) {
  const { geometry, material } = part as THREE.Mesh;
  geometry.dispose();
  (material as THREE.Material).dispose();
}
