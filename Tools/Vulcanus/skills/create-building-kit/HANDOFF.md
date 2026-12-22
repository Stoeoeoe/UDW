# Give this folder to an external AI

Attach the ZIP and your style references. Use this prompt with an AI that can read attachments and create files.

> Open create-building-kit/SKILL.md and follow it. Create a new Vulcanus building kit called [name] based on the attached references. Use [namespace:building_kit] and [folder slug]. Take the lead on design and implementation. Reference 1 sets the architecture, reference 2 sets the palette, and reference 3 sets ornament density. Keep [features]. Avoid [features]. Make the silhouette distinct from the examples. Deliver the reusable assets, editable sources, actual geometry, materials, working kit resource and a small example plan that demonstrates the style. Run the supplied checker, show previews if possible and return the project-relative ZIP. Identify anything you could not build or verify.

For an update, attach the current kit and its shared material dependencies, then replace the creation brief with this one.

> Update [kit ID] in the attached project subset. Preserve its IDs and existing building layouts. Change [parts] to match [references]. Keep [parts] unchanged. Test against [plans]. Return only changed and new files, list any required removals separately, and describe how you checked the result.

## What to return

Inspect the PNG swatches in `previews/materials/` if you cannot open the Aseprite sources. The examples' optional `$schema` links are relative to this handoff. Remove those links or point them at the target project's schemas before delivery.

Put `kits/`, `assets/kits/`, `materials/` and any requested `buildings/` directly at the archive root. Include referenced textures, sources and individual GLBs. Keep reference packs, audit output, editor caches, .meta files and backups out of the import ZIP. Supply previews and verification notes alongside it. List dependencies retained from the target project.

For an update, overlay the changed files on an isolated copy of the target project before checking. For a new standalone kit, extract the returned archive into an empty folder and check that folder. From this handoff directory use Node.js with the bundled checker. No npm install is necessary.

```sh
node tools/check-kit.cjs examples kits/atlantean.kit.json
node tools/check-kit.cjs examples kits/mediterranean.kit.json
node tools/check-kit.cjs /path/to/extracted-output kits/your-slug.kit.json
```

Validate resource JSON against the matching Draft 7 schemas as well. The checker runs the Vulcanus manifest, material and appearance parsers plus file, dimension and GLB metadata checks. It reads the whole supplied material library. It does not validate building plans, render pixels, inspect the Blender scene or test gameplay. When working without Vulcanus, label any Blender renders as such and leave game-camera review and baking explicitly pending. If file generation is unavailable, report that limitation and provide the most useful reproducible sources possible.
