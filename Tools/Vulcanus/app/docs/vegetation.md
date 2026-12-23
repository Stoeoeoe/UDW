# Vegetation

Open **Plants → Coastal Scrub** to see the Wilderness Island bush recipe. **Plant Elements** holds its crown volume, notch cutter and coastal leaf mesh. Name and size changes to a shared element reach the plant after you save the element.

**Grow Stems** supplies the base. **CSG Difference** subtracts the cutter volume from the crown. **Scatter Leaf Mesh** places instances of the selected mesh inside the remaining volume, using the plant's seed. **Assemble** combines stems and foliage. The picker offers compatible nodes when you drag from a port. **3D Orbit** shows the geometry and **Game Camera** renders at the project's native tile resolution.

Plant elements can use an ellipsoid, box or wedge volume, a built-in leaf cluster, or a self-contained GLB inside the project's `assets/` folder. Select the difference node to see its cutter outlined in orbit. GLBs supply the meshes scattered inside the cut volume.

**Bake Object** writes a PNG, a tileset and an ordinary map object with the plant's ID. The current bake supports a one-tile-wide sprite and a solid base tile, matching Wilderness Island's bush footprint. To try a bake in Wilderness Island, choose the generated object in the **Wild Bush** island element and generate a fresh candidate. The island archetype still controls where the bushes appear.

Enter a **Seed** and click **Build** or press Enter to apply it. **Try next seed** builds the next variation directly. The game camera and bake share the same one-pixel upper outline, shade between leaves, and the contact shadow at the foot.

For headless art review, call `render_plant` on the Vulcanus MCP server with `plantId` set to `base:coastal-scrub`. Optional `seed` previews a variation without changing the plant. The tool returns a transparent PNG at the bake's native resolution and a nearest-neighbor zoom for inspection. Render the same seeds before and after edits to compare the silhouette and how the shadow sits on the ground.

**Young Cypress** uses a 12 × 27 px frame and bakes to a 1 × 2 tile sprite with collision at its foot. Enable **Set sprite size** to fit a plant into a frame before baking. Vulcanus scales the geometry uniformly before rendering, then reports the occupied art pixels and the whole-tile bake size below **Game Camera**.

**Wind at tip** sets the plant's maximum displacement in whole pixels. The cypress has two gust poses. Unity samples a shared breeze by world position, so nearby trees sway as a gust passes. The lower rows, foot shadow and collider stay in place. Call `render_plant` for `base:young-cypress` with `bend` set to `0`, `1`, or `2` to compare the poses.
