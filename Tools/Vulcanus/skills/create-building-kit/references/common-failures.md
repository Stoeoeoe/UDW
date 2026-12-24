# Building Kit & Sample Building Common Failures

Lessons from integrating new building kits (such as `minoan:building_kit`) into Vulcanus.

## 1. Missing required top-level fields in `*.building.json`

**Symptom:** Opening the project fails during resource loading. Before the error-surface fix, Vulcanus stayed stuck on `Loading failed` and `LandingScreen` removed the project from recent projects with `"The project may have been moved or deleted."`

**Cause:** `Schemas/building.schema.json` requires top-level `floors` (non-empty array of `{ innerWalls, rooms, openings, footprint }`) and `roof` (object), even when a building also defines `massing`.

**Fix:** Always include valid `floors` and `roof` alongside `massing`, and validate every generated `*.building.json`, `*.kit.json`, and `*.material.json` against `Schemas/*.schema.json` before merging.

## 2. `Appearance field ridgeMaterial references missing <id>`

**Symptom:** Vulcanus reports `Appearance field ridgeMaterial references missing <namespace>:<name>.` even though the material file exists in `materials/`.

**Cause:** `availableKitPieces` in `Tools/Vulcanus/app/src/lib/buildings/kitAppearance.ts` filters both `roofMaterial` and `ridgeMaterial` to materials with `"category": "roof"`. Defining a ridge cap material as `"category": "ornament"` causes it to be excluded from the valid choices.

**Fix:** Set `"category": "roof"` on ridge cap materials referenced by `appearance.pieces.ridgeMaterial`.

## 3. `Appearance field rollProfile references missing thatch_roll`

**Symptom:** Vulcanus reports `Appearance field rollProfile references missing thatch_roll.` when a kit does not use a rolled thatch eave.

**Cause:** The kit appearance defaults `pieces.rollProfile` to `"thatch_roll"` when the key is omitted. If the kit's `manifest.json` does not define a `thatch_roll` profile, validation fails.

**Fix:** Explicitly set `"rollProfile": ""` in `appearance.pieces` when the kit does not provide a `thatch_roll` profile (or author the profile in `manifest.json`).

## 4. `The compact exterior must occupy fewer tiles than the interior.`

**Symptom:** Building validation rejects a sample building whose `massing.blocks` cover the same or more tiles than its `floors[0].footprint`.

**Cause:** Urdew Valley's interior floor plans are deliberately larger than their compact exterior massing (for example, `atlantean_temple.building.json` has a `7×8` exterior nave and an `11×17` interior nave).

**Fix:** Make `floors[0].footprint` strictly larger in tile area than the union of the exterior `massing.blocks`, and position the ground-floor `rooms` and `openings` within that larger footprint.

## 5. `manifest.json` materials array is ignored by the current editor

**Symptom:** Adding materials only inside `assets/kits/<slug>/manifest.json` does not register them in the project.

**Cause:** The current `manifestSchema` in `Tools/Vulcanus/app/src/lib/buildings/architectureKit.ts` reads geometry, profiles, and sprites from `manifest.json`, while materials live in the shared project library (`Assets/Vulcan/0204project/materials/<name>.material.json`) and are referenced by namespaced ID (`<ns>:<name>`).

**Fix:** Create `.material.json` + `.png` (or `.aseprite`) entries in the project, e.g. under `Assets/Vulcan/0204project/Architecture/<style>/`.
