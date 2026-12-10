import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Node } from '@xyflow/react';
import { GraphCanvas } from './GraphCanvas';

const capture = vi.hoisted(() => ({ props: {} as any }));
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  ReactFlow: (props: unknown) => {
    capture.props = props;
    return null;
  },
}));
afterEach(cleanup);

it('retains measured dimensions and active drag positions across authored updates', () => {
  const node: Node = {
    id: 'wait',
    position: { x: 0, y: 0 },
    data: {},
  };
  const onChange = vi.fn();
  const view = render(<GraphCanvas nodes={[node]} onNodesChange={onChange} />);
  act(() =>
    capture.props.onNodesChange([
      { id: node.id, type: 'dimensions', dimensions: { width: 300, height: 180 } },
      { id: node.id, type: 'position', position: { x: 50, y: 20 }, dragging: true },
    ]),
  );
  view.rerender(<GraphCanvas nodes={[{ ...node, selected: true }]} onNodesChange={onChange} />);
  expect(capture.props.nodes[0]).toMatchObject({
    measured: { width: 300, height: 180 },
    position: { x: 50, y: 20 },
    selected: true,
  });
  act(() =>
    capture.props.onNodesChange([
      { id: node.id, type: 'position', position: { x: 80, y: 40 }, dragging: false },
    ]),
  );
  view.rerender(
    <GraphCanvas nodes={[{ ...node, position: { x: 80, y: 40 } }]} onNodesChange={onChange} />,
  );
  expect(capture.props.nodes[0]).toMatchObject({
    measured: { width: 300, height: 180 },
    position: { x: 80, y: 40 },
    dragging: false,
  });
  expect(onChange).toHaveBeenCalledTimes(2);
});
