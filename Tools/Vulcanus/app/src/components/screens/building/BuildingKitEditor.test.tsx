import { ChakraProvider } from '@chakra-ui/react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import manifest from '../../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import { theme } from '../../../theme';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { watchBuildingKits } from '../../../store/watchBuildingKits';
import { parseArchitectureKit } from '../../../lib/buildings/architectureKit';
import { chooseKitManifest, loadKit } from '../../../lib/buildings/kitAssets';
import { BuildingKitEditor } from './BuildingKitEditor';
import type { BuildingKit } from '../../../types/building';

vi.mock('../../../lib/buildings/kitAssets', () => ({
  chooseKitManifest: vi.fn(async () => 'assets/kits/mediterranean/manifest.json'),
  loadKit: vi.fn(),
}));

vi.mock('./ArchitecturePreview', () => ({
  ArchitecturePreview: ({ pieceId }: { pieceId: string }) => <div>Preview: {pieceId}</div>,
}));

const document: BuildingKit = {
  formatVersion: 1,
  id: 'base:mediterranean',
  name: 'Mediterranean',
  source: 'assets/kits/mediterranean/manifest.json',
};
const kit = parseArchitectureKit(document.source, manifest);

beforeEach(() => {
  useEditorStore.setState({
    projectPath: 'C:/project',
    buildingKits: [document],
    savedBuildingKits: { [document.id]: document },
    buildingKitPast: {},
    buildingKitFuture: {},
  });
  useResolvedKitsStore.setState({
    kits: { [document.id]: { status: 'ready', kit } },
    sources: { [document.id]: document.source },
  });
});

afterEach(() => {
  cleanup();
  vi.mocked(loadKit).mockReset();
});

const show = () =>
  render(
    <ChakraProvider theme={theme}>
      <BuildingKitEditor kitId={document.id} />
    </ChakraProvider>,
  );

describe('3D kit editor', () => {
  it('edits roof shade variation through kit history', () => {
    const { container } = show();
    fireEvent.click(screen.getByText('Roof', { exact: true }));
    const shadeInput = () => container.querySelector<HTMLInputElement>('input[aria-label="Roof shade variation (%)"]')!;
    const field = shadeInput();
    fireEvent.change(field, { target: { value: '6' } });
    fireEvent.blur(field);
    expect(useEditorStore.getState().buildingKits[0].appearance?.roof.shadeVariation).toBe(6);
    act(() => useEditorStore.getState().undoBuildingKit(document.id));
    expect(shadeInput()).toHaveValue(0);
  });

  it('previews the selected mesh and lets authors pick a manifest', async () => {
    show();
    fireEvent.change(screen.getByRole('combobox', { name: 'Architecture piece' }), {
      target: { value: 'arched_doorway' },
    });
    expect(screen.getByText('Preview: arched_doorway')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose…' }));
    await waitFor(() => expect(chooseKitManifest).toHaveBeenCalledWith('C:/project'));
  });

  it('reloads the manifest only when the kit source changes', async () => {
    vi.mocked(loadKit).mockResolvedValue(kit);
    const stop = watchBuildingKits();
    try {
      act(() => useEditorStore.getState().updateBuildingKit(document.id, { name: 'Renamed' }));
      expect(loadKit).not.toHaveBeenCalled();
      act(() =>
        useEditorStore
          .getState()
          .updateBuildingKit(document.id, { source: 'assets/kits/other/manifest.json' }),
      );
      await waitFor(() =>
        expect(useResolvedKitsStore.getState().kits[document.id]?.status).toBe('ready'),
      );
      expect(loadKit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ source: 'assets/kits/other/manifest.json' }),
      );
    } finally {
      stop();
    }
  });

  it('shows why a manifest could not be read', async () => {
    useResolvedKitsStore.getState().reset();
    vi.mocked(loadKit).mockRejectedValue(new Error('File not found'));
    const stop = watchBuildingKits();
    try {
      show();
      expect(await screen.findByRole('alert')).toHaveTextContent('File not found');
    } finally {
      stop();
    }
  });
});
