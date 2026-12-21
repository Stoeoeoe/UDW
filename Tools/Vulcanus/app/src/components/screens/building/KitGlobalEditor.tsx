import { useState } from 'react';
import { Text, VStack } from '@chakra-ui/react';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { CompactSelect, Field } from '../../common/Fields';
import { SectionLabel } from '../../common/Typography';
import { KitGlobalControls } from './KitGlobalControls';
import { DetailSpriteEditor, RoofProfileEditor } from './KitManifestEditors';

/** What every kit laid from the same manifest shares, written into the manifest rather than any one kit. */
export function KitGlobalEditor() {
  const kits = useEditorStore((state) => state.buildingKits);
  const resolved = useResolvedKitsStore((state) => state.kits);
  const sources = [...new Set(kits.map(({ source }) => source).filter(Boolean))].sort();
  const [chosen, setChosen] = useState('');
  const source = sources.includes(chosen) ? chosen : sources[0];
  const reading = kits.filter((kit) => kit.source === source).map(({ id }) => resolved[id]);
  const ready = reading.find((state) => state?.status === 'ready');
  const failed = reading.find((state) => state?.status === 'error');
  return (
    <VStack align="stretch" spacing={3} p={4} h="full" overflowY="auto" maxW="2xl">
      <SectionLabel>Global kit settings</SectionLabel>
      {!source ? (
        <Text fontSize="xs" color="editorMutedText">No kit has a manifest yet.</Text>
      ) : (
        <>
          {sources.length > 1 && (
            <Field label="Kit manifest">
              <CompactSelect aria-label="Kit manifest" value={source} onChange={(event) => setChosen(event.target.value)}>
                {sources.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
              </CompactSelect>
            </Field>
          )}
          {ready?.status === 'ready' ? (
            <VStack key={source} align="stretch" spacing={5}>
              <KitGlobalControls kit={ready.kit} source={source} />
              <DetailSpriteEditor kit={ready.kit} source={source} />
              <RoofProfileEditor kit={ready.kit} source={source} />
            </VStack>
          ) : failed?.status === 'error' ? (
            <Text role="alert" color="editorDangerText">{failed.error}</Text>
          ) : (
            <Text fontSize="xs" color="editorMutedText">Reading the kit…</Text>
          )}
        </>
      )}
    </VStack>
  );
}
