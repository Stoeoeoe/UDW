# Art direction at 16 pixels per tile

Study the references at native resolution first. Identify one shape visible at thumbnail scale, one recurring construction detail and a restrained palette. Preserve the requested culture and mood. The examples show ways to solve rendering problems. Their sea motifs and palette belong to the Atlantean style.

## Read the examples

- Compare the Hall's stepped tower, the Archive's hipped roof and the Temple's broad roof. They expose the same tile at different scales and slopes. Follow the Hall's roof material through the plan, kit, material resource and Aseprite image. Compare the painted onion dome and its separate bronze ribs with the repeating roof. Inspect the Mediterranean chapel for another construction vocabulary.
- In the ZIP match each case in previews/report.json to its image and edge overlay. These are working project references, with measured outline issues recorded in the report. The snapshots use freshly exported geometry. The screenshots show the live project at audit time.
- Compare window_surround_tidal with the trident glass. Most of the detail budget goes into the glass. The surround uses a quiet lintel, two jambs and a sill. The small vent uses a dark upper reveal and pale lower lip to read as an opening. A second dark tint over painted ink can turn it into a sticker.

## Choose the right surface

- Let large wall planes rest. Check the sunlit face against the source swatch. Let eaves, sills and projecting elements cast short shadows. Avoid baking a second heavy shadow into the texture. Check the tower shadow on the lower roof and the readability of shaded windows before changing kit-wide grading.
- Paint repeatable surfaces with connected clusters and controlled variation. The slate shell example staggers courses across a 48 by 48 repeat, with three lip shapes and five related ramps. Test the wrap across four copies. Follow the slope and check the last course against ridge, hip and verge. Avoid isolated bright dots and seams continuing across trim.
- For curved shafts, domes and tiny metallic ribs, inspect the UV layout. Paint broad value bands, one lit edge and a darker return. Reserve a few pixels for flutes or insets. If the bands jump at the seam, fix the UVs. Keep load-bearing ribs visible at native size.
- Give a lamp a visible mount, a readable glass mass and a small bright center. For coral or foliage, leave negative space between unequal branches and show the support. Judge the silhouette against the actual wall.

## Review

Compare before and after at 1×, then enlarge with nearest-neighbor sampling to diagnose single pixels. Test a small and large opening, a long facade, a multi-block junction, side and rear edges and a different seed where rules scatter details. Use Game camera for the final pixel read and 3D orbit for gaps, pivots, UV seams and intersections. Inspect outline warnings on the overlays before deciding a texture needs more ink. Refresh affected exterior bakes in Vulcanus once approved for the target project.
