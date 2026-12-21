import React from 'react';
import { Box, Button, ButtonGroup, Flex, Text, VStack } from '@chakra-ui/react';
import { ResizableEditorLayout } from '../common/ResizableEditorLayout';
import { DialogueGraphEditor } from './DialogueGraphEditor';
import { DialogueNodeInspector } from './DialogueNodeInspector';
import { DialogueTimeline } from './DialogueTimeline';
import { useDialogueEditorController } from './useDialogueEditorController';

export const DialogueEditor: React.FC = () => {
  const controller = useDialogueEditorController();

  const content = (
    <VStack align="stretch" spacing={0} h="full" bg="editorWorkspaceBg">
      <Flex
        align="center"
        justify="space-between"
        px={3}
        py={1.5}
        borderBottomWidth="1px"
        borderColor="editorBorderSubtle"
        bg="editorPanelBg"
        flexShrink={0}
      >
        <Text fontSize="xs" fontWeight="semibold" color="editorMutedText" noOfLines={1}>
          {controller.selectedDialogue?.name ?? 'Dialogue'}
        </Text>
        <ButtonGroup size="xs" isAttached variant="outline" aria-label="Dialogue view mode">
          <Button
            colorScheme={controller.viewMode === 'node' ? 'blue' : undefined}
            variant={controller.viewMode === 'node' ? 'solid' : 'outline'}
            aria-pressed={controller.viewMode === 'node'}
            onClick={() => controller.setViewMode('node')}
          >
            Node
          </Button>
          <Button
            colorScheme={controller.viewMode === 'timeline' ? 'blue' : undefined}
            variant={controller.viewMode === 'timeline' ? 'solid' : 'outline'}
            aria-pressed={controller.viewMode === 'timeline'}
            onClick={() => controller.setViewMode('timeline')}
          >
            Timeline
          </Button>
        </ButtonGroup>
      </Flex>

      <Box flex={1} minH={0}>
        {controller.viewMode === 'node' ? (
          <DialogueGraphEditor
            dialogue={controller.selectedDialogue}
            characters={controller.characters}
            selectedNodeId={controller.selectedNodeId}
            setSelectedNodeId={controller.setSelectedNodeId}
            brokenReferenceNodeIds={controller.brokenReferenceNodeIds}
            duplicateMsgKeys={controller.duplicateMsgKeys}
            applyDialogueMutation={controller.applyDialogueMutation}
          />
        ) : (
          <DialogueTimeline
            selectedDialogue={controller.selectedDialogue}
            selectedNodeId={controller.selectedNodeId}
            setSelectedNodeId={controller.setSelectedNodeId}
            expandedActionNodeIds={controller.expandedActionNodeIds}
            setExpandedActionNodeIds={controller.setExpandedActionNodeIds}
            isTimelineHeaderCollapsed={controller.isTimelineHeaderCollapsed}
            setIsTimelineHeaderCollapsed={controller.setIsTimelineHeaderCollapsed}
            brokenReferenceNodeIds={controller.brokenReferenceNodeIds}
            duplicateMsgKeys={controller.duplicateMsgKeys}
            sensors={controller.sensors}
            insertNode={controller.insertNode}
            appendTopLevelNode={controller.appendTopLevelNode}
            appendNodeToBranch={controller.appendNodeToBranch}
            removeNode={controller.removeNode}
            handleDragEnd={controller.handleDragEnd}
          />
        )}
      </Box>
    </VStack>
  );

  return (
    <ResizableEditorLayout
      viewportBackground={false}
      content={content}
      rightPanel={
        <DialogueNodeInspector
          selectedDialogue={controller.selectedDialogue}
          selectedNode={controller.selectedNode}
          characters={controller.characters}
          duplicateMsgKeys={controller.duplicateMsgKeys}
          dialogueNodeTargets={controller.dialogueNodeTargets}
          dialogues={controller.dialogues}
          actionLuaValidation={controller.actionLuaValidation}
          updateSelectedNode={controller.updateSelectedNode}
          updateChoiceOption={controller.updateChoiceOption}
          moveChoiceOption={controller.moveChoiceOption}
          removeChoiceOption={controller.removeChoiceOption}
          addChoiceOption={controller.addChoiceOption}
          setChoiceOptionTarget={controller.setChoiceOptionTarget}
          renameNode={controller.renameNode}
          setStartNode={controller.setStartNode}
          removeSelectedNode={controller.removeSelectedNode}
        />
      }
      rightPanelDefaultSize={28}
    />
  );
};

export default DialogueEditor;
