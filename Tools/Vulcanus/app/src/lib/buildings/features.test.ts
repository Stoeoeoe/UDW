import { expect, it } from 'vitest';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import mediterraneanKit from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/mediterranean.kit.json';
import desertDocument from '../../../../../../Assets/Vulcan/0204project/Architecture/Middle Eastern/middle-eastern.kit.json';
import chapelHouse from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/chapel.building.json';
import type { Building } from '../../types/building';
import { parseArchitectureKit } from './architectureKit';
import { assembleExterior, exteriorProblems } from './exterior';
import { libraryMaterials } from './materialLibrary.fixture';
import { appearanceProblems, appearanceSchema, defaultKitAppearance } from './kitAppearance';
import { stampFeature, withFeature } from './features';
import { withoutFeature } from './massingEdit';
import { farmhouse } from './farmhouse.fixture';

const { modules } = appearanceSchema.parse({ ...defaultKitAppearance, modules: [{
  id: 'tower', name: 'Tower', width: 2, depth: 2, storeys: 2, height: 6, roof: { kind: 'gable', ridge: 'y', rise: 1 },
  windows: [{ id: 'front', x: 1, y: 1, side: 'south', size: 'small', bottom: 4 }] }] });
const [tower] = modules;

it('stamps a module as a block and its windows, and restamps them when it moves', () => {
  const massing = farmhouse().massing!;
  const { massing: placed, id } = withFeature(massing, tower);
  const first = massing.blocks[0];
  expect(placed.features).toEqual([{ id, module: 'tower', x: first.x, y: first.y + first.depth }]);
  expect(placed.blocks.find((block) => block.feature === id)).toMatchObject({
    id, width: 2, depth: 2, storeys: 2, height: 6, roof: { kind: 'gable', ridge: 'y', rise: 1 } });
  expect(placed.windows!.find((window) => window.feature === id)).toMatchObject({
    id: `${id}-front`, x: first.x + 1, y: first.y + first.depth + 1, side: 'south', size: 'small', bottom: 4 });
  // Moving restamps: nothing is left at the old place and nothing is doubled.
  const moved = stampFeature(placed, tower, { id, module: 'tower', x: 0, y: 0 });
  expect(moved.blocks).toHaveLength(placed.blocks.length);
  expect(moved.windows).toHaveLength(placed.windows!.length);
  expect(moved.blocks.find((block) => block.feature === id)).toMatchObject({ x: 0, y: 0 });
  expect(moved.windows!.find((window) => window.feature === id)).toMatchObject({ x: 1, y: 1 });
  // Removing takes the block, windows and record, and leaves the rest as authored.
  const removed = withoutFeature(placed, id);
  expect(removed.features).toEqual([]);
  expect(removed.blocks).toEqual(massing.blocks);
  expect(removed.windows).toEqual(massing.windows);
});

it("stamps the Mediterranean kit's belfry into exactly the chapel's authored massing", () => {
  const chapel = chapelHouse as Building;
  const kit = { ...parseArchitectureKit(mediterraneanKit.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(mediterraneanKit.appearance) };
  const belfry = kit.appearance.modules.find(({ id }) => id === 'belfry')!;
  const feature = chapel.massing!.features![0];
  expect(stampFeature(withoutFeature(chapel.massing!, feature.id), belfry, feature)).toEqual(chapel.massing);
  expect(exteriorProblems(chapel, kit)).toEqual([]);
  // A kit without the module says so.
  const desertKit = { ...parseArchitectureKit(desertDocument.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(desertDocument.appearance) };
  expect(exteriorProblems(chapel, desertKit)).toContain('The kit has no module belfry, placed as belfry.');
});

it('stands the pieces of an open module without a block, and flags a piece the kit lacks', () => {
  const kit = { ...parseArchitectureKit(mediterraneanKit.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(mediterraneanKit.appearance) };
  const portico = kit.appearance.modules.find(({ id }) => id === 'portico')!;
  const building = farmhouse();
  const placed = stampFeature(building.massing!, portico, { id: 'porch', module: 'portico', x: 2, y: 5 });
  expect(placed.blocks).toEqual(building.massing!.blocks);
  const depth = Math.max(...placed.blocks.map(({ y, depth: d }) => y + d));
  const columns = assembleExterior({ ...building, massing: placed }, kit).filter(({ id }) => id === 'doric_column');
  expect(columns.map(({ position }) => position)).toEqual([[2.5, 0, 6 - depth], [5.5, 0, 6 - depth]]);
  expect(appearanceProblems(kit.appearance, kit)).toEqual([]);
  const missing = appearanceSchema.parse({ ...kit.appearance, modules: [{ ...portico, pieces: [{ id: 'a', piece: 'no_such_piece', x: 0, y: 0 }] }] });
  expect(appearanceProblems(missing, kit)).toContain('Module Portico stands missing piece no_such_piece.');

  // An open module may stand between tiles; one that stamps a block may not.
  const between = stampFeature(building.massing!, portico, { id: 'porch', module: 'portico', x: 2.25, y: 5.5 });
  expect(exteriorProblems({ ...building, massing: between }, kit)).toEqual([]);
  const shifted = assembleExterior({ ...building, massing: between }, kit).filter(({ id }) => id === 'doric_column');
  expect(shifted.map(({ position }) => position[0])).toEqual([2.75, 5.75]);
  const withTower = { ...kit, appearance: { ...kit.appearance, modules: [...kit.appearance.modules, tower] } };
  const towered = stampFeature(building.massing!, tower, { id: 'tower', module: 'tower', x: 6.5, y: 0 });
  expect(exteriorProblems({ ...building, massing: towered }, withTower))
    .toContain('Feature tower stamps a block or windows, so it stands on whole tiles.');
});
