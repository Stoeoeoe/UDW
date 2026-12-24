import path from 'node:path';
import { dialog, type BrowserWindow, type OpenDialogOptions } from 'electron';

let lastFolder: string | undefined;

/** Opens in the last used folder; since version 43 Electron otherwise always starts in Downloads. */
export async function showOpenDialog(win: BrowserWindow, options: OpenDialogOptions) {
  const result = await dialog.showOpenDialog(win, { defaultPath: lastFolder, ...options });
  if (!result.canceled && result.filePaths[0]) lastFolder = path.dirname(result.filePaths[0]);
  return result;
}
