# Guidelines

- If you want to compile/build, always first cd into the `app` directory. This is where all the code is. In the root fodler, we have the following important folders: /docs, /schemas and /app. In general, try to avoid that and instead use tools/LSP plugins if you have any.
- The program you are working on is to build 2D top-down retro-style games.
- Do not use inline styling if you can avoid it. Use components in /components/common, e.g. for typography, toolbars, headers, labels etc.
- Whenever possible work with theme.ts to see what colors we have at our disposal.
- The editor is separated in a number of "modules" or "screens":
  - Project
  - Maps
  - Tiles / Tileset
  - Layers
  - Entities
  - Characters / NPCs
  - Dialogue
  - Scripting / Variables
  - Terrain
- Whenever you make changes to the output/data (e.g. maps, tilesets), you need to update the corresponding json schema located in /schemas
- Before adding or refactoring an editor, read [Editor language](app/docs/editor-language.md#what-a-new-editor-means). It defines the required workspace integration. Use the [screen building guide](.claude/docs/screen_building_instructions.md) for layout details.
- Most editor logic is located in `useEditorStore.ts` and its slices: `app/src/store/slices`. Do not read all slices at once but only work with the relevant ones.
- Do not ask whether to run the editor or not, the user will always do that for you. If you must run it, you must always do it from /app

## What “a new editor” means

- Deliver a workspace editor with a standard resource section in the left Explorer. Every independently authored resource has a stable ID, one source file, and its own openable document and tab. A palette or index can reference those files and hold shared settings.
- Use the shared workspace frame, Save, Save All, Undo, Redo, keyboard shortcuts, dirty and error indicators, close/discard handling, and the project’s autosave setting. Wire save and history to the active resource. Keep application commands and the resource browser in the workspace.
- Include resource discovery, document routing, persistence, and the supported Explorer actions in the initial implementation. An editor body on its own is incomplete.
- Before calling the editor complete, verify the full workflow through the Explorer and the global toolbar with two resources open. Use a separate hidden Electron instance when an end-to-end check is needed.
