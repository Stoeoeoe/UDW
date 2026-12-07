# Building grammar (design)

Status: proposal. Nothing here is built yet. [building-editor.md](building-editor.md) describes what exists today.

## Goal

A building's exterior should come from two inputs and nothing else:

1. **Massing:** what the building author draws. Boxes, holes and roofs.
2. **Kit rules:** what the kit author writes. How walls, storeys, openings, roofs and props look.

The construction code should know no archetypes. There should be no "wing", "tower" or "courtyard house" in code, and no style number such as a window size, a door profile or a roof fraction. A new building shape should need only new massing. A new style should need only a new kit. A chapel restyled from Mediterranean to Middle Eastern should still be a sensible building.

## Today

There are two construction paths.

- **Legacy rectangular path:** `assembleFloor`, `assembleWing`, `assembleTower`, the courtyard branches, `flatRoof` and the per-kind gable code. It handles one rectangle plus fixed attachments:
  - the wing is east only;
  - the tower is south, with a hipped roof and a built-in belfry;
  - the entrance must be on the south wall.
- **`exterior.sections` path** in `exterior.ts`: a per-tile mesher for arbitrary boxes. Only the chapel uses it. It lacks:
  - opening dressing;
  - adornments;
  - parapets;
  - ridge and rake pieces;
  - storey beams.

Style numbers live in code:

- `windowSizes`;
- the door profile;
- the shed rise of 1.1;
- `wingRoofFraction`;
- the 0.425 factor.

Other problems:

- Opening dressing (jambs, sill, step, lintel, contact shadow) is written three to four times.
- `chimney` is a schema field that is always refused.

Unity does not read building or kit JSON yet; a search of the C# code finds no consumer. A format change therefore touches Vulcanus, its schemas and the six base buildings only.

## Part 1: Massing

Massing replaces `wing`, `tower`, `courtyards`, `exterior.sections` and the rectangular `roof` field. It is authored in **exterior tiles**, the same space `exterior.sections` uses today. The interior plan stays as it is: floors, rooms, inner walls and stairs.

```jsonc
"massing": {
  "blocks": [
    {
      "id": "nave",
      "x": 2, "y": 0, "width": 7, "depth": 8,
      "storeys": 1,                 // count; storey height comes from the kit
      "height": 3.25,               // optional override in tiles, for halls and towers
      "base": 0,                    // optional: starts on top of another block (in tiles)
      "roof": { "kind": "gable", "ridge": "y", "rise": 2 },
      "tags": ["hall"]              // free words kit rules can match, e.g. "tower", "hall"
    }
  ],
  "holes": [
    { "id": "court", "x": 4, "y": 4, "width": 4, "depth": 4, "tags": ["courtyard"] }
  ],
  "entrance": { "x": 5, "y": 9, "side": "south" },
  "openings": [
    { "id": "belfry-west", "block": "belfry", "side": "west", "storey": 1, "at": 0.5, "piece": "smallWindow" }
  ],
  "features": [
    { "module": "belfry", "block": "belfry" }
  ]
}
```

Rules for the mesher:

- **Union.** Blocks merge into one shell. A wall face exists only where a block edge is not covered by another block of at least the same height. The chapel's nave and transept show this already.
- **Holes.** A hole cuts through every block it overlaps. Its edge walls get the role `courtyard`. This replaces the courtyard code and works for any number of holes.
- **Roof kinds:** `flat`, `gable`, `hip`, `shed` and `none`.
  - `ridge` gives the gable's axis: `x` is today's `gable-east` and `side-gable`; `y` is `gable-south` and `front-gable`.
  - `shed` slopes down towards `side`.
  - `none` is for a block whose top is covered by a feature module.
  - A kit lists the kinds it allows, as `roof.kinds` does today.
- **Entrance.** The entrance may be on any side. Its side becomes the wall role `front` for that block. The other faces of the same orientation are also `front`.
- **Openings.** Windows are placed by the kit's facade rules (Part 2). Authors pin an opening only where they want one rule broken, as the chapel's belfry windows do. Interior doors and windows on the plan keep projecting onto the exterior as they do today.

## Part 2: Kit rules

The kit's `appearance` keeps its lighting, grade and shadow blocks unchanged. The pieces, facade, roof and adornment blocks become three rule groups:

- `walls`: what a wall face looks like, by role and storey zone;
- `openings`: how an opening is framed, and where windows go;
- `roofs`: what each roof kind and edge gets, plus feature modules.

Adornments stay as they are, with one change: `walls` in an adornment rule now means wall roles, not compass sides.

### Wall roles and zones

Each wall face gets one **role**:

| Role | Meaning |
|---|---|
| `front` | Faces the same way as the entrance |
| `side` | Faces left or right of the entrance |
| `back` | Faces away from the entrance |
| `courtyard` | Edge of a hole |
| `gable` | Triangle above a gable roof's end wall |

Each storey of a face is cut into **zones**, from bottom to top:

| Zone | Where |
|---|---|
| `plinth` | Foot of the ground storey |
| `body` | The wall of each storey |
| `band` | Seam between two storeys |
| `crown` | Top of the top storey: frieze, cornice or parapet base |

Each storey is cut sideways into **bays** of `bayWidth`. A bay is `entrance`, `edge` (first or last) or `middle`.

### Rule shape

A rule has a `when` (all optional; a missing key matches everything) and what it gives:

```jsonc
{ "when": { "role": ["front", "side"], "zone": "band", "tags": ["tower"] },
  "material": "timber", "height": 0.25, "alongGrain": true }
```

Later rules override earlier ones, as in CSS. That lets a kit say "everything is plaster" and then "tower plinths are ashlar" without listing every case.

### Mediterranean kit, written as rules

```jsonc
"walls": {
  "storeyHeight": 3,           // today: the stock exterior_wall height
  "bayWidth": 3,               // new value, to be tuned
  "rules": [
    { "material": "plaster_cream" },
    { "when": { "zone": "plinth" }, "material": "ashlar_foundation", "height": 0.5, "depthPixels": 2 },
    { "when": { "zone": "band" }, "material": "timber", "height": 0.25, "alongGrain": true },
    { "when": { "role": "gable" }, "material": "timber" },
    { "when": { "zone": "body" }, "posts": { "material": "timber", "pixels": 3, "at": "corners" } }
  ]
},
"openings": {
  "frame": { "jambWidthPixels": 2, "jambDepthPixels": 2, "sillHeightPixels": 2, "sillDepthPixels": 1,
             "sillOverhangPixels": 4, "trim": "stone_dressed", "trimProjection": 0.05 },
  "door": { "piece": "door_arch", "step": { "depthPixels": 7, "extraWidthPixels": 4 } },
  "pieces": { "smallWindow": "window_arch_glazed", "window": "window_arch_medium",
              "largeWindow": "window_arch_large", "vent": "vent_arch" },
  "placement": [
    { "when": { "zone": "body", "storey": 0, "bay": "middle" }, "piece": "window" },
    { "when": { "zone": "body", "storey": 1 }, "piece": "smallWindow" },
    { "when": { "role": "gable" }, "piece": "vent", "tint": "#ffffff" }
  ]
},
"roofs": {
  "kinds": ["gable"],
  "overhang": 0.2, "pitch": 1,
  "faces": { "material": "roof_slate_coarse", "light": "#f3e7de", "shade": "#c8b1aa", "underside": "#c4afa8" },
  "edges": [
    { "edge": "ridge", "piece": "roof_ridge", "riseRatio": 0.8125 },
    { "edge": "rake", "piece": "timber_beam", "pixels": 4, "depth": 0.24, "projection": 0.02, "rear": false },
    { "edge": "eave", "piece": "eave_trim", "pixels": 3 },
    { "edge": "verge", "material": "roof_verge_slate" }
  ]
}
```

### Middle Eastern kit, written as rules

```jsonc
"walls": {
  "storeyHeight": 3,           // today: the stock exterior_wall height
  "bayWidth": 3,               // new value, to be tuned
  "rules": [
    { "material": "adobe_plaster" },
    { "when": { "zone": "plinth" }, "material": "sandstone_ashlar", "height": 0.375, "depthPixels": 2 },
    { "when": { "zone": "crown", "role": ["front", "side"] }, "material": "tile_frieze", "pixels": 6 }
  ]
},
"openings": {
  "frame": { "jambWidthPixels": 2, "jambDepthPixels": 2, "sillHeightPixels": 2, "sillDepthPixels": 1,
             "sillOverhangPixels": 2, "trim": "sandstone_dressed", "trimProjection": 0.05 },
  "door": { "piece": "door_pointed_teal", "step": { "depthPixels": 7, "extraWidthPixels": 4 } },
  "pieces": { "smallWindow": "window_lattice_small", "window": "window_lattice_medium",
              "largeWindow": "window_lattice_large" },
  "placement": [
    { "when": { "zone": "body", "storey": 0, "bay": "middle" }, "piece": "largeWindow" },
    { "when": { "zone": "body", "role": "courtyard" }, "piece": "smallWindow" }
  ]
},
"roofs": {
  "kinds": ["flat"],
  "edges": [
    { "edge": "parapet", "height": 0.5, "copingPixels": 2 },
    { "edge": "parapet", "when": { "role": "front" }, "merlons": { "pixels": 4, "gapPixels": 4, "heightPixels": 4 } }
  ]
},
"modules": {
  "wind-tower": { "block": { "width": 1, "depth": 1, "height": 1.5 }, "roof": "flat", "openings": ["vent"] }
}
```

The adornment rules of both kits carry over unchanged, except that `south` becomes `front`, `north` becomes `back`, and `west` and `east` become `side`.

### Feature modules

A module is a small block template a kit offers, such as `belfry`, `chimney`, `wind-tower` or `dome`. A building places one with `features`. The template is massing (a block, a roof kind, openings) and is meshed by the same code as everything else. The chapel's hardcoded belfry becomes a kit module, and the dead `chimney` field becomes `{ "module": "chimney" }` where a kit offers it.

## Part 3: Converting the six buildings

| Building | Today | Massing |
|---|---|---|
| `terrace-house` | 6x5, front gable | One block, `gable` ridge `y`, 1 storey |
| `terrace-house-wing` | 6x5 front gable + east wing (span 3, projection 4, passage 1) | Main block plus a wing block to the east, lower `height`, `gable` ridge `x`. The wing's room, floor and passage stay on the interior plan. |
| `middle_eastern` | 6x5 flat | One block, `flat` |
| `courtyard-house` | 12x12 flat, courtyard 4,4 4x4 | One block, `flat`, plus one hole tagged `courtyard` |
| `wide_building` | 19x7 front gable, 2 floors | One block, `storeys: 2`, `gable` ridge `y`. The band rule gives the mid-girt beam. |
| `chapel` | Exterior sections nave, transept, belfry | The three sections become blocks one for one. The belfry roof `hip` stays; its belfry dressing becomes a module. The seven windows become pinned `openings`. |

The conversion is a one-off script that rewrites the six files. There is no loader for the old fields: the game is still prototyping and nothing outside Vulcanus reads these files.

## Part 4: What gets deleted

- `assembleWing`, `assembleTower`, and the courtyard and per-kind gable branches in `architectureKit.ts`;
- `flatRoof` as a separate path, since parapets become roof edge rules;
- the `wing`, `tower`, `courtyards`, `chimney` and `exterior` building fields, and the top-level `roof` field;
- the wing and tower inspector controls, replaced by one block list;
- the courtyard drawing in `PlanCanvas`, replaced by a block and hole overlay;
- `windowSizes`, the door profile, `wingRoofFraction`, the 0.425 factor and the shed rise of 1.1. Each becomes a kit value or goes away;
- the three or four copies of opening dressing, replaced by one `dressOpening`;
- the matching parts of both JSON schemas.

## Part 5: Phases

Each phase ends with all six buildings rendering, and with no legacy path left behind for what it replaced.

- **A: Massing.**
  - Blocks, holes and roof kinds in the schema.
  - One mesher, grown from `exterior.ts`, with dressing, adornments, parapets, ridge, rake and beams ported to it.
  - The conversion script.
  - Delete the legacy path.
  - Block editing in the inspector and plan.
- **B: Facade grammar.**
  - Wall roles, zones and bays.
  - Wall and opening rules.
  - Automatic window placement, with pinned openings as overrides.
  - Both kits rewritten as rules.
- **C: Roofs and modules.**
  - Roof edge rules: parapet, merlons, ridge, rake, eave.
  - Feature modules: belfry, chimney, wind tower, dome.
- **D: Variety.**
  - The kit gives ranges, such as storeys 1–2, bay width 2–4 or window chance.
  - A building seed picks within them.
  - Age and wealth sliders choose adornment and material variants.
  - "Restyle" swaps a building's kit in one click.
- **E: Ensembles.**
  - A row or street is a list of buildings sharing party walls.
  - Each building is seeded from the street, so a street varies without per-house authoring.

Phases D and E are the "dream bigger" part. They need nothing beyond A–C, which is why A–C come first.

## Open questions

1. **Coordinates.** Should blocks be authored in exterior tiles, as `exterior.sections` is today? Or should they be authored in interior tiles and squashed by the compact exterior mapping (2/3 width, 1/2 depth)?
2. **Window placement.** Should facade rules place windows on their own (phase B)? Or should every window stay authored, with rules only dressing them?
3. **The chapel's belfry.** Should the belfry become a kit module, or stay a plain tagged block with pinned windows?
4. **Unity.** Is it right that Unity will consume the finished exterior (mesh or render), and never massing or rules? If Unity should read the building JSON later, the format needs a stable contract now.
