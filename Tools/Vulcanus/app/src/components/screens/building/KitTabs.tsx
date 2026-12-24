import type { ReactNode } from 'react';
import { Tab, TabList, TabPanel, TabPanels, Tabs, Text, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { KitAppearance } from '../../../lib/buildings/kitAppearance';
import { KitAdornmentControls } from './KitAdornmentControls';
import { KitBayControls } from './KitBayControls';
import { KitGroupControls } from './KitGroupControls';
import { useAppearanceEditing } from './kitAppearanceEditing';
import { KitMemberControls } from './KitMemberControls';
import { KitRoofTab } from './KitRoofTab';
import { KitSection } from './KitFields';
import { KitCompoundWallControls, KitFenceControls } from './KitCompoundWallControls';

/** The settings of each tab that live in one of the roof tab's own controls. */
const roofKeys = new Set(['roofMaterial', 'ridgeMaterial', 'rake', 'eave', 'ridge', 'ridgeProfile', 'saddleProfile', 'rollProfile',
  'merlon', 'railing']);

/**
 * The kit's settings, a tab to each thing you look at; `pieces` is the tab for the manifest. The interior has its own
 * parts in the content browser.
 */
export function KitTabs({ kitId, kit, appearance, onChange, pieces }: {
  kitId: string;
  kit: ArchitectureKit;
  appearance: KitAppearance;
  onChange: (appearance: KitAppearance) => void;
  pieces: ReactNode;
}) {
  const { error, apply, change } = useAppearanceEditing(appearance, onChange);
  return (
    <VStack align="stretch" spacing={2} h="full" minH={0}>
      {error && <Text role="alert" color="editorDangerText" fontSize="xs">{error}</Text>}
      <Tabs isLazy colorScheme="teal" size="sm" display="flex" flexDirection="column" flex={1} minH={0}>
        <TabList flexWrap="wrap">
          <Tab>Walls</Tab>
          <Tab>Roof</Tab>
          <Tab>Members</Tab>
          <Tab>Details</Tab>
          <Tab>Lighting</Tab>
          <Tab>Pieces</Tab>
        </TabList>
        <TabPanels flex={1} minH={0} overflowY="auto">
          <TabPanel px={0}>
            <VStack align="stretch" spacing={4}>
              <KitGroupControls kit={kit} appearance={appearance} change={change} skip={roofKeys}
                groups={['pieces', 'facade', 'pieceTags']} />
              <KitSection title="Compound walls">
                <KitCompoundWallControls kit={kit} settings={appearance.compoundWall}
                  onChange={(compoundWall, label) => apply({ ...appearance, compoundWall }, label)} />
              </KitSection>
              <KitSection title="Fences">
                <KitFenceControls kitId={kitId} kit={kit} fences={appearance.fences}
                  onChange={(fences, label) => apply({ ...appearance, fences }, label)} />
              </KitSection>
              <KitSection title="Bays and windows">
                <KitBayControls kitId={kitId} settings={appearance.bays}
                  onChange={(bays) => apply({ ...appearance, bays }, 'Bays and windows')} />
              </KitSection>
            </VStack>
          </TabPanel>
          <TabPanel px={0}><KitRoofTab kit={kit} appearance={appearance} change={change} /></TabPanel>
          <TabPanel px={0}>
            <KitMemberControls kit={kit} appearance={appearance}
              onChange={(members, label) => apply({ ...appearance, members }, label)} />
          </TabPanel>
          <TabPanel px={0}>
            <KitAdornmentControls kit={kit} settings={appearance.adornments}
              onChange={(adornments) => apply({ ...appearance, adornments }, 'Adornments and weathering')} />
          </TabPanel>
          <TabPanel px={0}>
            <KitGroupControls kit={kit} appearance={appearance} change={change}
              groups={['shadows', 'grade', 'orbitSun', 'orbitAmbient']} />
          </TabPanel>
          <TabPanel px={0}>{pieces}</TabPanel>
        </TabPanels>
      </Tabs>
    </VStack>
  );
}
