---
name: pixel-sprites
description: Paint or repaint small pixel-art sprites (props, kit details, furniture, items) for Urdew Valley and Vulcanus kits in the project's house style, written as compact text sprites that a script renders to PNG. Use whenever a sprite is drawn, smoothed, restyled or reviewed.
---

# Pixel sprites

Sprites are written as text in a small sprite language (below), rendered by `scripts/sprite.py`, checked, and
previewed beside reference sprites. Never paint sprites with ad-hoc procedural scripts: the text is the source of truth,
it is cheap to read and edit pixel by pixel, and the palette keeps colours consistent across a kit.

## The house style

The style is that of `examples/reference/` (a sheet the user chose as the target). It is **neither flat nor
pillow-shaded**: every form is shaded as a solid lit from the upper left, sub-form by sub-form, in crisp steps.

**Outline**
- Every object has a closed 1 px outline in a **near-black tinted toward its material**: warm brown-black on wood
  (`oak.out` #381c0a), green-black on iron (#0b1917), blue-black on stone (#263138), navy on crystal. Never pure black,
  never a mid-grey.
- Soft, warm, glowing or edible things (cheese, bread, flame) outline in the **darkest shade of their own ramp**
  instead (see `cheese_wheel`).
- Inner lines (lid seams, plank gaps, tile overlaps, the mouth of a barrel) use the outline colour or shade 0 so the
  silhouette and the inner structure read as one drawing.
- One outline per object: where two parts touch, the line between them is a single pixel, not two.
- Wall-mounted details (reliefs, crests, vents, friezes) and pale stone keep the same full near-black outline as
  free-standing props. A softer outline on the lit top/left edges was tried and looked nicer in isolation, but the
  user chose consistency with the many outlined assets (2026-12-18).

**Ramps**
- 3–5 shades per material plus outline, chosen from `palette.json`. Hue-shift them: shadows lean cooler or redder
  (wood toward red-brown, crystal toward navy), lights lean warmer and paler. Neighbouring shades are clearly distinct,
  never a 7-step smooth gradient.
- Steps are **crisp bands**. No dithering, no blurred gradients, no anti-aliasing against the outline.
- A sprite uses 2–4 materials. More reads as noise at game scale.

**Light and form**
- Light comes from the **upper left**. Top faces and left faces are lightest, front faces mid, right faces and
  undersides darkest. Shade by **plane**, not by distance from the edge (that is pillow-shading).
- Shade every **sub-form** on its own: each plank, roof tile, shard, barrel stave and lid gets its own lit edge and its
  own shadow. This is what gives the reference its richness; one gradient over the whole object looks flat or blurry.
- A 1 px **highlight edge** runs along the top or left of a lit form (the chest lid's inner frame, a tile's top).
- Cast/contact shadow: the shade under an overhang (beneath a lid, where a shard enters its dish) drops one or two steps.
- Containers seen from above show their opening: a light rim, then a dark mouth (`barrels`).

**Texture and highlights**
- Material texture comes in **clusters**: wood grain as horizontal streaks 2–6 px long in two neighbouring shades,
  stone striations, cheese holes as 1–2 px pockets. Never scattered single-pixel specks.
- Near-identical twin tones (as in the roof tiles) can vary repeated tiles subtly; they count as one shade.
- Glass, crystal, metal and liquids get **one glint**: a single near-white pixel (`material.glint`) on the upper-left of
  the form, sometimes with a short lighter streak beside it. Matte materials get none.

**Size and silhouette**
- Read the object at 1×: a clear, characterful silhouette first; interior detail second.
- Small parts are at least 2 px wide so they still get light and shadow (a 1 px coral branch is all outline).
- Match the scale and outline weight of the kit's existing sprites; open the neighbours before drawing.

**Do not**
- Flat fills with a single highlight strip (too graphic for this style).
- Pillow-shading: light in the centre, dark towards every edge.
- Smooth 6+ step gradients or blur (reads as soft and muddy).
- Pure black outlines, or outlines that are lighter than the interior shadow.
- Random noise, flecks, or dithering for texture.

## Sprite language

```
; comments start with ';'
sprite crystal_cluster 16x20
outline auto                ; optional: adds each material's outline around its pixels
a=teal.0 b=teal.1 d=teal.2 f=teal.3 i=teal.4 j=teal.glint
c=stone.1 e=stone.2 g=stone.3 h=stone.4 x=#2a1f3c
grid
......ifd.......
......ifd.......
(exactly H rows of exactly W key characters; no comments inside the grid)
```

- `sprite NAME WxH` names the PNG and fixes the size.
- Keys are single characters; `.` is always clear. A value is `material.N` (shade N, 0 = darkest), `material.out`,
  `material.glint`, a raw `#rrggbb` / `#rrggbbaa`, or `clear`. Any number of keys per line.
- `outline auto` fills every clear pixel that touches a material pixel (4-neighbour) with that material's outline.
  `outline auto #rrggbb` also outlines raw-hex pixels in that colour. Draw outlines explicitly with `material.out`
  where auto would be wrong (inner lines, merged outlines between parts); explicit and auto mix freely.
  Auto outlines fill gaps narrower than 3 px: leave at least 3 clear rows/columns where background must show
  through (under a handle, between legs).
- Prefer palette materials. Raw hex is fine while exploring; add the ramp to `palette.json` once it is approved.

## Palette

`palette.json` holds every approved material: `shades` (darkest to lightest), `outline`, optional `glint`, and a `use`
note. Add a material when a new one is approved; never tweak a ramp silently, since every sprite using it changes.

## Workflow

1. Look at the existing sprite (if any) and two or three neighbours in the same kit at 1× and 6–8×. Note the size,
   outline colour and materials.
2. Pick materials from `palette.json` (or propose a new ramp, with hex values, for approval).
3. Write the `.sprite` file. Work out the planes first (which faces are lit, mid, dark), then sub-forms, then the
   highlight edge, contact shadows, texture clusters and the glint.
4. Render and check:
   `python .claude/skills/pixel-sprites/scripts/sprite.py render my.sprite --out OUTDIR --preview sheet.png --scale 8 --with neighbour.png`
   Fix every warning or know why it is deliberate (cheese holes are deliberate specks; open containers and tiling
   textures can trip the light check).
5. Show the user the preview beside the old sprite and a reference before replacing any kit sprite. Then render the
   sprite in its building or map at game scale, cropped tightly.

To start from an existing PNG: `sprite.py from-png old.png --name NAME --auto-outline > NAME.sprite` converts it
losslessly, mapping colours to palette materials where they match exactly.

Keep iterations cheap: change the text, re-render, look at one small preview. Do not re-read full renders or write
throwaway paint scripts.

## Examples

- `examples/reference/`: the target style. `chest` (plank grain, lid frame, shadow under the lid, iron lock),
  `barrels` (staves, open mouth, water with glint), `roof_tiles` (per-tile light, twin tones), `iron_pot` (3 shades),
  `stone_slab` (striations, heavier lower-right outline), `mirror_crystal` (faceted glass on a stand),
  `cheese_wheel` (outline in its own dark, holes), `sack`, `milk_bottle` (glass with glint).
- `examples/atlantean/`: approved Atlantean props in this style: `crystal_cluster` (faceted prisms, contact shadow,
  glints), `potted_coral` (each branch a lit cylinder), `crystal_lantern`.
