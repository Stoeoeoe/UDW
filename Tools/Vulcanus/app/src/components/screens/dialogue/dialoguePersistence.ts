import {
  resourceFileKey,
  resourceRegistry,
  resourceSchemaPath,
} from '../../../lib/resourceRegistry';
import { fileSystem } from '../../../lib/fileSystem';
import { useSaveStore } from '../../../lib/saveManager';
import type { DialogueDocument } from '../../../types/schema';

/** Canonical single-file persistence for a dialogue document (*.dialogue.json). */
export async function saveDialogue(dialogue: DialogueDocument): Promise<void> {
  const unit = `dialogue:${dialogue.id}`;
  const saves = useSaveStore.getState();
  saves.markSaving(unit);
  try {
    await fileSystem.saveJson(
      resourceRegistry.dialogue.folder,
      resourceFileKey('dialogue', dialogue.id),
      {
        $schema: resourceSchemaPath('dialogue'),
        ...dialogue,
      },
    );
    saves.markSaved(unit);
  } catch (error) {
    saves.markError(unit, error instanceof Error ? error.message : String(error));
    throw error;
  }
}
