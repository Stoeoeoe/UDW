import { beforeEach, describe, expect, it } from 'vitest';
import { castDraft } from 'immer';
import { paintableGround, type Palette } from '../../../../lib/terrainPalette';
import { useEditorStore } from '../../../../store/useEditorStore';
import { useTerrainStore } from '../../../../store/useTerrainStore';
import type { Layer, Map as GameMap } from '../../../../types/schema';
import { activateOutdoorMode } from './outdoorModes';

const layer = (id: string, kind: Layer['kind']): Layer => ({ id, name: id, kind, visible: true, locked: false, opacity: 1, zOrder: 0 });
const outdoorMap = {
  id: 'test', name: 'Test', format: 'outdoor', width: 4, height: 4,
  layers: [layer('ground', 'terrain'), layer('things', 'object')],
} as unknown as GameMap;
const surface = (material: string, mapTerrainIds: string[]) =>
  ({ id: `test:${material.toLowerCase()}`, material, mapTerrainIds, tiles: `assets/${material}.png` });
const palette = {
  id: 'test:palette',
  surfaces: [surface('Sand', ['sand', 'old-sand']), surface('Mud', []), surface('ForestFloor', ['forest-floor'])],
} as unknown as Palette;
const editor = () => useEditorStore.getState();

describe('outdoor modes', () => {
  beforeEach(() => {
    useTerrainStore.setState({ palette });
    useEditorStore.setState({ currentMap: castDraft(outdoorMap), selectedLayerId: 'ground', selectedTerrainId: null, activeTool: 'select' });
  });

  it('keeps the select tool while the selected layer changes', () => {
    activateOutdoorMode('select');
    editor().selectLayer('things');
    editor().selectLayer('ground');
    expect(editor().activeTool).toBe('select');
  });

  it('takes the tool from the layer on an indoor map', () => {
    useEditorStore.setState({ currentMap: castDraft({ ...outdoorMap, format: 'indoor' } as GameMap) });
    editor().selectLayer('things');
    expect(editor().activeTool).toBe('objectPlace');
  });

  it('paints ground the palette has', () => {
    useEditorStore.setState({ selectedTerrainId: 'gone' });
    activateOutdoorMode('ground');
    expect([editor().activeTool, editor().selectedTerrainId]).toEqual(['terrain', 'sand']);
    editor().setSelectedTerrain('forest-floor');
    activateOutdoorMode('ground');
    expect(editor().selectedTerrainId).toBe('forest-floor');
  });

  it('lists the surfaces that have a map terrain id under their own names', () => {
    expect(paintableGround(palette).map(({ id, name }) => [id, name])).toEqual([['sand', 'Sand'], ['forest-floor', 'Forest Floor']]);
  });
});
