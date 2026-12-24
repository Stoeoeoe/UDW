import { Button, Menu, MenuButton, MenuDivider, MenuItem, MenuList } from '@chakra-ui/react';
import { createWorkspaceScreenDocument } from '../../lib/workspaceRouting';
import { useEditorStore } from '../../store/useEditorStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { WorkspaceDocument } from '../../types/workspace';

const tools: (WorkspaceDocument | 'divider')[] = [
  createWorkspaceScreenDocument('island-planning'),
  createWorkspaceScreenDocument('terrain'),
  createWorkspaceScreenDocument('kit-global'),
  createWorkspaceScreenDocument('scripting'),
  createWorkspaceScreenDocument('data'),
  'divider',
  { kind: 'configuration', label: 'Configuration', saveUnitId: 'configuration', configTab: 'terrain' },
  { kind: 'settings', label: 'Settings', saveUnitId: 'settings' },
];

/** The screens that belong to the project as a whole rather than to a resource in a folder. */
export const ToolsMenu = () => {
  const loaded = useEditorStore((state) => state.resourcesLoaded);
  const openDocument = useWorkspaceStore((state) => state.openDocument);
  const activateTab = useWorkspaceStore((state) => state.activateTab);
  return (
    <Menu gutter={8} isLazy>
      <MenuButton as={Button} variant="ghost" size="xs" color="gray.400" _active={{ bg: 'gray.700' }} fontWeight="medium" isDisabled={!loaded}>
        Tools
      </MenuButton>
      <MenuList bg="editorCanvasBg" borderColor="editorBorderLight" color="gray.200" boxShadow="xl" py="1" zIndex="50">
        {tools.map((tool, index) => tool === 'divider' ? <MenuDivider key={index} borderColor="editorBorderLight" /> : (
          <MenuItem key={tool.kind} bg="transparent" _hover={{ bg: 'editorPanelBg' }}
            onClick={() => activateTab(openDocument(tool, { pin: true }).id)}>
            {tool.label}
          </MenuItem>
        ))}
      </MenuList>
    </Menu>
  );
};
