import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../useEditorStore';
import { useSaveStore } from '../../lib/saveManager';
import { fileSystem } from '../../lib/fileSystem';
import type { BuildingMaterial } from '../../lib/buildings/buildingMaterial';

vi.mock('../../lib/fileSystem', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../lib/fileSystem')>();
  return {
    ...original,
    fileSystem: { ...original.fileSystem, saveJson: vi.fn(async () => {}), deleteJson: vi.fn() },
  };
});

const plaster: BuildingMaterial = {
  formatVersion: 1,
  id: 'test:plaster',
  name: 'Plaster',
  category: 'wall',
  texture: 'materials/plaster.aseprite',
  tilePixels: [32, 32],
};
const beam: BuildingMaterial = {
  formatVersion: 1,
  id: 'test:beam',
  name: 'Beam',
  category: 'structure',
  texture: 'materials/beam.aseprite',
  tilePixels: [32, 16],
  borderPixels: 1,
};
const unit = (id: string) => `material:${id}`;
const isDirty = (id: string) => useSaveStore.getState().saveUnits[unit(id)]?.dirty ?? false;

describe('material store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(fileSystem.saveJson).mockClear();
    useSaveStore.getState().reset();
    useEditorStore.setState({
      materials: [plaster, beam],
      savedMaterials: { [plaster.id]: plaster, [beam.id]: beam },
      materialPast: {},
      materialFuture: {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves one material and leaves the other one dirty', async () => {
    useEditorStore.getState().updateMaterial(plaster.id, { name: 'Lime plaster' });
    useEditorStore.getState().updateMaterial(beam.id, { tilePixels: [48, 16] });

    await useEditorStore.getState().saveMaterial(plaster.id);

    expect(vi.mocked(fileSystem.saveJson)).toHaveBeenCalledOnce();
    const [folder, file, data] = vi.mocked(fileSystem.saveJson).mock.calls[0];
    expect([folder, file]).toEqual(['materials', 'test:plaster.material.json']);
    expect(data).toMatchObject({ name: 'Lime plaster', $schema: expect.stringContaining('material.schema.json') });
    expect(isDirty(plaster.id)).toBe(false);
    expect(isDirty(beam.id)).toBe(true);
  });

  it('undoes back to the saved material and clears its dirty mark', () => {
    const store = useEditorStore.getState();
    store.updateMaterial(plaster.id, { category: 'floor' });
    expect(isDirty(plaster.id)).toBe(true);

    store.undoMaterial(plaster.id);
    expect(useEditorStore.getState().materials[0]).toEqual(plaster);
    expect(isDirty(plaster.id)).toBe(false);

    store.redoMaterial(plaster.id);
    expect(useEditorStore.getState().materials[0].category).toBe('floor');
  });

  it('refuses to save a material without a texture or with a ridge cap that has no border', async () => {
    const store = useEditorStore.getState();
    store.updateMaterial(plaster.id, { texture: '', ridgeCap: beam.id });
    store.updateMaterial(beam.id, { borderPixels: undefined });

    await store.saveMaterial(plaster.id);

    expect(fileSystem.saveJson).not.toHaveBeenCalled();
    expect(useSaveStore.getState().saveUnits[unit(plaster.id)]?.error).toBe(
      'The material needs a texture. Ridge cap Beam needs a border.',
    );
  });

  it('restores the saved material on discard', () => {
    useEditorStore.getState().updateMaterial(beam.id, { name: 'Oak' });
    useEditorStore.getState().discardMaterial(beam.id);
    expect(useEditorStore.getState().materials[1]).toEqual(beam);
    expect(isDirty(beam.id)).toBe(false);
  });
});
