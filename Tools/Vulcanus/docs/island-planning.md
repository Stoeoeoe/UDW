# Island Planning

Open **Choose editor → Island Archetypes** to find saved archetypes by name and edit each in its own tab. Start an archetype under **Island Planning → Archetypes → New archetype**. Use **Choose editor → Island Elements** to create or edit reusable element definitions. The forms use the resource Zod schemas to select and validate the fields for each placement, distribution, and constraint. Each request shows the placement fields for its selected element definition.

Use **Draft preview** in an archetype tab to generate from the current form, including unsaved edits. Keep the preview seed fixed to compare changes to the requests. Use **Island Planning → Candidates** to compare a seed batch and save or curate candidates. Enter `-1` in either seed field to pick a random seed each time. The preview and candidate details show the seed you can enter again to reproduce the result.

The preview shows generated dirt paths as orange terrain. Turn on **Show walkable routes** to inspect the shortest walkable links for the reachability rules after obstacles are placed. Red outlines mark destinations without a route.

Under **Island concept**, **Trail generation** uses relative weights to pick how the island’s dirt paths are laid out. Wilderness Island uses **Shortest** (4), **Scattered** (3), and **Dead ends** (3). Scattered dirt can fade out between reachable spots. Dead ends adds a walkable spur where space permits. You can also add **Winding** to let seeded noise steer the dirt paths within the network’s hop limit. Standalone trail requests can also paint dirt, including the optional trail from the landing to the first forage spot.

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
