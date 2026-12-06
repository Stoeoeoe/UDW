import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';
import { useEditorStore } from '../../../store/useEditorStore';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

// Mock Chakra primitives to avoid jsdom CSS parsing issues in tests
vi.mock('@chakra-ui/react', async () => {
  const React = await vi.importActual('react');
  const stubs: Record<string, unknown> = {
    // layout primitives
    Flex: (props: MockProps) => React.createElement('div', props, props.children),
    VStack: (props: MockProps) => React.createElement('div', props, props.children),
    HStack: (props: MockProps) => React.createElement('div', props, props.children),
    Box: (props: MockProps) => React.createElement('div', props, props.children),
    Text: (props: MockProps) => React.createElement('div', props, props.children),
    Heading: (props: MockProps) => React.createElement('div', props, props.children),
    Input: (props: MockProps) => React.createElement('input', props),
    Select: (props: MockProps) => React.createElement('select', props, props.children),
    FormControl: (props: MockProps) => React.createElement('div', props, props.children),
    FormLabel: (props: MockProps) => React.createElement('label', props, props.children),
    Circle: (props: MockProps) => React.createElement('div', props, props.children),
    Button: (props: MockProps) => React.createElement('button', props, props.children),
    IconButton: (props: MockProps) => React.createElement('button', props, props.children),
    Divider: (props: MockProps) => React.createElement('hr', props),
    Badge: (props: MockProps) => React.createElement('span', props, props.children),
    useDisclosure: () => ({
      isOpen: false,
      onOpen: () => {},
      onClose: () => {},
    }),
  };
  // Chakra components the test does not stub render their children, so the editors' layout can grow without
  // breaking the test.
  const passThrough = (props: { children?: unknown }) =>
    React.createElement('div', null, props.children as never);
  return new Proxy(stubs, {
    get: (target, key) =>
      key in target ? target[key as string] : typeof key === 'string' && /^[A-Z]/.test(key) ? passThrough : undefined,
    has: (target, key) => key in target || (typeof key === 'string' && /^[A-Z]/.test(key)),
  });
});

// Mock EditorModal and PropertyDefinitionEditor (heavy components)
vi.mock('../../common/EditorModal', async () => {
  const React = await vi.importActual('react');
  return {
    EditorModal: (props: MockProps) => React.createElement('div', props, props.children),
    default: (props: MockProps) => React.createElement('div', props, props.children),
  };
});

vi.mock('./PropertyDefinitionEditor', async () => {
  const React = await vi.importActual('react');
  return {
    PropertyDefinitionEditor: (props: MockProps) => React.createElement('div', props, null),
  };
});

import EntityEditor from './EntityEditor';

const sampleType = {
  id: 'chest',
  displayName: 'Chest',
  category: 'object' as const,
  icon: '📦',
  placeholderColor: '#3182ce',
  properties: [],
  defaultSize: [1, 1] as [number, number],
};

describe('EntityEditor', () => {
  const mockedStore = useEditorStore as unknown as {
    setState: (state: Record<string, unknown>) => void;
  };

  beforeEach(() => {
    mockedStore.setState({
      entityTypes: [sampleType],
      selectedEntityTypeId: null,
    });
  });

  it('saves an edited display name through updateEntityType', async () => {
    const updateEntityType = vi.fn().mockResolvedValue(undefined);
    mockedStore.setState({
      updateEntityType,
      selectedEntityTypeId: 'chest',
    });

    render(<EntityEditor />);

    const input = await screen.findByDisplayValue('Chest');
    fireEvent.change(input, { target: { value: 'Treasure Chest' } });
    // Edits are kept until saved, as the workspace's save submits the form.
    fireEvent.submit(input.closest('form')!);

    await waitFor(() =>
      expect(updateEntityType).toHaveBeenCalledWith(
        'chest',
        expect.objectContaining({ displayName: 'Treasure Chest' }),
      ),
    );
  });
});
