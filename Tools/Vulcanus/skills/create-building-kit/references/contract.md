# Vulcanus kit contract

## Resolve the files

| File under the project root | Meaning |
| --- | --- |
| `kits/atlantean.kit.json` | Version 1 resource. Its namespaced ID is selected by a building. Its source is project-relative. Use its appearance as a complete starter and remap the slots. |
| `assets/kits/atlantean/manifest.json` | Version 1, 16 pixels per tile, 1 unit per tile, Y up. Geometry, sprite, profile and optional Blender paths are local to this folder. |
| `materials/atlantean_teal_shingles.material.json` | Shared library resource. Texture and seasonal paths are project-relative. The material ID is independent of its filename. |
| `buildings/atlantean_hall.building.json` | A consumer with massing, floors and roof choices. Inspect the plan for explicit material and feature references when adapting it. |

The portable schemas cover building-kit, material, building and manifest. The manifest schema is generated from the editor parser. Cross-file constraints and Zod refinements also require the checker. In a checkout see parseArchitectureKit, appearanceProblems and architecturePlanProblems. A manifest-local materials array cannot supply library resources.

## Geometry and export

- Keep local asset IDs unique per collection. Geometry and sprite IDs use lowercase letters, digits and underscores. Use paths such as geometry/exterior_wall.glb, painted/onion_dome.png and details/crystal_lantern.png. Use forward slashes.
- A house needs exterior_wall and floor_slab. Add interior_wall for partitions and stairs for flights. Typical X/Y/Z dimensions in tiles are 4/3/0.4, 4/0.2/4, 4/3/0.2 and 1.4/1.5/2.4 respectively. Match the example pivots for compatible plans. Local +Z faces front, Y is up. Blender maps (x,y,z) to (x,z,−y). An object's origin is its assembly pivot.
- In blender~/pieces.blend name each mesh by local ID inside a top-level collection named by category. The exporter ignores objects directly in the scene root. Use one library material named by resource ID for ordinary meshes. Separate axis-aligned box parts can each use a different material. For painted meshes use one painted:<piece_id> material with an image texture node pointing inside the kit, and author UV0. A geometry entry uses exactly one of material or texture.
- Export one binary glTF per piece using the supplied tools/export_pieces.py or the editor. Run on a working copy. Create the geometry directory and a request JSON with absolute root and report paths, for example `{"root":"/work/assets/kits/lagoon","geometryFolder":"geometry","report":"/work/report.json"}`. Run `blender -b /work/assets/kits/lagoon/blender~/pieces.blend --python-exit-code 1 --python tools/export_pieces.py -- /work/request.json`. Check report.problems before applying anything. Merge report.pieces by ID into geometry with the measured bounds, sizeTiles, material or texture, boxes and triangle count. Remove obsolete fields when changing material mode. Preserve editor-authored stretch. Merge profiles and retain sprites. Check for unintended changes after an editor auto-export.
- Profiles are open edge chains in Blender's XZ plane in the profiles collection. Their points are in tiles. Surround stretch.x and stretch.y are increasing spans in **art pixels** across the opening. Preserve the fixed ends. Railings and merlons need boxes and stretch.x. Use repeat to duplicate inner elements. Compare window_surround_tidal and railing_tidal.

## Materials and wiring

- Supply at least one floor material. Use PNG or Aseprite. Image dimensions equal tilePixels plus twice borderPixels on each axis. A 32 by 32 tile with a one-pixel ring uses a 34 by 34 image. The ring supports nine-slice trim. Use inkedBorder when the ring already supplies the lines. A ridgeCap reference must resolve to a bordered material. Check verticalCourses and fallLine against the actual roof before copying settings.
- Set appearance.roof.kinds from gable, hip, shed and flat. Member dimensions are in art pixels. Copy the matching pieces slots from a working kit. Roof and ridge material slots require roof-category library IDs. Rake, eave and ridge take local geometry IDs. Ridge and saddle profiles take local profile IDs. Surrounds need the matching door_surround or window_surround category. Doors may also use painted door geometry.
- Sprite pixels must match the file. Set sizeTiles to pixels divided by 16. Anchors use top-left pixel coordinates. Use nearest filtering. For windows and doors test the opening against the actual art dimensions. Wall details use placement wall with decal, wear, clutter or ornament. Flat roof props use billboard and clutter. Connect them through adornments.rules. Modules refer to local piece IDs. A standalone mesh only appears when selected or placed.
- When making a new style, check every occurrence of the prior namespace and plan-specific IDs. Keep intentionally shared dependencies explicit. A kit copied under a new display name with the old resource ID will collide with its source.
