import './GraphEditor.css';
import '@xyflow/react/dist/style.css';
import type { ReactNode } from 'react';
import { Box, Flex } from '@chakra-ui/react';
import { GraphEditorToolbar } from './GraphEditorToolbar';
import { GraphNodePicker, type GraphChoice } from './GraphNodePicker';
import type { useGraphEditor } from './useGraphEditor';
import type { Node } from '@xyflow/react';

/** Shared focus boundary, context picker and canvas surface. */
export function GraphEditorShell<T extends GraphChoice, N extends Node>({
  editor,
  choices,
  onInsert,
  canPaste = false,
  toolbar,
  children,
}: {
  editor: ReturnType<typeof useGraphEditor<N>>;
  choices: T[];
  onInsert?: (choice: T) => void;
  canPaste?: boolean;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Flex direction="column" h="full" minH={0}>
      {toolbar ?? (
        <GraphEditorToolbar
          disabled={editor.disabled}
          selection={editor.hasEditableSelection}
          canPaste={canPaste}
          supports={editor.supportsCommand}
          run={editor.command}
        />
      )}
      <Box ref={editor.root} {...editor.rootProps} className="cutscene-graph-canvas" flex={1}>
        {children}
        {editor.picker && onInsert && (
          <GraphNodePicker
            key={`${editor.picker.x}:${editor.picker.y}:${editor.picker.from?.nodeId ?? ''}`}
            x={editor.picker.x}
            y={editor.picker.y}
            choices={choices}
            onInsert={onInsert}
            onClose={() => editor.setPicker(undefined)}
          />
        )}
      </Box>
    </Flex>
  );
}
