# Island Planning

Open **Choose editor → Island Archetypes** to find saved archetypes by name and edit each in its own tab. Start an archetype under **Island Planning → Archetypes → New archetype**. Use **Choose editor → Island Elements** to create or edit reusable element definitions. The forms use the resource Zod schemas to select and validate the fields for each placement, distribution, and constraint. Each request shows the placement fields for its selected element definition.

Use **Draft preview** in an archetype tab to generate from the current form, including unsaved edits. Keep the preview seed fixed to compare changes to the requests. Use **Island Planning → Candidates** to compare a seed batch and save or curate candidates. Enter `-1` in either seed field to pick a random seed each time. The preview and candidate details show the seed you can enter again to reproduce the result.

The preview shows generated dirt paths as orange terrain. Turn on **Show walkable routes** to inspect the shortest walkable links for the reachability rules after obstacles are placed. Red outlines mark destinations without a route.

Under **Island concept**, **Trail generation** uses relative weights to pick how the island’s dirt paths are laid out. Wilderness Island uses **Shortest** (4), **Scattered** (3), and **Dead ends** (3). Scattered dirt can fade out between reachable spots. Dead ends adds a walkable spur where space permits. You can also add **Winding** to let seeded noise steer the dirt paths within the network’s hop limit. Standalone trail requests can also paint dirt, including the optional trail from the landing to the first forage spot.

The archetype opens on its **island composition**. Each node is an authored request for an island element. Wilderness Island shows a south beach landing, forage, dirt trail, pines, stones, and bushes. Select a node to edit its quantity, placement, and constraints. **Attributes** opens the island-wide settings in the same inspector.

Use **Add feature** or right-click the canvas to pick an Island Element. Connect features to author relationships. For example, wiring the landing into forage's **Reachable from** input adds a walking rule. Edit any distance range in the forage inspector. The dirt trail node exposes its start, destination, width, and the archetype's trail style and mask controls. The planner uses these requests to place features and build terrain.

Select a feature or wire and press **Delete** or **Backspace**, or click **Delete selection**. Deleting a feature clears its connections. Reconnect a missing trail endpoint before saving.
Use the editor's **Undo** and **Redo** commands or **Ctrl/Cmd+Z** and **Ctrl/Cmd+Y** to review island edits.

Bind the Road Network's **From** pin to the departure point and **Endpoints** to the destination features. Double-click the network to edit it. Mark a site anchor as a **Hub** to join several roads at one place. **Add site anchor** exposes another spot from a bound feature. Right-click to add a styled segment, then wire it between two anchors. Select a segment to adjust its width, routing, and surface coverage. In **Island Elements**, enable **Road style** on a trail definition to add a reusable choice to the road picker. In Wilderness Island, Dirt Tracks join the beach and two forage sites, and a Stone Road connects the Forage Hub to Huge Stone. Preview highlights the selected road and reports its validation result. During baking, assign each road surface to terrain from the destination tileset.

Use **Quick layout** to replace the connections with direct roads from the entrance, a branch through a hub, or a route visiting the stops in order. Pick an anchor first to use it as the hub. The layout keeps the settings of existing roads between the same stops and can be undone in one step. Completed segments appear as wires in the overview. Select one to edit its settings or turn on **Show road nodes** to work on its pins.

**Generation settings** opens the underlying generation graph for field bindings such as coastline noise or an imported site-density texture. Archetypes without saved generation settings use the starter pipeline. Both graph views save with the archetype.

In **Attributes**, enable **Geography** to author climate, maximum elevation, and shoreline steepness. Wilderness Island uses a temperate climate with a ten-level relief limit. The planner builds elevation around the land and water needed by authored features. **Smallest plateau** then turns the relief into broad terraces: raised or sunken land smaller than that many tiles merges into the level around it, and one-tile strips and notches are evened out. Wilderness Island uses 16 tiles; 0 keeps the raw relief. It keeps the beach low and grades the required walking corridors. The preview switches between terrain surfaces and elevation, and shows cliffs on both views. Walking checks and the route overlay use the same cliff edges. Water depth shows shallows and open sea while boat access checks the water connection.

In the main archetype graph, use **Add feature → Landforms → Inland Ridge** to describe raised ground. Select the ridge to set its approximate area, length range, preferred crest height, and flank steepness. The seed varies its position, length, and angle within the chosen area. The ridge raises land around protected walking routes, and its planner report shows the crest height it achieved. Wilderness Island has a northern ridge. Toggle **Enabled** and regenerate the elevation preview with the same seed to compare it with the original terrain.

Climate shifts the amount of green and dry grass across the map. Select a population feature and set **Preferred ground** to use those patches in placement. Wilderness Island's pines and forage prefer green grass. Scatter tries matching tiles earlier, and the planner favors valid site layouts with more matching anchors. The diagnostics report the share on preferred ground. Quantity and walking requirements still determine whether an island is valid.

Open **Trail Surface** from the archetype graph to see its subgraph. **Create trail graph** enables node authoring for the walking network’s dirt surface. The starter graph connects the island seed to **Seeded noise**, then sends the noise mask and walking routes to **Paint dirt**. Import a PNG, JPEG, or WebP to add a **Texture mask** node, then connect its mask output to **Paint dirt**. The texture is stored as grayscale samples fitted to the island, with a maximum dimension of 64 samples. **Graph preview output** shows the walking network, mask, and final terrain for the same generated seed. Standalone trail requests keep their authored corridors.

In the 0204 project, choose **Create wilderness example**. The command adds six element definitions and a specification to the current project namespace. The pine references the existing `base:tree` object, and the forage site references the existing `base:foraging-spot` entity. Loose stones and bushes are placement definitions with footprints for the planner preview. Assign an object or entity reference to tie one to authored scenery. When the concept is ready, switch to **Candidates** and generate from seed 42 to try the example. Choose a candidate and save it. **Curate candidate** reruns planner validation against the stored layout and current asset IDs before saving the curation decision.

## Resource mapping

| Resource | Location | What it owns |
| --- | --- | --- |
| Island archetype | `island-specifications/*.island-specification.json` | Intent, element requests and their gameplay relationships |
| Island element | `island-elements/*.island-element.json` | Reusable placement semantics, default constraints, optional typed object or entity reference |
| Island candidate | `island-candidates/*.island-candidate.json` | Baked terrain, placement geometry, geography requirements, diagnostics, inputs and curation |

These resources use Vulcanus’s resource registry, namespaced IDs, schema links, project directories, and normal JSON reads and writes. The planner and terrain adapter use a dedicated tile grid for review in Vulcanus. The foraging resource references the authored entity. See [the foraging setup](../../../Assets/Core/Items/FORAGING.md) for its game configuration.

## How the wilderness plan works

1. Resolve definition IDs and typed asset references. Merge tags and append request constraints to definition constraints. Reject duplicate constraint IDs, preserving definition requirements. Quantities and numeric constraints require an absolute permitted range. A desired range, when provided, must lie inside it.
2. Plan anchor areas and connections. A beach or a site can have an explicit tile. Wilderness Island authors one south-facing beach. Leaving its facing unset lets the seed choose. The planner passes land and water area claims, boat connections to open water, and walking connections between planned endpoints to geography. A trail also requests a dirt corridor between its endpoints.
3. Sample a coastline with seeded noise at two scales, then route the connections with weighted A*. Routes favor existing compatible terrain and can bend to follow the seeded cost field. Land routes avoid reserved water and blocking footprints. A trail can share ground with the walking route. Scatter respects the selected walking routes when placing blockers.
4. Evaluate the finished layout. Walkability follows edge-connected land minus blocking footprints. The boat must reach water at a map edge. Reachability is checked with or without the optional trail. Requirements with scattered endpoints are evaluated once scenery has been placed.

Coordinates are integer tile indices from the southwest corner, with X east and Y north. Each step is one logical tile. The preview flips Y for drawing. Terrain values are water (`0`), land (`1`), and dirt (`2`). A population footprint of `0` contributes no occupied footprint and still reserves its anchor during placement. `1` is one tile. Greater values use a square with radius `footprint - 1`. Clearance is a separate square radius. Dirt and clearance can overlap where a path meets its intended access point.

Count and density are independent checks. Density divides population count by the number of eligible tile anchors after terrain and planned clearances are available, before incidental scatter. Target selectors match a request ID or an exact tag. For distance, each subject’s nearest distinct target must lie within the distance range. For separation, every distinct subject–target pair must lie within the range. Both measure Euclidean anchor distance and report the endpoint with the largest violation or preference deviation. Avoidance checks footprint overlap against selected footprints or reserved tiles and passes for an empty target set. Reachability needs a connected target for each subject. An absent optional subject is governed by its count constraint.

A **Planned site** request samples its desired quantity from the seed and places the sites before terrain generation. Wilderness Island allows 3–6 forage spots. Its **Reachable from** rule sets **Network hop range (tiles)** to 0–18. The network joins spots to the landing or to another spot already connected to it, using the shortest available links within the range. The planner checks the links on the finished terrain. A trail that targets the forage request uses its first planned spot as the endpoint. **Fixed tile** pins one instance to a specific coordinate.

Generation first uses desired minima for scatter and feature quantities, and a seeded quantity within the desired range for planned sites. Later attempts can use permitted count and separation minima, including omitting a trail whose absolute minimum is zero. The report lists each deviation and its weighted penalty. The penalty divides the deviation by the permitted range width with a denominator of at least one. Sorting uses validity first, then number of violations and preference penalty. Exhausting the attempt budget means the planner found no acceptable result in those attempts.

## Programmatic use and extension

For archetype authoring, read the descriptions on `islandSpecificationSchema` and `islandElementSchema` in `app/src/lib/islandPlanningModel.ts`. Calling `z.toJSONSchema` on either schema includes these descriptions. Use the authored Wilderness Island example in `islandPlanningExample.ts` to see how a landing, forage destination, optional trail and pine stands fit together. Use the project’s element, object and entity catalogs for IDs. The placement modules, scatter strategies and constraint evaluators define what the planner can actually build and check.

`generateIslandCandidates(specification, resources, seeds, options)` in `app/src/lib/islandPlanner.ts` is callable outside Electron. The desktop editor calls it in the Electron main process. Pass authored element definitions and the object and entity ID sets for the project. A batch supports up to eight seeds and defaults to six attempts per seed. Saved provenance includes the seed, revision, attempt budget, and snapshots of the specification and resolved definitions. `validateIslandCandidate(candidate, catalogs)` reevaluates persisted geometry and terrain without changing placements or regenerating the map.

- Add a tree, bush, stone, or forage placement by writing an element resource that uses `population` and referencing that definition from a request.
- Add a scatter strategy by defining its parameters in `islandPlanningModel.ts` and adding its ordering implementation to `islandScatterOrders`. Add a constraint variant there and its evaluator in `islandConstraints.ts`. Update the corresponding JSON schemas for each new authored variant.
- The beach and trail modules are registered in `islandFeatureRegistry.ts` under their Zod placement kinds. The beach supplies the boat approach, the land exit, and the shoreline requirements. Planned population sites also supply land access. The trail uses those published endpoints and reserves a corridor before geography runs. Generation and saved candidate validation use the same feature checks.
- A geography adapter implements `GeographyAdapter`. It receives bounds, the deterministic random stream, area claims, known blocking land footprints, and a list of connection claims. It returns terrain and one route slot per connection, with unsuccessful routes left empty. The programmatic generator accepts an adapter override. Reproduction with an override needs that same adapter implementation. The editor uses the built-in adapter.

## Capability matrix

| Capability | Status |
| --- | --- |
| Beach, trail, forage, trees, stones and bushes | Landing count and facing come from the archetype. Point, square footprint and clearance, landing region, and trail centerline/corridor are available. |
| Scatter and constraints | Fixed anchors, planned sites, seeded random and clustered scatter. Count, density, separation, distance, avoidance and reachability. |
| Candidate workflow | Batch preview, diagnostic reports, persistent geometry and provenance, and explicit planner curation. Edit the specification and generate another candidate to compare revisions. |
| Terrain and access | Provisional flat logical grid. Boat access and walking are checked with edge connectivity. |
| Camera and runtime | An explicit visibility constraint remains deferred and blocks curation. Unity rendering, sailing physics, terrain slopes, and runtime spawning are outside this planning slice. |
| Additional authoring | Natural harbours, piers, arbitrary region scopes, in-editor candidate geometry editing, and graph recipes are deferred. Unsupported executable data is rejected at resource validation. |

From `app/`, run `npm run test:unit -- src/lib/islandPlanner.test.ts` for headless generation and validation. The Electron flow is covered by `npm run test:e2e -- island-planning.spec.ts` after building the current renderer and Electron bundle with `npx vite build`.
