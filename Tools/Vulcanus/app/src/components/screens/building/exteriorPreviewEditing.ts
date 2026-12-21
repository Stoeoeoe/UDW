import type { Building, BuildingMassing } from '../../../types/building';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { blockHeight, exteriorOpeningFrames, exteriorProblems, openingCentre, roofHeightAt } from '../../../lib/buildings/exterior';
import { wallEdgeAt, withArea, withOpeningAt, type MassingItem } from '../../../lib/buildings/massingEdit';
import { HEIGHT_STEP, withDraggedHeight } from '../../../lib/buildings/massingElevation';
import { standsOnTiles } from '../../../lib/buildings/kitAppearance';
import type { ExteriorEditing, ExteriorHandle } from './ExteriorSelectionOverlay';
import type { PlanSelection } from './PlanCanvas';

type Point = { x: number; y: number };
type Bounds = Point & { width: number; depth: number };
const zero = { x: 0, y: 0 };

const groundHandle = (bounds: Bounds, step: number, name: string, move: (to: Point) => void): ExteriorHandle => {
  const snap = (n: number) => Math.max(0, Math.round(n / step) * step);
  return {
    kind: 'move', name, step, at: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.depth / 2 },
    edit: ({ x, y }) => {
      const to = { x: x ? snap(bounds.x + x) : bounds.x, y: y ? snap(bounds.y + y) : bounds.y };
      const offset = { x: to.x - bounds.x, y: to.y - bounds.y };
      return { offset, commit: () => { if (offset.x || offset.y) move(to); } };
    },
  };
};

export function exteriorSelection(
  building: Building, kit: ArchitectureKit, selection: PlanSelection,
  onSelect: (selection: PlanSelection) => void, onMove: (massing: BuildingMassing) => void, onRefuse: (problem: string) => void,
): ExteriorEditing {
  const massing = building.massing!;
  const select: ExteriorEditing['onSelect'] = (key) => {
    if (!key) return onSelect(null);
    const colon = key.indexOf(':');
    const id = key.slice(colon + 1);
    switch (key.slice(0, colon)) {
      case 'entrance': return onSelect({ kind: 'entrance' });
      case 'door': return onSelect({ kind: 'door', id });
      case 'window': return onSelect({ kind: 'window', id });
      case 'block': return onSelect({ kind: 'block', id });
      case 'feature': return onSelect({ kind: 'feature', id });
      case 'facade-window-rule': return onSelect({ kind: 'facade-window-rule', id });
    }
  };
  const block = selection?.kind === 'block' ? massing.blocks.find(({ id }) => id === selection.id) : undefined;
  const featureId = selection?.kind === 'feature' ? selection.id : block?.feature;
  const feature = massing.features?.find(({ id }) => id === featureId);
  if (feature) {
    const module = kit.appearance.modules.find(({ id }) => id === feature.module);
    if (!module) return { onSelect: select };
    const stamped = massing.blocks.find(({ feature: id }) => id === feature.id);
    const bounds = { x: feature.x, y: feature.y, width: stamped?.width ?? module.width, depth: stamped?.depth ?? module.depth };
    const step = standsOnTiles(module) ? 1 : 0.25;
    return { onSelect: select, selected: { id: `feature:${feature.id}`, bounds, handles: [
      groundHandle(bounds, step, `Move ${module.name}`, (to) => onMove(stamped ? withArea(massing, 'block', { ...stamped, ...to }) : {
        ...massing, features: massing.features!.map((entry) => entry.id === feature.id ? { ...entry, ...to } : entry),
      })),
    ] } };
  }
  if (block) {
    const head = blockHeight(block, kit);
    const pitched = block.roof.kind !== 'flat';
    const heightAt = { x: block.x + block.width / 2, y: block.y + block.depth / 2 };
    const validMove = (next: BuildingMassing) => {
      const [problem] = exteriorProblems({ ...building, massing: next }, kit);
      if (problem) onRefuse(problem);
      else onMove(next);
    };
    const resize: ExteriorHandle = {
      kind: 'height', name: pitched ? `Adjust roof rise for ${block.id}` : `Adjust wall height for ${block.id}`,
      at: { x: heightAt.x, y: heightAt.y - roofHeightAt(block, head, heightAt) }, step: HEIGHT_STEP,
      edit: ({ y }) => {
        const next = withDraggedHeight(block, pitched ? 'roof' : 'wall', head, -y);
        const heightDelta = y ? (next.roof.kind !== 'flat' && block.roof.kind !== 'flat'
          ? next.roof.rise - block.roof.rise : next.height! - head) : 0;
        return { offset: { x: 0, y: -heightDelta }, heightDelta, commit: () => {
          if (heightDelta) validMove({ ...massing, blocks: massing.blocks.map((entry) => entry === block ? next : entry) });
        } };
      },
    };
    return { onSelect: select, selected: { id: `block:${block.id}`, bounds: block, handles: [
      groundHandle(block, 1, `Move block ${block.id}`, (to) => validMove(withArea(massing, 'block', { ...block, ...to }))), resize,
    ] } };
  }
  if (selection?.kind === 'facade-window-rule')
    return { onSelect: select, selected: { id: `facade-window-rule:${selection.id}` } };

  if (selection?.kind !== 'entrance' && selection?.kind !== 'door' && selection?.kind !== 'window') return { onSelect: select };
  const id = selection.kind === 'entrance' ? massing.entrance.id : selection.id;
  const key = `${selection.kind}:${id}`;
  const opening = exteriorOpeningFrames(massing, kit).find((entry) => entry.kind === selection.kind && entry.id === id);
  if (!opening) return { onSelect: select };
  if (opening.pickId?.startsWith('feature:')) return { onSelect: select, selected: { id: opening.pickId } };
  const { side } = opening;
  const horizontal = side === 'north' || side === 'south';
  const edge = horizontal ? opening.y + Number(side === 'south') : opening.x + Number(side === 'east');
  const along = openingCentre(opening);
  const window = selection.kind === 'window';
  const item: MassingItem = selection.kind === 'entrance' ? { kind: 'entrance' } : { kind: selection.kind, id };
  const edits = new Map<number, ReturnType<ExteriorHandle['edit']>>();
  const handle: ExteriorHandle = {
    kind: 'move', name: selection.kind === 'entrance' ? 'Move entrance' : `Move ${selection.kind} ${id}`, step: window ? 0.5 : 1,
    at: { x: horizontal ? along : edge, y: (horizontal ? edge : along) - opening.bottom - opening.height / 2 },
    edit: (delta) => {
      const by = horizontal ? delta.x : delta.y;
      const point = horizontal ? { x: along + by, y: edge } : { x: edge, y: along + by };
      const spot = wallEdgeAt(massing, point, window, side);
      if (!spot) return { offset: zero, problem: 'No wall here' };
      const shift = openingCentre(spot) - along;
      if (!shift) return { offset: zero };
      const previous = edits.get(shift);
      if (previous) return previous;
      const next = withOpeningAt(massing, item, spot);
      const [problem] = exteriorProblems({ ...building, massing: next }, kit);
      const edit = problem ? { offset: zero, problem: 'Opening cannot fit here', commit: () => onRefuse(problem) } :
        { offset: horizontal ? { x: shift, y: 0 } : { x: 0, y: shift }, commit: () => onMove(next) };
      edits.set(shift, edit);
      return edit;
    },
  };
  return { onSelect: select, selected: { id: key, handles: [handle] } };
}
