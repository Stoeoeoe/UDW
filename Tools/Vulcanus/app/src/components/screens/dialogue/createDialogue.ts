import { qualifyResourceId } from '../../../lib/resourceIds';
import { useEditorStore } from '../../../store/useEditorStore';
import type { DialogueDocument } from '../../../types/schema';
import { saveDialogue } from './dialoguePersistence';
import {
  createEmptyDialogue,
  nextDialogueId,
  slugify,
  type MetadataDraft,
} from './dialogueUtils';

/**
 * Creates an empty canonical dialogue (*.dialogue.json), as the explorer does. Opening it is
 * up to the caller.
 */
export async function createDialogue(
  values: MetadataDraft,
  folderPath: string,
): Promise<DialogueDocument> {
  const state = useEditorStore.getState();
  const derived = slugify(values.name);
  const candidateId = qualifyResourceId(
    derived ? `dlg_${derived}` : nextDialogueId(state.dialogues.values()),
    state.project?.idPrefix,
  );
  const dialogueId = state.dialogues.has(candidateId)
    ? qualifyResourceId(nextDialogueId(state.dialogues.values()), state.project?.idPrefix)
    : candidateId;
  const dialogue = createEmptyDialogue(dialogueId, values.name.trim());
  dialogue.folderPath = folderPath || undefined;

  useEditorStore.setState((draft) => {
    draft.dialogues.set(dialogue.id, dialogue);
  });

  await saveDialogue(dialogue);
  return dialogue;
}
