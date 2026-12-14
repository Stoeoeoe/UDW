---
name: create-building-kit
description: Create or extend modular Roemer building kits for the Vulcanus editor. Produce individual GLB meshes, 16-pixel-per-tile PNG materials and sprites, and the manifest and kit resource needed to preview them. Use for building kit asset requests, including material-only styles and standalone ChatGPT Desktop handoffs.
---

# Create a Roemer building kit

Use the user's requested architectural style and scope. A kit supplies reusable geometry and finishes. The building plan supplies room shapes, height, openings, and the compact exterior. Work against the current editor contract below and preserve existing asset IDs when extending a kit.

If the project is available, check `Tools/Vulcanus/app/src/lib/buildings/architectureKit.ts`, `Tools/Vulcanus/app/src/components/screens/building/ArchitecturePreview.tsx`, `Schemas/building-kit.schema.json`, and the Mediterranean kit under `Assets/Vulcan/0204project`. Use the project files as the authority if they have changed. The original building-editor handoff is historical. Its catalog includes geometry that the current assembler does not select automatically.

## Choose what to make

- For a new look with familiar shapes, reuse compatible structural GLBs when they are available. Create the new material tiles, door and window sprites, and appearance settings. The existing Mediterranean and Middle Eastern styles share geometry.
- For a standalone kit or a request for actual GLBs, deliver the individual `.glb` files. Make them with an available 3D exporter, such as scripted Blender, or generate valid binary glTF from mesh data. A model script can accompany the binaries for editability.
- Generate one reusable piece at a time. A fully assembled house or a combined catalog can serve as a preview. The editor consumes individual pieces and assembles the building from its plan.

## Geometry the editor actually uses

Dimensions below are the known-good Mediterranean reference in tile units, ordered X, Y, Z. Retain these dimensions and pivots when replacing a piece for the same plans. Supply only the conditional pieces that match the requested features.

| GLB asset ID | Required when | Reference geometry |
| --- | --- | --- |
| `exterior_wall` | Every building | `4 × 3 × 0.4`. Plain solid wall, length on X, thickness on Z. The assembler slices it into panels and scales pieces for trim. |
| `floor_slab` | Every building | `4 × 0.2 × 4`. Plain rectangular solid. The assembler places it so the walking surface is the top. |
| `interior_wall` | Plans with partitions, including the chapel vestibule | `4 × 3 × 0.2`. Same orientation as the exterior wall. |
| `stairs` | Plans with stairs | `1.4 × 1.5 × 2.4`. Ascends toward negative Z. The assembler scales it to the flight and storey rise. |
| `gable_roof` | Rectangular buildings with front or side gables | `4.4 × 1.6 × 4.4`. Ridge runs along Z at X = 0, with the eaves along the long sides. Use a pitched shell with a visible roof edge and underside. |
| `shed_roof` | Older east-wing attachment | `4.4 × 1.4 × 4.4`. Slopes across X, high at positive X in the GLB. The assembler flips it to drain outward. |
| `hip_roof` | Older entrance-tower attachment | `4.4 × 1.5 × 4.4`. Ridge runs along Z. |
| `roof_ridge`, `eave_trim`, `timber_beam` | When selected in the kit's finish slots for the rectangular roof | Ridge `0.6 × 0.3 × 4` and eave `0.4 × 0.4 × 4` run along Z. Rake beam `4 × 0.4 × 0.3` runs along X. |

Authored compact exteriors, such as the cross-shaped chapel, construct their gable, hip, and flat roof surfaces from section data. The rectangular flat-roof path also generates its deck and parapets. A new GLB named `corner_post`, `arched_window`, `dome`, or `chimney` will not change assembly on its own. The assembler cuts door and window openings and uses the kit's sprite finish slots. It generates wall beams and corner posts from `pieces.frame`, `facade.beamHeight`, `facade.postPixels`, and `facade.trimProjection`.

### GLB export contract

- Binary glTF 2.0 with one mesh and one triangle primitive per file. Include positions, normals, and UV0 (`TEXCOORD_0`). Keep hard edges on box-like geometry. Use a single simple material slot. The preview reads mesh-local geometry and substitutes the PNG from the manifest.
- Bake geometry into GLB coordinates and export with identity node transforms. GLB axes are X east, Y up, Z south, with one unit per tile. The plane at Y = 0 is the piece's base. Center the piece horizontally about local X and Z, with vertical base pivots at the bottom. For walls, the outward/front face is positive Z.
- Make the file self-contained, without external buffers or textures. Ordinary uncompressed geometry works with the editor's loader. Compute the manifest bounds as `[minXYZ, maxXYZ]` from exported positions, with `sizeTiles` equal to max minus min. Open the exported file and inspect the actual orientation and dimensions; exporter settings alone are insufficient.
- Lay out planar UVs as repeat coordinates using the material's `repeatTiles`. The editor projects some faces again for the fixed game camera. Keep structural silhouettes, slopes, edges, and reveals in the mesh and keep palette, grain, and tile patterns in the PNGs.

## Materials and details

- Use original or supplied artwork at native resolution. One texture pixel is one art pixel, with 16 art pixels per tile. Material PNGs tile seamlessly with nearest filtering. Compute `repeatTiles: [pixelWidth / 16, pixelHeight / 16]`, so a 64 × 48 slate texture repeats every 4 × 3 tiles. Include a `floor` material, a wall material, and a `roof` material for the authored compact exterior.
- Door and window sprites are transparent PNGs with `placement: "wall"` and nearest filtering. Set `sizeTiles` to the pixel dimensions divided by 16. `anchorPixels` is measured from the top left. Use a bottom-center anchor, such as `[8, 31]` for a 16 × 32 door. For structural opening sprites, leave a one-texel transparent border along the sides and bottom. The cutter uses the actual sprite dimensions. Check fit on a compact one-tile wall bay and beneath the intended beam.
- Keep moss, cracks, lamps, and similar details in separate transparent sprites. Wall adornments use categories `decal`, `wear`, `clutter`, or `ornament`. Draw `wear` sprites (cracks, patches, painted signs) opaque in the wall's own colours; the preview lights them like the wall. Flat-roof props use `placement: "billboard"` and `category: "clutter"`. Set style-specific placement, weathering, trim, corner posts, and shadows in kit appearance. The packaged [appearance starter](assets/appearance.json) is a complete example. Replace its IDs with assets in the new manifest, using `""` for unused finish slots.

## Package the result

Use this project-relative layout, substituting the user's ID and display name. Preserve the directory structure in the asset ZIP.

```text
kits/<slug>.kit.json
assets/kits/<slug>/manifest.json
assets/kits/<slug>/geometry/<piece_id>.glb
assets/kits/<slug>/materials/<material_id>.png
assets/kits/<slug>/details/<sprite_id>.png
```

The `.kit.json` resource has `formatVersion: 1`, a stable namespaced `id` such as `base:mediterranean`, a `name`, a `source` such as `assets/kits/<slug>/manifest.json`, and optional `appearance`. Apply the appearance starter as the `appearance` object with its finish slots resolved. For new authored roofs, set `pieces.roofMaterial` explicitly. `appearance.roof.kinds` controls the older rectangular roof picker and accepts `front-gable`, `side-gable`, and `flat`.

The manifest has `version: 1`, `pixelsPerTile: 16`, `unitsPerTile: 1`, `upAxis: "Y"`, and the `geometry`, `materials`, and `sprites` arrays. Each entry has a unique lowercase `id` using letters, digits, and underscores, a `category`, and a `file` path one folder below the manifest. Use forward slashes and lowercase paths. These example entries show the additional fields:

```json
{
  "geometry": [{"id":"exterior_wall","category":"wall","file":"geometry/exterior_wall.glb","material":"wall_plaster","sizeTiles":[4,3,0.4],"bounds":[[-2,0,-0.2],[2,3,0.2]]}],
  "materials": [{"id":"wall_plaster","category":"wall","file":"materials/wall_plaster.png","pixels":[32,32],"repeatTiles":[2,2],"filter":"nearest","wrap":"repeat"}],
  "sprites": [{"id":"door_entry","category":"door","file":"details/door_entry.png","pixels":[16,32],"anchorPixels":[8,31],"sizeTiles":[1,2],"placement":"wall","filter":"nearest"}]
}
```

## Verify before handing off

1. Check that every referenced file and material exists, IDs are unique within each array, and the PNG dimensions and GLB bounds match the manifest. Verify that each GLB opens as one mesh at the intended pivot, facing, and scale.
2. If Vulcanus is available, place the assets inside the project and select the manifest in **Kits**. Inspect the individual pieces and use **Preview house** with a plan that uses the new kit. Check both **Game camera** and **3D orbit**. Use a compact exterior with more than one section if the style has corner posts or roof transitions. Look for gaps at seams, incorrect texture density, clipped openings, and trim in the wrong places.
3. Hand over the actual asset ZIP and report exactly what you rendered and validated. If the editor or a 3D renderer was unavailable, identify which checks were structural and which previews still need inspection. Clearly label any concept art as a reference.
