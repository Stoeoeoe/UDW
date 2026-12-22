---
name: create-building-kit
description: Create, extend, or restyle Vulcanus modular building kits from a brief, reference images, or supplied assets. Use for architecture kit geometry, Blender pieces, Aseprite materials, pixel art details, modules, kit validation and portable kit ZIPs.
---

# Author a Vulcanus building kit

Read the brief and inspect the supplied references. Work through asset creation, integration, visual checks and delivery when the tools allow it. For an open brief, choose a coherent direction and record assumptions. Ask only when a missing decision changes the requested scope or risks overwriting existing content.

## Find the working files

- In a checkout use `Assets/Vulcan/0204project` as the example project, `Schemas/` for resource schemas, and `Tools/Vulcanus/app/src/lib/buildings/` for the current runtime contract. Look at architectureKit.ts, kitAppearance.ts, buildingMaterial.ts and exterior.ts before changing the corresponding assets. Check app/docs/building-editor.md for preview and bake operations. Prefer the live target version when it differs from the snapshot.
- In the portable ZIP use `examples/` as the reference project root, `schemas/` for JSON contracts, `tools/` for the exporter and checker, and `previews/report.json` to match images to plans. The examples are a content subset for study and validation. Opening the editor requires an existing Vulcanus project.
- Read [the contract](references/contract.md) before authoring. Read [art direction and review](references/art.md) when making visual changes.

## Build and iterate

1. Identify new kit, existing kit update, or finish-only variant. Trace each reference to a design choice such as roof silhouette, opening rhythm, materials or motif. Check both the kit and an actual plan. A plan can override the roof material or place a feature directly.
2. For a new kit choose a unique resource ID, folder and material namespace. Use a working example for structure. Replace style-specific art and IDs throughout the manifest, Blender slots, materials, appearance, rules and test plan. Reuse geometry only where it fits the brief. For updates retain stable IDs, pivots, anchors, stretch settings and user changes. Check shared material consumers before changing their look.
3. Build one representative bay and roof junction first. Test in a real building, then extend the winning treatment across the requested set. Wire each new part into a slot, rule, module or placed feature. Keep editable sources and exported assets paired.
4. Validate the target folder, then inspect actual renders. Follow [the delivery instructions](HANDOFF.md) for packaging and a reusable prompt. Report checks run, remaining warnings and any unverified views.

## Refresh the portable ZIP from a checkout

With the Vulcanus app dependencies installed, run from `Tools/Vulcanus/app` using an available headless browser channel. The audit also produces images for cases with outline warnings. Inspect its report and keep those findings with the images.

```sh
npm run audit:buildings -- --houses atlantean_hall,tide_archive,atlantean_temple,chapel --materials authored --seeds authored --out ../../../Temp/kit-guide
node ../skills/create-building-kit/scripts/package.mjs ../../../Temp/kit-guide blender ../../../create-building-kit.zip aseprite
```

Pass absolute Blender and Aseprite executable paths if needed. The packager stages fresh GLBs from the two example Blender files, preserves kit stretch metadata, renders PNG swatches, checks the snapshots and writes the archive. It leaves the project assets alone.
