import { ChakraProvider } from '@chakra-ui/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTestRockTypes, TEST_ROCK_TYPE } from '../../../lib/rockType.fixture';
import { DEFAULT_GAME_LIGHT } from '../../../lib/gameLight';
import { useEditorStore } from '../../../store/useEditorStore';
import { useTerrainStore } from '../../../store/useTerrainStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { theme } from '../../../theme';
import { TerrainEditor } from './TerrainEditor';

// The bake needs WebGL; the preview's drawing is not what these tests check.
vi.mock('../map/bakeRock', () => ({ bakeRock: vi.fn(() => new Promise(() => {})) }));

const createRockType = vi.fn(async () => 'test:new-rock');
const openDocument = vi.fn();

beforeEach(() => {
  loadTestRockTypes();
  useEditorStore.setState({ project: { gameLight: DEFAULT_GAME_LIGHT } as never });
  useTerrainStore.setState({ createRockType, histories: {} });
  useWorkspaceStore.setState({ openDocument } as never);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const show = () => render(<ChakraProvider theme={theme}><TerrainEditor surfaceId={TEST_ROCK_TYPE.id} /></ChakraProvider>);
const rock = () => useTerrainStore.getState().palette!.rockTypes!.find(({ id }) => id === TEST_ROCK_TYPE.id)!;

describe('the rock type editor', () => {
  it('edits the shape and colours, and says when a value is out of range', () => {
    show();
    expect(screen.getByLabelText('Rock type preview')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Layer height in levels (0.25–4)'), { target: { value: '1.5' } });
    expect(rock().layerHeight).toBe(1.5);
    fireEvent.change(screen.getByLabelText('Outline'), { target: { value: '#102030' } });
    expect(rock().outline).toBe('#102030');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(screen.getByLabelText('Ledge share of a layer (0–0.9)'), { target: { value: '2' } });
    expect(screen.getByRole('alert').textContent).toContain('ledge 0–0.9');
  });

  it('edits the plants, droppings and foot', () => {
    show();
    fireEvent.change(screen.getByLabelText('Share of rocks with plants (0–1)'), { target: { value: '0.4' } });
    fireEvent.change(screen.getByLabelText('Share of rocks with bird droppings (0–1)'), { target: { value: '0.2' } });
    fireEvent.change(screen.getByLabelText('Plants, lightest'), { target: { value: '#a0b040' } });
    expect(rock()).toMatchObject({ plants: 0.4, droppings: 0.2 });
    expect(rock().plantRamp[3]).toBe('#a0b040');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(screen.getByLabelText('Ground grows up the foot, in pixels (0–12)'), { target: { value: '2.5' } });
    expect(screen.getByRole('alert').textContent).toContain('whole texels');
  });

  it('creates a new rock type from the open one and opens it', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'New rock type from this' }));
    await waitFor(() => expect(openDocument).toHaveBeenCalled());
    expect(createRockType).toHaveBeenCalledWith(TEST_ROCK_TYPE.id);
    expect(openDocument.mock.calls[0][0]).toMatchObject({ kind: 'terrain', surfaceId: 'test:new-rock' });
  });
});
