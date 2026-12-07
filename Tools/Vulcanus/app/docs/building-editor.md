# Buildings

Open **Terrace House** under **Buildings** in the base project to see the Mediterranean kit on a 6 × 5 plan. Use **Door** on the south wall to move the entrance. The preview follows the plan and the saved opening keeps its ID.

Switch the preview to **3D orbit** to inspect the walls and roof from any side. Drag to rotate and scroll or pinch to zoom. Use **Hide roof** to inspect the rooms. **Game camera** returns to the fixed view used for pixel-art checks. Both views are also available when previewing a piece in the kit.

The **Mediterranean** kit under **Kits** shows the pieces, materials, and detail sprites from its manifest. Keep the manifest and its folders together when adding a kit to a project. The manifest uses one unit per tile and names its assets relative to the kit folder.

In the Kits editor, select **Terrace House** under **Preview house** and tune the kit in the inspector. **Shadows and contact shading** controls the gable, sill, beam, and ground shadows. The lighting sections control the game camera and orbit separately. **Finish assets** lets you choose the roof and wall materials, trim pieces, and door, window, and vent sprites. Roof and façade sections control the dimensions of those details. Press Enter or leave a number field to apply the edit, then save the kit. Buildings using that kit pick up its appearance. A roof material chosen on an individual building overrides the kit's default material for that building.

Use **Front ridge size** to set how much of the cap sits above a front gable. **Ridge cap material** can follow the roof or use its own finish. The ridge contact controls set the tint, width, and opacity of the narrow shadow on both roof slopes beside the cap.

**Roof edge material** finishes the exposed vertical ends of the roof above the rake boards. Terrace House uses layered slate there, following the pitch in both views.

Each kit lists the roof kinds its style offers under **Roof kinds**, and the building's **Roof** menu shows only those. A flat roof needs no extra pieces: it covers the top storey with a deck in the wall material, surrounded by a parapet of **Parapet height** and a coping in the sill and door surround material, **Coping height** pixels tall. The front wall's plinth, sills, door surround, step, and timber frame appear under every roof kind.

Set **Merlon width**, **Merlon gap**, and **Merlon height** to crenellate a flat roof's parapet; each merlon gets its own coping cap. Choose a **Frieze material** and **Frieze height** to add a band of glazed tiles: it runs along the parapet under a flat roof and along the top of the front wall otherwise, where wall details stay clear of it. The Middle Eastern kit uses both, and its adornment rules hang a tiled canopy over the entrance and clay rain spouts under the roof.

The 3D preview supports stacked floors with a side or front gable, or a flat roof. Terrace House uses a slate front gable, a framed window, timber posts, and a stone base. Choose **Roof material** to change the roof finish. Front-gable roof courses follow the slope in the game camera, with timber rake boards along the sloping edges when the kit supplies a beam. Side gables use the kit's `roof_ridge` piece to finish the roof. Roof height follows the exterior span up to the kit's original height. Draw interior walls to divide a floor into rooms, choose each room's floor material, and place doors through straight partitions.

Use **Add floor**, return to the floor below, and use **Stairs up** to place the foot of a stair. The stair runs north through two cells. Keep those cells clear on both floors and leave the third cell clear upstairs as a landing. The upper plan marks the opening and landing separately. Use **3D orbit → Cutaway** on a multi-storey building to inspect the selected floor without the roof or floors above it.

Exterior doors and windows are cut into the walls using the opening positions from the plan. The exterior preview and map footprint use two-thirds of the interior width and half its depth, rounded down to whole tiles with a two-tile minimum. The 6 × 5 Terrace House has a 4 × 2 exterior. Storey heights stay the same. **Hide roof** and **Cutaway** show the full-size interior. Map placement projects the ground-floor entrance into the compact footprint, so the door marker and collision gap stay aligned.

Open **Terrace House with Storage Wing** to inspect the first side attachment. **Building → East wing** controls the room name, floor finish, wall offset, length, projection, and passage row. The 4 × 3 storage room projects as 2 × 1 exterior tiles, with a shed roof below the main eave. Its shared wall has a passage visible in cutaway. The original entrance still positions the house on the map, and the unoccupied corner beside the wing stays clear. The first editor pass supports one ground-floor east wing.

The game camera renders 16 art pixels per tile with nearest-neighbor filtering. It projects textures after compacting the exterior, so one material texel covers one native art pixel even on the roof. Orbit uses the same baked shingle layout on the roof and ridge. The editor displays the native game render at 2×.

In the game camera, the sun shines from behind the house so its ground shadow falls toward the player, down the screen. Warm light reflected from the foreground makes the entrance readable. Contact shadows follow the roof slopes down the triangular gable and deepen the recesses below the wall beam and window sill. The final render boosts color saturation and draws a one-pixel outline around the house at native resolution.

The Mediterranean kit's arched door sprite follows the ground-floor entrance, framed by stone jambs and a projecting step on front gables. It displays at 16 × 32 native art pixels even on the compact exterior. Terrace House has a glazed window with a stone sill and uses coarse slate on both its roof and ridge. The cutaway opens the doorway for inspection.

In **Adornments and weathering**, the Mediterranean kit defines the Terrace House lamp, moss, cracks, and exposed masonry. Each rule has a pool of wall sprites, eligible walls, a height band in art pixels above the visible wall base, a chance per attempt, and a maximum per wall. **Beside entrance** reserves a place for one detail near the front door. **Scatter** fills clear spots at random and **Cluster in damp areas** prefers the darker parts of the weathering field. Each rule uses its own seed derived from the building ID, wall, and rule ID. Clear space can still change when one rule places a larger sprite.

**Weathering strength**, **Weather patch size**, and **Weathering tint** control the wall overlay at native pixel resolution. Both preview modes show the same patches on the ground-floor walls. Setting strength to zero clears the tint while preserving the damp areas used by placement rules.

Use **New Building** and choose a saved plan under **House archetype** to generate a variant. For Terrace House, the seed picks a front-window bay and size that fit beside the existing door. The new building inherits the rooms, stairs, openings, and lot dimensions. It has its own resource ID and can be edited normally. A linked interior map still belongs to the original building.
