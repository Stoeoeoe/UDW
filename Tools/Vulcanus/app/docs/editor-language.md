# Editor language

The explorer opens resources; tabs switch documents; one header identifies the
active document. Editor bodies supply the task's content rather than repeating
document identity. Save, Save All, Undo and Redo live in the application toolbar.

## What a new editor means

A request for a new editor means a complete Vulcanus workspace integration. Build
the resource model, navigation, document body, persistence, and history in the
same change. Use a standalone workflow only when the request specifies one.

1. **Define the resource.** Give each independently authored record a stable,
   namespaced ID and one source file in the Vulcanus project. Register its kind
   with the resource system and use the project’s file access and schema
   conventions. For Terrain, Sand and Grass are resources, so each has its own
   file. Their patches and stamp weights are fields within that resource.
   The Terrain Palette holds shared defaults and references the surface files.
   Unity importers validate the saved source and produce the game assets.
2. **Open through the left Explorer.** Use the common resource descriptors and
   section builder so each record appears as a standard resource row. Wire
   resource search, Favorites, Recently Opened, file reveal and the applicable
   resource actions through the shared workspace. Open each resource in its own
   document tab with a distinct identity and save unit. Support workspace
   restore and document routing. A list inside the editor body is for parts of
   the active document, such as a terrain’s stamps or a tileset’s cells.
3. **Use the workspace frame.** Register the document presentation and
   render the editor body through `WorkspaceDocumentViews`. Use the common
   layout, header and inspector components. Keep domain tools such as terrain
   stamp selection inside the body and application commands in the toolbar.
4. **Connect global Save and Save All.** Load an editable draft that survives
   tab switches. Track dirty, saving, saved and error status for that resource.
   Use the workspace save and discard entry points and the existing autosave
   scheduler. The global Save command writes the active resource. Save All also
   writes dirty resources in other tabs. Validate at save and import boundaries.
   Closing a dirty document uses the workspace confirmation and restores only
   that resource on discard. A local dialog confirmation can apply an edit to
   the owning draft. Saving the document is the global command’s job.
5. **Connect global Undo and Redo.** Record authored changes in the owning
   resource’s history and route application toolbar and keyboard commands to
   it. Keep history across tab switches. Update dirty status when undo returns
   to the saved state and clear redo when a new edit branches from an undo.
   View state such as zoom or the selected stamp belongs to the editor session.

Verify the editor through its normal workspace entry point. Open two resources
from the Explorer, edit both, and confirm that switching tabs preserves their
drafts. Use global Undo and Redo on one, then Save that resource and check that
the other resource is still dirty and its file is unchanged. Use Save All from another tab, reopen the
resources, and confirm the files reflect the saved edits. Check the close and
discard prompt on a dirty resource. Run `npm run lint:editors` and the relevant
tests. For a Unity-facing resource, verify the consumer imports the saved data.

## Component contracts

- `WorkspaceDocumentViews` owns `EditorDocumentFrame`. Every document kind must
  choose its layout and icon in the exhaustive `documentPresentation` registry.
  Adding a kind without its presentation fails TypeScript.
- The frame owns headers and the form layout. Forms return fields; `DetailPanel`
  supplies the shared reading width, spacing and neutral surface. It accepts no
  styling overrides. Canvas and sequence editors supply their specialized bodies.
- A resource's parts can open in tabs of their own, such as a kit's room kinds and their furnishing rules: their Explorer
  rows sit below the resource's row, and their documents share its save unit, so Save, dirty state and Undo/Redo act
  on the resource. `kit-part` documents are the first; `kitPartActions` supplies their rows' add and remove buttons.
- `EditorHeaderActions` places Settings and validation in the shared header. It
  requires the workspace frame, including in standalone tests and previews.
- `EditorWorkspaceShell` owns resizable body panels and has no header API.
- `SequenceCard` owns geometry, focus, selection and hover treatment. It accepts
  content, selection, semantic accents, comments and preview muting, not arbitrary
  Chakra styling props. Dialogues and routine goals share it.
- `SequenceToolbar` owns ordered-content toolbar geometry. Map/tileset tools sit
  immediately below the document header, separate from application commands.
- `InspectorShell` owns property panel spacing, empty states and deletion.
- Quest and cutscene graphs use `GraphEditorShell`, `useGraphEditor`, `GraphCanvas`
  and `GraphNodeFrame` from `common/graph`. The shared controller owns right-click
  creation, pin-drop suggestions, selection, keyboard shortcuts and dragging onto
  execution wires. The shell owns toolbar, focus, picker and canvas styles.
  `graphEditing` supplies clipboard, deletion, insertion and layout operations.
  Editors provide their node palette and authored mutations; they cannot replace
  these interactions locally. Quest step nodes show their objectives; selecting one edits
  its properties in the inspector. The quest palette exposes immediate callable
  mutations from the binding manifest; script nodes use the ordinary quest API.
- Conditions use `ConditionEditor`; action blocks use `LuaScriptEditor`.
- `EditorFormSave` connects character/item drafts to Save, Save All, dirty state
  and the existing autosave scheduler. Use `workspaceSaveActions` and, where
  needed, `registerWorkspaceTabSaveOverride` for resource-owned persistence.
  Route history through `runEditorHistoryCommand` and `EditorHistoryActions`.
  Read-only documents have disabled history actions.

## Enforcement

`npm run lint:editors` tests and runs `scripts/check-editor-language.mjs`. The check
also runs before normal lint and build. It rejects local history controls, private
card/form chrome overrides (including aliases and prop spreads), decorative
gradients in editor entry components, screen-owned frames, and exporting/moving
the private workspace body outside its frame. TypeScript enforces the exhaustive
registry and the shared components' narrow prop types.

Domain visualization remains specialized: maps, routine timing and graph connections
can communicate spatial or timing information through their own rendering.

Extend a shared component when an authoring task needs a new behavior from it.
