import React from 'react';
import { Badge, Box, HStack, Text, VStack } from '@chakra-ui/react';
import { WarningIcon } from '@chakra-ui/icons';
import type { Node, NodeProps } from '@xyflow/react';
import { GraphExecutionPort, GraphNodeFrame } from '../../common/graph/GraphNodeFrame';
import { StartsQuestBadges } from './StartsQuestBadges';
import { optionPin } from './dialogueGraph';
import type { DialogueNode } from '../../../types/schema';

export type DialogueViewNode = Node<
  {
    node: DialogueNode;
    isStart: boolean;
    speakerName?: string;
    brokenRef: boolean;
    missingMsgKey: boolean;
    onCommentTextChange: (nodeId: string, text: string) => void;
  },
  'dialogue'
>;

const CATEGORY_BY_TYPE = {
  line: 'value',
  choice: 'quest-step',
  action: 'action',
  jump: 'flow',
  comment: undefined,
} as const;

const TITLE_BY_TYPE: Record<DialogueNode['type'], string> = {
  line: 'Line',
  choice: 'Choice',
  action: 'Lua Action',
  jump: 'Jump',
  comment: 'Comment',
};

export const DialogueGraphNode: React.FC<NodeProps<DialogueViewNode>> = ({ data, selected }) => {
  const { node, isStart, speakerName, brokenRef, missingMsgKey, onCommentTextChange } = data;

  if (node.type === 'comment') {
    return (
      <GraphNodeFrame
        title="Comment"
        subtitle={node.id}
        annotation
        selected={selected}
        comment={node.text}
        onCommentChange={(value) => onCommentTextChange(node.id, value ?? '')}
      />
    );
  }

  return (
    <GraphNodeFrame
      title={TITLE_BY_TYPE[node.type]}
      subtitle={node.id}
      category={CATEGORY_BY_TYPE[node.type]}
      selected={selected}
    >
      <HStack className="cutscene-graph-execution" justify="space-between">
        <GraphExecutionPort direction="target" id="in" label="In" />
        {node.type !== 'choice' && (
          <GraphExecutionPort
            direction="source"
            id="next"
            label={node.type === 'jump' ? 'Target' : 'Next'}
          />
        )}
      </HStack>

      <VStack p={3} align="stretch" spacing={2}>
        {(isStart || missingMsgKey || brokenRef) && (
          <HStack spacing={1} wrap="wrap">
            {isStart && (
              <Badge colorScheme="teal" fontSize="9px">
                START
              </Badge>
            )}
            {missingMsgKey && (
              <Badge colorScheme="orange" fontSize="9px">
                <WarningIcon boxSize="8px" mr={1} />
                msgKey
              </Badge>
            )}
            {brokenRef && (
              <Badge colorScheme="red" fontSize="9px">
                broken ref
              </Badge>
            )}
          </HStack>
        )}

        {node.type === 'line' && (
          <VStack align="stretch" spacing={1}>
            {(node.speaker || node.emotion) && (
              <HStack spacing={1} wrap="wrap">
                {node.speaker && (
                  <Badge colorScheme="blue" fontSize="9px">
                    {speakerName || node.speaker}
                  </Badge>
                )}
                {node.emotion && (
                  <Badge colorScheme="cyan" variant="subtle" fontSize="9px">
                    {node.emotion}
                  </Badge>
                )}
              </HStack>
            )}
            <Text fontSize="xs" noOfLines={3} lineHeight="1.4">
              {node.text || (
                <Text as="span" color="editorMutedText" fontStyle="italic">
                  (empty line)
                </Text>
              )}
            </Text>
          </VStack>
        )}

        {node.type === 'action' && (
          <Box>
            <Text fontSize="xs" fontFamily="mono" noOfLines={3} color="green.200">
              {node.lua || '(empty script)'}
            </Text>
            <StartsQuestBadges lua={node.lua} />
          </Box>
        )}

        {node.type === 'jump' && (
          <HStack spacing={1} fontSize="xs" fontFamily="mono">
            <Text color="yellow.300">{'->'}</Text>
            <Text noOfLines={1}>
              {node.targetDialogueId
                ? `${node.targetDialogueId} > ${node.targetNodeId || '?'}`
                : node.targetNodeId || '(no target)'}
            </Text>
            {node.targetDialogueId && (
              <Badge colorScheme="orange" fontSize="8px">
                ext
              </Badge>
            )}
          </HStack>
        )}
      </VStack>

      {node.type === 'choice' &&
        node.options.map((option, index) => (
          <HStack
            key={option.id}
            className="cutscene-graph-execution"
            justify="flex-end"
            spacing={2}
          >
            {option.condition?.trim() && (
              <Badge colorScheme="yellow" fontSize="8px">
                if
              </Badge>
            )}
            <GraphExecutionPort
              direction="source"
              id={optionPin(option.id)}
              label={`${index + 1}. ${option.text || '(empty)'}`}
            />
          </HStack>
        ))}
    </GraphNodeFrame>
  );
};
