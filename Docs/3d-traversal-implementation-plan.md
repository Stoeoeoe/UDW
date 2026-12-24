# 3D traversal implementation plan

Move character movement and physical contacts to 3D for platforming, height puzzles and action gameplay. Keep top-down Vulcanus authoring, the current pixel-art presentation, and existing map, anchor and Lua action IDs. Tile-based interiors use the same character controller as outdoor terrain.

## Authored Terrace checkpoint

The player on Authored Terrace uses the baked 3D terrain and capsule. Unity verified the close cliff jump and landing, the north ramp, the ladder, and the drop into the lower yard in the authored scene. A separate test sweeps the capsule below and above the lip against the imported map geometry.

The latest clean Authored Terrace run passed all 10 tests, covering movement, collision, navigation, scripted placement and cancellation, pickups, and height-aware interaction targeting.

On the terrace, Unity verified collecting a drop in the lower yard while a drop across the cliff stayed put. Scripted placement at House Door resolved to the upper surface, and a navigation move using the 3D body walked up the ramp.

Fresh implementation worktrees need the project's ignored Unity asset dependencies and embedded packages before compilation. The furnishing schema in this worktree matches the existing authored objects. On the clean import used for verification, the ground palette needed a reimport after its audio assets were available, followed by reimports of the terrain maps and the catalog's indoor map dependencies.

## Test Island implementation wave

| Assignment | Owner | Implementation and acceptance |
| --- | --- | --- |
| Cliff geometry | Terra agent | Share the physical cliff boundary with the rendered face. Start with the existing cliff curves, lean and ramp joins. Keep collision surfaces closed at the lip and foot. Check the straight south face already exercised on Authored Terrace and a leaning side. Preserve the existing close-jump, ramp, ladder and drop checks. |
| Island blockers | Terra agent | Use the existing island shore predicate, enclosure boundaries and tree footprints to bake 3D blockers. Retain the current 2D output for callers still using it. Check the landing area, a blocked shore or pond approach, and a tree footprint on the imported Test Island. |
| NPC and cutscene preparation | Terra agent | Trace actual route, placement and movement-ownership callers. Identify the smallest shared interface for the later port and the existing scenarios that can verify it. Keep this assignment read-only until the island movement work is integrated. |
| Import and scene integration | Integration lead | Own the TerrainMap hookup and Unity runs. Enable the player's 3D movement on Test Island after the cliff and blocker checks pass. Resolve the landing anchor onto its physical support and run the terrace checks again after enabling the island. |

The cliff and island blocker implementations can proceed in parallel. Assign the collider mesh and cliff renderer to the first agent and Scenery's shore, enclosure and tree paths to the second. They share map-local XY and negative-Z height. The integration lead owns the imported hierarchy, serialization and layer assignment. NPC and cutscene investigation can proceed alongside both implementations. A later change can use its findings once both authored maps pass.

Test Island uses the 3D capsule. The imported-map physics check verifies support at the landing, the tree and pond blockers, and the shore from both directions. Placement, navigation and reach query the collision mesh for elevation, so a point beside the smoothed lip uses the same terrain that the body hits.

Finish cliff alignment by sharing the wall's top and foot points before the renderer applies its depth offset. Use the physical face even where the view hides a north-facing wall. Bring the neighboring ground triangles to those shared points so the smoothed and leaning faces have continuous support at each lip and foot. Check the straight terrace face, a leaning side and an authored ramp join before replacing the existing bake. For the leaning east face, compare the physical and visible hit points halfway up the wall after accounting for the renderer's depth offset. Sweep above and below the lip and verify support at both ends of the ramp.

The Test Island 3D bake uses the shared wall points before the renderer applies its depth offset. The old east face was 0.343 tiles behind the visible wall at local `(38.218, 30.505, -1.333)`. The imported-mesh ray now hits within 0.02 tiles of the visible face at that point. The existing Terrain Preview draws the actual collision mesh in the Scene view.

Test Island's level-2 outline is one open curve ending at the sides of the three-tile-wide ramp. Its ramp covers columns 22–24 and rows 11–12 in world tile coordinates, with the upper level meeting it at y=13. The bake splits ground strips at the lip and foot, joins the cliff ends to the analytical ramp plane, and leaves the path over the ramp open. The wall triangles replace the old texel faces on the Island. The bake validates the single-plateau relief currently used by the playable Island; it needs extension before assigning this terrain style to the multi-level wilderness drafts.

Play Mode on the authored Island verified close jumps into the straight south face and the leaning east face. Both met the wall below the lip, landed on the lower ground, and allowed the player to walk away. The jumping body carries only the velocity along the wall after contact, so the distance covered before a hit cannot keep pulling the character into the rock on later steps. Walking up the Island ramp reached the plateau with the capsule grounded.

An import check cast against the centers of 574 visible wall triangles and found a physical hit within 0.019 tiles at each point. Ground rays found continuous ramp support along the center and on either side of the centerline.

The shared placement and navigation paths now accept either character body. The 3D body is active for characters on Authored Terrace. A test crossed the terrace face using a scripted walk with collision bypass, cancelled the walk, and verified that movement control was released and the face blocked the 3D body again. Fabia can be targeted and start dialogue with her physical body. She also reached House Door via a ramp using the routine service's route API. The physical walk planner skips ladder links because its waypoints execute as walks. Before broader cutover, verify an authored sequence through the same placement and navigation paths.

## Implementation rules

- Keep map coordinates on XY and height along negative Z. The terrain, anchors, shader coordinates and sheared camera already use that convention. Use a capsule aligned with that up direction and drive it through scripted 3D movement. Walking remains planar input, regardless of the slope underfoot.
- On converted maps, the 3D character body owns movement and contact. Sprites, camera follow and planar map coordinates read the result. One authored map supplies both the rendered scene and its physical boundaries.
- Keep the Vulcanus relief and indoor floor formats. Validate required arrival anchors and collision geometry during import or map setup. A blocked jump is a gameplay outcome. A missing floor under a required arrival anchor is a setup error that identifies the map and anchor.
- Keep the existing save format. Preserve the coordinate convention of the saved player position and resolve it onto the active map surface when loading. Persisting which of two overlapping floors the player occupies is a separate decision requiring approval.
- This worktree starts from committed `b4d3296a` on `3d-pixel-poc`. Review relevant local changes from the original checkout before changing indoor scenes or tileset import. Coordinate those changes with their owner.

## Package 0 · Baseline and ownership

**Owner:** integration lead. **Parallel work:** a Terra agent can trace the current scene and placement paths while another inventories the collision bake and current tests.

1. Open [Authored Terrace](../Assets/Scenes/Maps/authored-terrace.unity) in the implementation worktree. Record the current input and resulting behavior at the low cliff, north ramp, ladder and House Door anchor. Record launch distance, first contact and landing for the straight-cliff jump. Keep the reference on the real imported map.
2. Inventory the current flat-map transition and floor fixtures, including [Indoor](../Assets/Vulcan/0204project/Tests/indoor.vmap). Use an existing authored link for door tests. The terrace's House Door anchor is a movement destination.
3. Confirm the controller interface and the rules for clearance, wall sliding, ladders and tall drops before implementation. Begin with existing walk and run tuning. Keep indoor jumps disabled for the first rollout. Preserve the current tall-drop restriction for comparison, and make its rule explicit if it remains a design requirement.

**Done when:** each package has an owner, agreed interfaces and an actual map or existing test case to verify against.

## Package 1 · Outdoor collision bake

**Owner:** Terra agent. **Depends on:** Package 0. **Run alongside:** Package 2.

1. In [TerrainMap](../Assets/Core/World/TerrainMap.cs) and [Scenery](../Assets/Core/World/Scenery.cs), bake physical plateau tops, continuous ramp surfaces and cliff faces from the same relief and boundaries that drive the terrain visuals. Match the walkable seam at a ramp or cliff lip. Use only the physical boundary of decorative wall meshes.
2. Include the terrace house footprint, the map boundary and ladder mount and dismount positions. Check that the lower yard, ramp ends and House Door anchor resolve to valid supports. Report invalid required geometry at import with the map ID and affected position.
3. Extend [TerrainPreview](../Assets/Core/World/TerrainPreview.cs) to show the baked collision surfaces in Unity. Keep the existing Vulcanus elevation brush, ramp and ladder tools as the source of edits.

**Done when:** reimporting Authored Terrace reproduces the bake. A shape sweep from below meets the straight face and the ramp physically connects both levels. Review the collision overlay at the lip and ladder opening.

## Package 2 · Character movement and presentation

**Owner:** Terra agent for isolated work, with integration-lead review of grounding and wall response. **Depends on:** Package 0. **Merge with:** Package 1 for the first playable milestone.

1. Add the 3D controller under [Character](../Assets/Character). Follow the existing movement requests for direction, speed, stop and scripted ownership. Advance horizontal movement, jump and gravity together on the physics step. Resolve contact, slide along a face, apply the slope rule and derive landings from actual support. Validate the required capsule and configuration during setup.
2. Keep existing input and character tuning through [MovementAbility](../Assets/Character/Abilities/MovementAbility.cs). Move jump buffering and coyote time into the new movement path. Wire the authored ladder route to the same controller and put the actor onto the actual upper or lower surface when it exits.
3. Drive the outdoor sprite, landing effects and air shadow from the resolved position and support. Adapt [CameraFollow](../Assets/Core/World/CameraFollow.cs) to use actual planar velocity while keeping its existing framing and jump smoothing. Keep the outdoor renderer and lighting.

**Done when:** on the real terrace, a close running jump stops at the straight face throughout the jump, a jump that clears the lip lands on top, a drop lands cleanly, and walking the ramp or ladder reaches the same destinations as before. Check that the player can walk away after landing and that dust and sound follow contact.

## Package 3 · Test Island scenery and barriers

**Owner:** Terra agent. **Depends on:** Package 1's bake interface. **Run alongside:** Packages 4 and 5 after the first playable milestone.

1. Extend the terrain bake to the tree footprints, shore and pond boundaries, and the enclosure used for unreachable pockets. Use the existing island authored data, blocking footprints and material metadata.
2. Verify that the physical boundary follows the shore or scenery the player sees. Exercise a drop near a tree and the existing island landing anchor. Keep terrain material lookup working for running sounds and dust.

**Done when:** the player can land, cross known walkable routes, and pass trees without entering their footprints or becoming stuck. Shore, pond and enclosure rules still hold on the authored island.

## Package 4 · NPC routes and scripted movement

**Owner:** Terra agent. **Depends on:** Package 2's movement interface. **Run alongside:** Packages 3 and 5.

1. Preserve Vulcanus navigation costs and the offscreen timetable. Port the live footprint checks and route execution in [CharacterNavigation](../Assets/Character/CharacterNavigation.cs), [NavigationRoute](../Assets/Character/NavigationRoute.cs) and [RoutineNpcService](../Assets/Core/Routines/RoutineNpcService.cs). The route to the terrace House Door should use the existing ramp.
2. Port `characters.moveTo`, `characters.walkPath` and `characters.place` through [MapActorLuaApi](../Assets/Core/Scripting/MapActorLuaApi.cs) and the existing action classes. Preserve movement ownership, easing, scoped collision bypass and cancellation. Preserve action IDs and signatures. Read the [scripting README](../Assets/Core/Scripting/README.md) and [cutscene contract](CutsceneSequenceContract.md) before making changes.
3. Port cutscene actor placement and restore in [CutsceneRun](../Assets/Core/Scripting/CutsceneRun.cs). Integrate with Package 5's placement changes through the agreed placement entry point.

**Done when:** a scheduled NPC walks to the terrace anchor, an authored sequence walks and places an actor, and cancelling a walk returns control and restores its collision settings. Run the existing navigation and move-to tests with the converted path.

## Package 5 · Tile interiors, arrivals and saves

**Owner:** Terra agent. **Depends on:** Package 2's placement and movement interfaces. **Run alongside:** Packages 3 and 4.

1. In [MapImporter](../Assets/Core/Tile/Editor/Vulcanus/MapImporter.cs) and [VulcanusMapTriggerImporter](../Assets/Core/Tile/Editor/Vulcanus/VulcanusMapTriggerImporter.cs), bake physical floors from the authored room layout and build wall volumes from the existing tile and spatial collision inputs. Retain tilemap rendering and floor activation. Keep linked stairs as floor transitions.
2. Put spawn, arrival and save restore through [MapManager](../Assets/Core/Tile/MapManager.cs) and [LevelManager](../Assets/Core/Location/LevelManager.cs). Activate the destination floor before resolving support. Place and ground the body, reset previous motion, then restore facing and return control. Use the same path for existing anchors and the saved planar position where they identify one valid surface.
3. Port imported map-link volumes with Package 6. This package owns their placement and floor assignment. Package 6 owns how contact invokes a link. Coordinates and floor activation must agree before the packages merge.

**Done when:** the player can traverse an existing pair of linked maps in both directions, take an existing floor link, and load a grounded save in a converted location. Import checks confirm walls and floor-specific triggers live under the expected floor root.

Vulcanus marks floor coverage with `floorSurface` on the tile layer. The building baker marks the slab layer on each floor. Hand-authored rooms use the Floor surface setting in the layer dialog. `base:indoor` marks its Bottom layer because the terrain layer contains a single tile. The importer bakes support from populated cells under the tilemap's existing floor root. For rooms with floor coverage, it also extrudes the static tile, placed-object, and spatial collision footprints that Unity built for the 2D map, preserving the floor hierarchy.

Tile maps use the shared 3D capsule and keep their original sprites and flat movement. Authored floor layers provide support for rooms. Other flat maps use their authored bounds for support and extrude the existing tile, object and spatial collision footprints. Unity verified entering the shipped Indoor from the village, walking into the authored exit to return, and restarting from an Indoor save with the player grounded and facing the saved direction. Both locations ground the player with the 3D capsule. Floor persistence is tracked in [STO-137](https://linear.app/stoeoeoe/issue/STO-137/restore-the-players-floor-when-loading-an-interior-save).

Fabia walked her shipped schedule from home to the Indoor exit and from the arrival anchor back home. The indoor route checks capsule clearance along each step using the exact starting and ending feet positions. Keeping the checked waypoints prevents a merged segment from cutting a corner beside furniture.

## Package 6 · Gameplay contacts

**Owner:** Terra agent. **Depends on:** Package 2's body and Package 5's floor and link contract. **Run alongside:** the indoor bake once that contract is agreed.

1. Port [InteractionSensor](../Assets/Interaction/InteractionSensor.cs), [AbstractInteractable](../Assets/Interaction/AbstractInteractable.cs), [WorldItem](../Assets/Core/Items/WorldItem.cs) and [CutsceneTrigger](../Assets/Core/Scripting/CutsceneTrigger.cs). Audit prefab collision layers with [VulcanMapTrigger](../Assets/Core/Tile/Vulcan/VulcanMapTrigger.cs) and imported links. Preserve existing enter and exit behavior where it drives a pickup, prompt or sequence.
2. Keep sprite hover and ground/tile selection for existing callers. Use the height-aware body and shapes for physical reach. A character on the terrace should only collect a foraged item at the foot of the cliff once they come within reach on the relevant surface.
3. Audit remaining tile occupancy checks so existing farming and placement keep their current contract in converted maps. New combat, plot-based farming and lighting changes are separate work.

**Done when:** the player can collect an item on the correct surface, interact at normal reach, and enter and leave an existing trigger without double-firing. Check an outdoor contact across elevation and an indoor contact on the correct active floor.

The terrace player can target Fabia's physical body and start her dialogue when she is within reach in the yard. The same target is excluded across the cliff even when tile reach includes it. Maps using 2D character bodies continue to discover their existing targets. Drive-by links and cutscene triggers still need physical contact checks.

## Package 7 · Cutover and verification

**Owner:** integration lead. **Depends on:** Packages 1–6.

1. Run Authored Terrace, Test Island and an existing linked interior with the shared controller. Run the relevant Unity compile, import, navigation, cutscene and interaction checks. Extend existing tests where they would miss in-flight wall penetration, interrupted movement or wrong-floor arrivals.
2. Retire the old controller, cliff effectors, height-probe exceptions, sprite-driven jump arc and 2D character-contact paths as their last callers migrate. Audit remaining 2D physics uses by caller. Keep unrelated uses elsewhere in the project.
3. Confirm map reimport, indoor and outdoor arrival, save and reload, NPC route completion, interrupted cutscenes, and item and trigger contacts. Keep the last playable integration commit available as a rollback point until those checks pass.

**Done when:** outdoor and indoor actors share one movement and contact path, the authored map and save contracts still work, and the implementation branch has recorded Play Mode evidence. Follow [CLI operations](cli_operations.md) and run `graphify update .` after code edits as directed by the repository.

All seven maps in the base catalog import with 3D ground support. Authored Terrace and Test Island use their terrain meshes. Indoor, the village, Map 2 and the two wilderness seed maps use flat support and their existing wall footprints. The wilderness seed maps keep their current tile rendering. Giving them playable elevation requires extending the island cliff bake beyond Test Island's single plateau. Terrain movement no longer creates 2D cliff effectors or runs the old projected jump path. Existing 2D interaction and tile footprint queries still use their authored shapes.

## Subagent schedule

Use `gpt-6.1-terra` for the bounded implementation and review assignments below. The integration lead owns interface changes, conflicting edits and the playable milestone checks. Each agent hands back its commit, the checks it ran and any behavior it could not verify.

| Wave | Terra assignments | Integration lead |
| --- | --- | --- |
| 0 | Inventory movement and authored map cases in parallel, read-only | Confirm rules and ownership |
| 1 | Packages 1 and 2 in parallel | Agree on support, placement and ladder interfaces. Integrate and play the terrace |
| 2 | Packages 3, 4 and 5 in parallel from the playable terrace commit | Own changes spanning character prefab, location setup and editor verification |
| 3 | Package 6 can start as soon as Packages 2 and 5 agree on contact layers and floor assignment | Integrate the ported contacts and run linked-room checks |
| 4 | Parallel read-only review of residual 2D callers and test coverage | Own deletion and final verification |

Give each writing agent an isolated child worktree based on the same accepted integration commit. Assign one writer per overlapping file or prefab. Package 1 owns `TerrainMap` until the terrace merge, Package 2 owns the shared character contract, and the integration lead arbitrates shared placement changes in Packages 4 and 5. Package 6 may audit consumers early, but coordinates any importer changes with Package 5. Use one Unity Editor per worktree and target it by project path. If only one Editor is available, parallelize source work and run imports and Play Mode sequentially in the integration worktree.
