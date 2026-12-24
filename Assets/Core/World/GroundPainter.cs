using System;
using System.Collections.Generic;
using Core.Tile.Vulcanus;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Paints a world's flat ground once, when it loads, into a texture with one texel per world texel (16 per tile) that
    /// the land and the cliff lips show (<see cref="GroundCanvas"/>). Each texel takes:
    /// - its material: each material's weight in the material map's cells, smoothed between cell centres, picks the
    ///   heaviest material, or by noise the next heaviest in proportion to its share, so blends and borders mix the two
    ///   texel by texel, mostly in two-texel bumps (<see cref="MaterialAt"/>). Ground keeps to its level: where the
    ///   smoothed outline of a plateau (<see cref="TerrainHeightField"/>) draws a texel at another level than its tile's,
    ///   the texel takes the ground of the nearest neighbouring tile at that level, and cells at other levels never mix
    ///   in, so a cliff is always a clean edge;
    /// - over that, the material of any road (<see cref="GroundRoad"/>) whose curve passes within half its width, only
    ///   where the texel lies at the level of the road beside it, so a road never spills over a cliff
    ///   (<see cref="PaintRoad"/>): an edge that swells a little along the road, lets grass tufts reach over it and blends
    ///   into the ground by noise, fading out where the road meets a gap. Patchy trails instead tint the ground in
    ///   scattered patches (<see cref="PaintPatch"/>);
    /// - the texel of that material's tile, a variant picked per tile, or of its patch tile where the material's patch
    ///   noise is high: patches have ragged two-texel edges like material borders;
    /// - under ponds, mud for their beds, and around them banks of wet mud and damp grass (<see cref="PaintBanks"/>);
    /// - the palette's rim tint where it borders a material stacked lower, and on roads their wear (<see cref="WearRoad"/>).
    /// Then each definition's detail is stamped over its material, keeping clear of other materials, evenly or only where
    /// its clump noise is high.
    /// </summary>
    public static class GroundPainter
    {
        public const int TileSize = LowResCamera.PixelsPerUnit;

        private const int TexelsPerCell = TileSize / GroundMaterialMap.CellsPerTile;

        /// <summary>The painted ground's texels, row-major from the south-west corner.</summary>
        /// <param name="maps">The world's tile levels and slopes, which the height field was built from.</param>
        /// <param name="heights">The drawn height of every texel.</param>
        /// <param name="roads">Roads painted over the ground as curves.</param>
        /// <param name="pondBeds">
        /// Where ponds lie, one value per texel, 0 where dry; their beds are mud, which shows through the shallows.
        /// </param>
        /// <summary>
        /// Draws each stamp's pixels over the painted ground in their authored colour, blended by their alpha, and returns
        /// the ground.
        /// </summary>
        internal static Color32[] PaintStamps(Color32[] ground, int width, IReadOnlyList<VulcanusImportedMap.PlacedStamp> stamps)
        {
            var sheets = new Dictionary<Texture2D, Color32[]>();
            foreach (var stamp in stamps)
            {
                if (!sheets.TryGetValue(stamp.sheet, out var art))
                {
                    if (!stamp.sheet.isReadable)
                        throw new InvalidOperationException($"Stamp '{stamp.instanceId}' uses sheet '{stamp.sheet.name}', which is not readable.");
                    sheets[stamp.sheet] = art = stamp.sheet.GetPixels32();
                }
                int left = stamp.tile.x * TileSize, bottom = stamp.tile.y * TileSize;
                for (var y = 0; y < stamp.pixels.height; y++)
                for (var x = 0; x < stamp.pixels.width; x++)
                {
                    var pixel = art[(stamp.pixels.y + y) * stamp.sheet.width + stamp.pixels.x + x];
                    if (pixel.a == 0) continue;
                    var index = (bottom + y) * width + left + x;
                    var under = ground[index];
                    ground[index] = Color32.Lerp(under, pixel, pixel.a / 255f);
                    ground[index].a = under.a;
                }
            }
            return ground;
        }

        public static Color32[] PaintPixels(GroundMaterialMap materials, WorldMaps maps, TerrainHeightField heights,
            TerrainPalette palette, int seed, System.Collections.Generic.IReadOnlyList<GroundRoad> roads, byte[] pondBeds = null,
            float[] inlandDistances = null)
            => PaintPixels(materials, maps, heights, palette, seed, roads, pondBeds, inlandDistances, out _);

        public static Color32[] PaintPixels(GroundMaterialMap materials, WorldMaps maps, TerrainHeightField heights,
            TerrainPalette palette, int seed, System.Collections.Generic.IReadOnlyList<GroundRoad> roads, byte[] pondBeds,
            float[] inlandDistances, out byte[] emission)
        {
            if (maps.Width * GroundMaterialMap.CellsPerTile != materials.Width || maps.Height * GroundMaterialMap.CellsPerTile != materials.Height
                || heights.Width != maps.Width * TileSize || heights.Height != maps.Height * TileSize)
                throw new ArgumentException("The ground's materials, maps and heights must cover the same world.");
            var definitions = palette.ByMaterial();
            var priority = Array.ConvertAll(definitions, definition => definition.edgePriority < 0 ? (int)definition.material : definition.edgePriority);
            int width = materials.Width * TexelsPerCell, height = materials.Height * TexelsPerCell;

            var material = new byte[width * height];
            var materialWeights = new float[GroundMaterialMap.MaterialCount];
            var organicEdge = palette.macroContrast > 0f;
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                material[y * width + x] = (byte)MaterialAt(materials, maps, heights, x, y, materialWeights, organicEdge, seed);
            var roadMarks = roads.Count > 0 || pondBeds != null ? new RoadMarks(width * height) : null;
            foreach (var road in roads) PaintRoad(road, material, roadMarks, maps, heights);
            if (pondBeds != null)
            {
                if (pondBeds.Length != material.Length) throw new ArgumentException("The pond beds must cover the world's texels.", nameof(pondBeds));
                for (var i = 0; i < material.Length; i++)
                {
                    if (pondBeds[i] == 0) continue;
                    material[i] = (byte)GroundMaterial.Mud;
                    roadMarks.Across[i] = float.MaxValue;
                    roadMarks.Patch[i] = RoadMarks.NoPatch;
                }
                PaintBanks(pondBeds, roadMarks, width, height);
            }

            var tiles = new Color32[definitions.Length][];
            var patchTiles = new Color32[definitions.Length][];
            var variationTiles = new Color32[definitions.Length][][];
            var emissionMasks = new Color32[definitions.Length][];
            var hasEmission = false;
            for (var i = 0; i < definitions.Length; i++)
            {
                tiles[i] = definitions[i].tiles.GetPixels32();
                if (definitions[i].patchTiles) patchTiles[i] = definitions[i].patchTiles.GetPixels32();
                variationTiles[i] = Array.ConvertAll(definitions[i].variations, variation => variation.tiles.GetPixels32());
                if (definitions[i].emissionMask)
                {
                    emissionMasks[i] = definitions[i].emissionMask.GetPixels32();
                    hasEmission = true;
                }
                else if (definitions[i].emission > 0f)
                {
                    hasEmission = true;
                }
            }

            var pixels = new Color32[width * height];
            emission = hasEmission ? new byte[width * height] : null;
            Color32 rim = palette.rimTint;
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                int index = y * width + x, own = material[index];
                var definition = definitions[own];
                // Patches: noise in two-texel blocks with a little jitter, so their edges are ragged but chunky.
                var patch = definition.patchTiles && definition.patchAmount > 0 &&
                    Noise(x >> 1, y >> 1, definition.patchSize * TileSize / 2, seed + own * 101) + (Hash(x >> 1, y >> 1) - 0.5f) * 0.08f
                    > Threshold(definition.patchAmount);
                var art = patch ? definition.patchTiles : definition.tiles;
                var sourcePixels = patch ? patchTiles[own] : tiles[own];
                var weights = patch ? null : definition.tileWeights;
                for (int v = 0; v < definition.variations.Length; v++)
                {
                    var variation = definition.variations[v];
                    var moisture = float.NaN;
                    if (maps.Moisture.Count > 0)
                    {
                        if (palette.macroContrast > 0f)
                        {
                            var mx = Mathf.Clamp((x + 0.5f) / TileSize - 0.5f, 0f, maps.Width - 1f);
                            var my = Mathf.Clamp((y + 0.5f) / TileSize - 0.5f, 0f, maps.Height - 1f);
                            var x0 = Mathf.FloorToInt(mx);
                            var y0 = Mathf.FloorToInt(my);
                            var x1 = Mathf.Min(x0 + 1, maps.Width - 1);
                            var y1 = Mathf.Min(y0 + 1, maps.Height - 1);
                            var tx = mx - x0;
                            var ty = my - y0;
                            var m00 = maps.Moisture[maps.Index(x0, y0)];
                            var m10 = maps.Moisture[maps.Index(x1, y0)];
                            var m01 = maps.Moisture[maps.Index(x0, y1)];
                            var m11 = maps.Moisture[maps.Index(x1, y1)];
                            moisture = Mathf.Lerp(Mathf.Lerp(m00, m10, tx), Mathf.Lerp(m01, m11, tx), ty);
                            moisture += (Noise(x, y, 14f, seed + 1301) - 0.5f) * 0.1f;
                        }
                        else
                        {
                            moisture = maps.Moisture[maps.Index(x / TileSize, y / TileSize)];
                        }
                    }
                    if (!variation.Applies(heights.Heights[index], inlandDistances == null ? float.NaN : inlandDistances[index] / TileSize, moisture))
                        continue;
                    if (variation.coverage < 1)
                    {
                        float sample;
                        if (palette.macroContrast > 0f)
                        {
                            // Smooth pixel-resolution patch edges without chunky 2x2 blocks or harsh speckle bleed.
                            sample = Noise(x, y, variation.patchSize * TileSize, seed + own * 101 + v * 31);
                            sample += (Noise(x, y, 6f, seed + own * 197 + v * 53) - 0.5f) * 0.18f;
                            sample += (Hash(x + own * 13 + v * 29, y + v * 17) - 0.5f) * 0.06f;
                        }
                        else
                        {
                            sample = Noise(x >> 1, y >> 1, variation.patchSize * TileSize / 2, seed + own * 101 + v * 31);
                        }
                        if (sample <= Threshold(variation.coverage)) continue;
                    }
                    if (variation.coverage == 0) continue;
                    art = variation.tiles;
                    sourcePixels = variationTiles[own][v];
                    weights = variation.tileWeights;
                    break;
                }
                var variants = art.width / TileSize;
                var variant = WeightedVariant(x / TileSize, y / TileSize, own, variants, weights);
                var colour = sourcePixels[(y % TileSize) * art.width + variant * TileSize + x % TileSize];
                var emitValue = 0f;
                if (emission != null)
                {
                    var scale = definition.emission > 0f ? definition.emission : (definition.emissionMask ? 1f : 0f);
                    if (scale > 0f)
                    {
                        if (emissionMasks[own] != null && art == definition.tiles)
                            emitValue = emissionMasks[own][(y % TileSize) * definition.emissionMask.width + variant * TileSize + x % TileSize].r / 255f * scale;
                        else
                            emitValue = definition.emission;
                    }
                }
                if ((Lower(x + 1, y) || Lower(x - 1, y) || Lower(x, y + 1) || Lower(x, y - 1)) && SameNeighbors(x, y) >= 2)
                    colour = new Color32((byte)(colour.r * rim.r / 255), (byte)(colour.g * rim.g / 255), (byte)(colour.b * rim.b / 255), 255);
                if (roadMarks != null && roadMarks.Across[index] <= 1) colour = WearRoad(colour, roadMarks, index, x, y);
                if (roadMarks != null && roadMarks.Patch[index] != RoadMarks.NoPatch)
                {
                    // Bare patches show the road's surface outright; trodden patches are the ground, flattened: lighter,
                    // drier and with a hint of the surface. Each patch has its own shade.
                    var trodden = roadMarks.Patch[index];
                    var troddenArt = definitions[trodden].tiles;
                    var surface = tiles[trodden][(y % TileSize) * troddenArt.width
                        + WeightedVariant(x / TileSize, y / TileSize, trodden, troddenArt.width / TileSize,
                            definitions[trodden].tileWeights) * TileSize + x % TileSize];
                    colour = roadMarks.Bare[index] ? surface : Flatten(colour, surface);
                    colour = Scale(colour, roadMarks.Shade[index]);
                    if (emission != null && roadMarks.Bare[index]) emitValue = definitions[trodden].emission;
                }
                if (roadMarks != null && roadMarks.Damp[index] > 0)
                {
                    // Damp ground: darker and a little greener.
                    var dampened = new Color32((byte)(colour.r * 0.68f), (byte)(colour.g * 0.8f), (byte)(colour.b * 0.74f), colour.a);
                    colour = Color32.Lerp(colour, dampened, roadMarks.Damp[index] / 0.38f);
                }
                if (palette.macroContrast > 0f)
                {
                    var macro = 0.65f * Noise(x, y, 10 * TileSize, seed + 701) + 0.35f * Noise(x, y, 4 * TileSize, seed + 919);
                    var delta = (macro - 0.5f) * 2f * palette.macroContrast;
                    var warm = 1f + delta;
                    var cool = 1f + delta * 0.7f;
                    colour = new Color32(
                        (byte)Mathf.Clamp(Mathf.RoundToInt(colour.r * warm), 0, 255),
                        (byte)Mathf.Clamp(Mathf.RoundToInt(colour.g * warm), 0, 255),
                        (byte)Mathf.Clamp(Mathf.RoundToInt(colour.b * cool), 0, 255),
                        colour.a);
                }
                if (palette.cliffGrounding > 0f)
                {
                    var ownHeight = heights.Heights[index];
                    if (ownHeight >= Scenery.SeaLevel)
                    {
                        var nearest = 99;
                        for (var d = 1; d <= 5; d++)
                        {
                            if ((y + d < height && heights.Heights[(y + d) * width + x] > ownHeight + 0.15f)
                                || (d <= 3 && x - d >= 0 && heights.Heights[y * width + (x - d)] > ownHeight + 0.15f)
                                || (d <= 3 && x + d < width && heights.Heights[y * width + (x + d)] > ownHeight + 0.15f)
                                || (d <= 2 && y - d >= 0 && heights.Heights[(y - d) * width + x] > ownHeight + 0.15f))
                            {
                                nearest = d;
                                break;
                            }
                        }
                        if (nearest <= 5)
                        {
                            var k = (1f - (nearest - 1f) / 5f) * palette.cliffGrounding;
                            var ao = 1f - 0.28f * k * k;
                            if (nearest <= 4 && Hash(x + 17, y + 31) > 0.74f) ao *= 0.84f;
                            colour = new Color32(
                                (byte)Mathf.Clamp(Mathf.RoundToInt(colour.r * ao), 0, 255),
                                (byte)Mathf.Clamp(Mathf.RoundToInt(colour.g * ao), 0, 255),
                                (byte)Mathf.Clamp(Mathf.RoundToInt(colour.b * ao), 0, 255),
                                colour.a);
                        }
                    }
                }
                pixels[index] = colour;
                if (emission != null) emission[index] = (byte)Mathf.RoundToInt(Mathf.Clamp01(emitValue) * 255f);

                bool Lower(int nx, int ny) =>
                    priority[material[Mathf.Clamp(ny, 0, height - 1) * width + Mathf.Clamp(nx, 0, width - 1)]] < priority[own];
                int SameNeighbors(int px, int py)
                {
                    var count = 0;
                    if (material[py * width + Mathf.Clamp(px + 1, 0, width - 1)] == own) count++;
                    if (material[py * width + Mathf.Clamp(px - 1, 0, width - 1)] == own) count++;
                    if (material[Mathf.Clamp(py + 1, 0, height - 1) * width + px] == own) count++;
                    if (material[Mathf.Clamp(py - 1, 0, height - 1) * width + px] == own) count++;
                    return count;
                }
            }

            var random = new System.Random(seed);
            foreach (var definition in definitions)
                for (var i = 0; i < definition.scatter.Length; i++)
                {
                    var detail = definition.scatter[i];
                    if (detail.beachOnly && inlandDistances == null) continue;
                    var salt = seed + (int)definition.material * 211 + i * 31;
                    Scatter(definition.material, detail, material, pixels, width, height,
                        detail.beachOnly ? new System.Random(salt) : random, salt, heights, inlandDistances,
                        palette.cliffGrounding, roadMarks);
                }

            // Island land uses the opaque ground texture's alpha for exposed grass. Use the painted material
            // after roads and pond beds so the moving tufts stay off those surfaces.
            if (inlandDistances != null)
                for (var i = 0; i < pixels.Length; i++)
                {
                    var grass = material[i] == (byte)GroundMaterial.Grass && heights.Heights[i] >= Scenery.SeaLevel
                        && (roadMarks == null || roadMarks.Patch[i] == RoadMarks.NoPatch);
                    var exposure = grass ? 1 - Mathf.InverseLerp(2 * TileSize, 6 * TileSize, inlandDistances[i]) : 0;
                    pixels[i].a = (byte)Mathf.RoundToInt(exposure * 255);
                }
            return pixels;
        }

        /// <summary>The variant of a material's tiles a world tile takes, picked by hash.</summary>
        public static int Variant(int tileX, int tileY, int material, int variants) =>
            (int)(Hash(tileX * 7 + material, tileY * 7 + material) * variants) % variants;

        private static int WeightedVariant(int tileX, int tileY, int material, int variants, int[] weights)
        {
            if (weights == null || weights.Length == 0) return Variant(tileX, tileY, material, variants);
            var total = 0;
            foreach (var weight in weights) total += weight;
            var roll = Variant(tileX, tileY, material, total);
            var variant = 0;
            while (roll >= weights[variant])
            {
                roll -= weights[variant];
                variant++;
            }
            return variant;
        }

        /// <summary>
        /// The material at a texel. Each material's weight is smoothed between the centres of the four cells around the
        /// texel. The heaviest material shows, or the next heaviest where its share of the two beats the texel's noise, so
        /// a cell blending a quarter of a material shows it on about a quarter of its texels, and a border between two
        /// whole cells mixes them over about two texels either side. The noise is uniform: mostly two-texel bumps, the rest
        /// single texels. Ground keeps to its level: a cell whose tile lies at another level than the texel is drawn at
        /// counts as the nearest cell of the tile whose ground shows there (<see cref="SourceTile"/>).
        /// </summary>
        /// <param name="weights">Scratch space, one weight per material.</param>
        private static GroundMaterial MaterialAt(GroundMaterialMap materials, WorldMaps maps, TerrainHeightField heights, int x, int y,
            float[] weights, bool organicEdge = false, int seed = 0)
        {
            var level = DrawnLevel(maps, heights, x, y);
            // Along cliff lines a level may lie where no tile has it, so the cells are asked themselves.
            var own = heights.FollowsCliffLines ? CellOfLevel(materials, heights, x, y, level) : default(Vector2Int?);
            var source = own == null ? SourceTile(maps, x, y, level) : default;
            const int cells = GroundMaterialMap.CellsPerTile;
            float u = (x + 0.5f) / TexelsPerCell - 0.5f, v = (y + 0.5f) / TexelsPerCell - 0.5f;
            if (organicEdge && maps.SlopeAt(x / TileSize, y / TileSize) == TileSlope.Flat)
            {
                u += (Noise(x, y, 14f, seed + 1511) - 0.5f) * 1.7f;
                v += (Noise(x, y, 14f, seed + 1723) - 0.5f) * 1.7f;
            }
            int x0 = Mathf.FloorToInt(u), y0 = Mathf.FloorToInt(v);
            float fx = u - x0, fy = v - y0;
            Array.Clear(weights, 0, weights.Length);
            for (var corner = 0; corner < 4; corner++)
            {
                int cx = Mathf.Clamp(x0 + corner % 2, 0, materials.Width - 1), cy = Mathf.Clamp(y0 + corner / 2, 0, materials.Height - 1);
                if (own is { } cell)
                {
                    if (heights.CellLevel(cx, cy) != level) (cx, cy) = (cell.x, cell.y);
                }
                else if (maps.LevelAt(cx / cells, cy / cells) != level)
                {
                    cx = Mathf.Clamp(cx, source.x * cells, source.x * cells + cells - 1);
                    cy = Mathf.Clamp(cy, source.y * cells, source.y * cells + cells - 1);
                }
                var share = (corner % 2 == 1 ? fx : 1 - fx) * (corner / 2 == 1 ? fy : 1 - fy);
                var index = cy * materials.Width + cx;
                var blend = materials.BlendWeights[index] / 255f;
                weights[(int)materials.Cells[index]] += share * (1 - blend);
                weights[(int)materials.Blends[index]] += share * blend;
            }

            int heaviest = 0, next = -1;
            for (var i = 1; i < weights.Length; i++)
                if (weights[i] > weights[heaviest]) heaviest = i;
            for (var i = 0; i < weights.Length; i++)
                if (i != heaviest && weights[i] > 0 && (next < 0 || weights[i] > weights[next])) next = i;
            if (next < 0) return (GroundMaterial)heaviest;
            var noise = Hash(x + 7919, y + 7919) < 0.35f ? Hash(x + 3571, y - 3571) : Hash(x >> 1, y >> 1);
            return (GroundMaterial)(weights[next] / (weights[heaviest] + weights[next]) > noise ? next : heaviest);
        }

        /// <summary>Where each texel lies on the road painted over it, for its wear (<see cref="WearRoad"/>).</summary>
        private sealed class RoadMarks
        {
            /// <summary>Distance from the road's middle as a share of its half width: 0 in the middle, 1 at the edge; above 1 off roads.</summary>
            public readonly float[] Across;
            /// <summary>Texels along the road from its start.</summary>
            public readonly float[] Along;
            /// <summary>Texels inward from the road's edge.</summary>
            public readonly float[] FromEdge;
            /// <summary>Whether the road is wide enough, a tile and a half, to show a worn middle and ruts.</summary>
            public readonly bool[] Wide;
            /// <summary>The material of a patchy trail's patch over the texel; <see cref="NoPatch"/> elsewhere.</summary>
            public readonly byte[] Patch;
            public const byte NoPatch = byte.MaxValue;
            /// <summary>Whether the patch is worn through to bare ground, rather than trodden grass.</summary>
            public readonly bool[] Bare;
            /// <summary>Each patch's own shade, so the patches read as a patchwork.</summary>
            public readonly float[] Shade;
            /// <summary>How damp the ground is beside a pond, darkening it, from 0.</summary>
            public readonly float[] Damp;

            public RoadMarks(int count)
            {
                Across = new float[count];
                Along = new float[count];
                FromEdge = new float[count];
                Wide = new bool[count];
                Patch = new byte[count];
                Array.Fill(Patch, NoPatch);
                Bare = new bool[count];
                Shade = new float[count];
                Damp = new float[count];
                Array.Fill(Across, float.MaxValue);
            }
        }

        /// <summary>How much a road's width swells and narrows along it, as a share of its half width.</summary>
        private const float RoadWidthVariation = 0.12f;
        /// <summary>Texels along a road between its width's turns.</summary>
        private const float RoadWidthSpacing = 40;
        /// <summary>Texels along a road per possible grass tuft on each edge, and how far a tuft reaches in.</summary>
        private const int TuftSpacing = 3;
        private const float TuftReach = 1.5f;
        /// <summary>Texels either side of a road's edge over which it blends into the ground.</summary>
        private const float EdgeBlend = 1.25f;
        /// <summary>Texels over which a road fades into the ground where it meets a gap.</summary>
        private const float FadeLength = 1.5f * TileSize;
        /// <summary>Texels between the middles of a patchy trail's patches.</summary>
        private const int PatchSpacing = 5;
        /// <summary>Chance that a patch in a patchy trail's middle is trodden; it falls off towards the edges.</summary>
        private const float PatchChance = 0.9f;
        /// <summary>Patches nearer the middle than this share of the half width may be worn through to bare ground.</summary>
        private const float BareReach = 0.6f;
        /// <summary>Chance that a patch near the middle is worn through to bare ground.</summary>
        private const float BareChance = 0.75f;
        /// <summary>How much a patch's shade varies either way.</summary>
        private const float PatchShade = 0.05f;
        /// <summary>Share of edge stretches with a grass tuft.</summary>
        private const float TuftChance = 0.3f;

        /// <summary>
        /// Paints a road's material on the texels within its edge that lie at the level of the nearest point on its curve,
        /// so a road never spills over a cliff. The edge is smooth: half the road's width, swelling and narrowing a little
        /// along it, with grass tufts reaching over it here and there. Where the road meets a gap it fades into the ground:
        /// over its last stretch it narrows and thins into scattered texels. Each painted texel remembers where it lies on
        /// the road, for its wear.
        /// </summary>
        private static void PaintRoad(GroundRoad road, byte[] material, RoadMarks marks, WorldMaps maps, TerrainHeightField heights)
        {
            int width = heights.Width, height = heights.Height;
            var half = road.Width * TileSize / 2;
            var reach = half * (1 + RoadWidthVariation) + EdgeBlend + PatchSpacing + 1;
            var total = 0f;
            for (var i = 1; i < road.Points.Length; i++) total += Vector2.Distance(road.Points[i - 1], road.Points[i]) * TileSize;
            var start = 0f;
            for (var i = 1; i < road.Points.Length; i++)
            {
                Vector2 a = road.Points[i - 1] * TileSize, b = road.Points[i] * TileSize;
                int x0 = Mathf.Max(0, Mathf.FloorToInt(Mathf.Min(a.x, b.x) - reach));
                int x1 = Mathf.Min(width - 1, Mathf.CeilToInt(Mathf.Max(a.x, b.x) + reach));
                int y0 = Mathf.Max(0, Mathf.FloorToInt(Mathf.Min(a.y, b.y) - reach));
                int y1 = Mathf.Min(height - 1, Mathf.CeilToInt(Mathf.Max(a.y, b.y) + reach));
                var segment = b - a;
                var length = segment.magnitude;
                var lengthSquared = Mathf.Max(segment.sqrMagnitude, 1e-6f);
                for (var y = y0; y <= y1; y++)
                for (var x = x0; x <= x1; x++)
                {
                    var centre = new Vector2(x + 0.5f, y + 0.5f);
                    var t = Mathf.Clamp01(Vector2.Dot(centre - a, segment) / lengthSquared);
                    var nearest = a + segment * t;
                    var along = start + t * length;
                    var distance = Vector2.Distance(centre, nearest);
                    var side = segment.x * (centre.y - a.y) - segment.y * (centre.x - a.x) >= 0 ? 1 : 2;
                    var edge = half * (1 + RoadWidthVariation * (Smooth(along / RoadWidthSpacing, 17) * 2 - 1));
                    if (Hash(Mathf.FloorToInt(along / TuftSpacing), side * 7919) < TuftChance) edge -= TuftReach;
                    // The edge blends into the ground: across a band either side of it, each texel takes the road the
                    // more often the further in it lies, by per-texel noise with a little two-texel grain.
                    if (road.Patchy)
                    {
                        PaintPatch(x, y, a, segment, lengthSquared, edge, road, marks, maps, heights);
                        continue;
                    }
                    var blend = (Hash(x, y) * 0.6f + Hash(x >> 1, y >> 1) * 0.4f) * 2 - 1;
                    // How far the road has faded towards a gap, from 1 in full to 0 at the gap.
                    var fade = Mathf.Min(road.FadesIn ? along / FadeLength : 1, road.FadesOut ? (total - along) / FadeLength : 1);
                    fade = Mathf.SmoothStep(0, 1, Mathf.Clamp01(fade));
                    if (distance > edge * (0.4f + 0.6f * fade) + EdgeBlend * blend) continue;
                    if (Hash(x + 3571, y + 7907) > fade + 0.1f) continue;
                    int nx = Mathf.Clamp((int)nearest.x, 0, width - 1), ny = Mathf.Clamp((int)nearest.y, 0, height - 1);
                    if (DrawnLevel(maps, heights, x, y) != DrawnLevel(maps, heights, nx, ny)) continue;
                    var index = y * width + x;
                    var across = distance / half;
                    // Where roads or a road's segments overlap, the texel belongs to the one whose middle is nearest.
                    if (across >= marks.Across[index]) continue;
                    material[index] = (byte)road.Material;
                    marks.Across[index] = across;
                    marks.Along[index] = along;
                    marks.FromEdge[index] = edge - distance;
                    marks.Wide[index] = road.Width >= 1.5f;
                }
                start += length;
            }
        }

        /// <summary>Texels of wet mud along a pond's waterline, at its narrowest and as much again where it widens.</summary>
        private const float WaterlineWidth = 1.5f;
        private const float WaterlineSwell = 2f;
        /// <summary>Texels of damp grass beyond the mud, at its narrowest and as much again where it widens.</summary>
        private const float DampWidth = 5f;
        private const float DampSwell = 4f;
        /// <summary>Texels along the shore between the bank's turns in width.</summary>
        private const float BankWidthSpacing = 20;

        /// <summary>
        /// A pond's bank, in bands that follow the shoreline: a thin ring of wet, dark mud at the waterline, then damp,
        /// darker grass fading into the ground in two steps. Both bands swell and narrow smoothly along the shore, and the
        /// step between them is grainy, so the bank reads as worn ground rather than a drawn ring. The ground keeps its
        /// material and detail; the bands only darken it.
        /// </summary>
        private static void PaintBanks(byte[] water, RoadMarks marks, int width, int height)
        {
            // Each texel's distance to the nearest water, by two chamfer passes.
            var distance = new float[water.Length];
            for (var i = 0; i < water.Length; i++) distance[i] = water[i] != 0 ? 0 : float.MaxValue;
            void Relax(int x, int y, int dx, int dy, float cost)
            {
                int nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
                var index = y * width + x;
                distance[index] = Mathf.Min(distance[index], distance[ny * width + nx] + cost);
            }
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                Relax(x, y, -1, 0, 1); Relax(x, y, 0, -1, 1); Relax(x, y, -1, -1, 1.4f); Relax(x, y, 1, -1, 1.4f);
            }
            for (var y = height - 1; y >= 0; y--)
            for (var x = width - 1; x >= 0; x--)
            {
                Relax(x, y, 1, 0, 1); Relax(x, y, 0, 1, 1); Relax(x, y, 1, 1, 1.4f); Relax(x, y, -1, 1, 1.4f);
            }

            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                var index = y * width + x;
                var d = distance[index];
                if (d == 0 || d > WaterlineWidth + WaterlineSwell + DampWidth + DampSwell + 1) continue;
                // Smooth noise over the ground sets how wide the bands are here, so they swell and narrow along the shore.
                var mud = WaterlineWidth + WaterlineSwell * Noise(x, y, BankWidthSpacing, 4021);
                var damp = mud + DampWidth + DampSwell * Noise(x, y, BankWidthSpacing * 1.5f, 977);
                var grain = (Hash(x >> 1, y >> 1) - 0.5f) * 1.5f;
                if (d <= mud + grain * 0.5f)
                {
                    marks.Patch[index] = (byte)GroundMaterial.Mud;
                    marks.Bare[index] = true;
                    marks.Shade[index] = 0.82f;
                }
                else if (d <= damp + grain)
                    marks.Damp[index] = d - mud < (damp - mud) * 0.45f + grain ? 0.38f : 0.2f;
            }
        }

        /// <summary>
        /// A texel of a patchy trail: the trail is broken into Voronoi cells about <see cref="PatchSpacing"/> texels across,
        /// each trodden or not as a whole, more likely the nearer its middle lies to the trail's. Near the middle a trodden
        /// cell may be worn through to bare ground; elsewhere it is trodden grass. Either way the texel keeps its ground
        /// material, so the ground keeps its edges and detail, and each cell gets its own shade.
        /// </summary>
        private static void PaintPatch(int x, int y, Vector2 a, Vector2 segment, float lengthSquared, float edge,
            GroundRoad road, RoadMarks marks, WorldMaps maps, TerrainHeightField heights)
        {
            // The nearest cell middle, jittered on a grid.
            int gx = x / PatchSpacing, gy = y / PatchSpacing;
            var middle = Vector2.zero;
            var nearestCell = Vector2Int.zero;
            var best = float.MaxValue;
            for (var dy = -1; dy <= 1; dy++)
            for (var dx = -1; dx <= 1; dx++)
            {
                int cx = gx + dx, cy = gy + dy;
                var point = new Vector2((cx + Hash(cx, cy * 31 + 7)) * PatchSpacing, (cy + Hash(cx * 17 + 3, cy)) * PatchSpacing);
                var distance = (point - new Vector2(x + 0.5f, y + 0.5f)).sqrMagnitude;
                if (distance >= best) continue;
                best = distance;
                middle = point;
                nearestCell = new Vector2Int(cx, cy);
            }

            var onCurve = a + segment * Mathf.Clamp01(Vector2.Dot(middle - a, segment) / lengthSquared);
            var fromMiddle = Vector2.Distance(middle, onCurve) / edge;
            if (fromMiddle > 1 || Hash(nearestCell.x + 9173, nearestCell.y + 4241) > PatchChance * (1 - fromMiddle * fromMiddle)) return;
            int width = heights.Width;
            int nx = Mathf.Clamp((int)onCurve.x, 0, width - 1), ny = Mathf.Clamp((int)onCurve.y, 0, heights.Height - 1);
            if (DrawnLevel(maps, heights, x, y) != DrawnLevel(maps, heights, nx, ny)) return;
            var index = y * width + x;
            marks.Patch[index] = (byte)road.Material;
            marks.Bare[index] = fromMiddle < BareReach && Hash(nearestCell.x + 613, nearestCell.y + 2297) < BareChance;
            marks.Shade[index] = 1 + (Hash(nearestCell.x + 71, nearestCell.y + 997) * 2 - 1) * PatchShade;
        }

        /// <summary>
        /// A road texel's wear, kept faint so the surface stays calm: a slightly darker rim along its edge and, on roads a
        /// tile and a half wide or more, a lighter worn middle and two ruts that break off here and there.
        /// </summary>
        private static Color32 WearRoad(Color32 colour, RoadMarks marks, int index, int x, int y)
        {
            float across = marks.Across[index], along = marks.Along[index];
            if (marks.FromEdge[index] < 1) return Scale(colour, 0.9f);
            if (!marks.Wide[index]) return colour;
            if (across > 0.48f && across < 0.64f && Smooth(along / 12, 31) > 0.35f) return Scale(colour, 0.93f);
            if (across < 0.3f && Hash(x, y) < 0.75f) return Scale(colour, 1.05f);
            return colour;

        }

        /// <summary>
        /// Ground flattened by feet: a little lighter towards a neutral earth tone, not yellow, so grass does not turn
        /// olive, and a third of the way to the surface beneath.
        /// </summary>
        private static Color32 Flatten(Color32 ground, Color32 surface)
        {
            var lighter = Color32.Lerp(ground, new Color32(176, 164, 140, 255), 0.15f);
            return Color32.Lerp(lighter, surface, 0.35f);
        }

        private static Color32 Scale(Color32 c, float f) => new((byte)Mathf.Min(255, c.r * f), (byte)Mathf.Min(255, c.g * f),
            (byte)Mathf.Min(255, c.b * f), c.a);

        /// <summary>Smooth value noise in [0, 1] along one axis.</summary>
        private static float Smooth(float t, int salt)
        {
            var i = Mathf.FloorToInt(t);
            var f = t - i;
            return Mathf.Lerp(Hash(i, salt), Hash(i + 1, salt), f * f * (3 - 2 * f));
        }

        /// <summary>
        /// The level a texel is drawn at: its height on flat ground. Ramps, and the seabed's shelf, keep their tile's level.
        /// </summary>
        private static int DrawnLevel(WorldMaps maps, TerrainHeightField heights, int x, int y)
        {
            int tileX = x / TileSize, tileY = y / TileSize;
            var height = heights.Heights[y * heights.Width + x];
            return maps.SlopeAt(tileX, tileY) != TileSlope.Flat || height != Mathf.Floor(height)
                ? maps.LevelAt(tileX, tileY)
                : (int)height;
        }

        /// <summary>
        /// The tile whose ground shows at a texel: its own where it is drawn at its tile's level; elsewhere, where a
        /// smoothed outline moves a plateau's edge off the tile border, the nearest of the eight tiles around at the drawn
        /// level. A texel drawn between levels (a top blended from taller tiles) takes the nearest of the lowest taller ones.
        /// </summary>
        private static Vector2Int SourceTile(WorldMaps maps, int x, int y, int level)
        {
            int tileX = x / TileSize, tileY = y / TileSize;
            if (maps.LevelAt(tileX, tileY) == level) return new Vector2Int(tileX, tileY);
            float centreX = x + 0.5f, centreY = y + 0.5f;
            var best = new Vector2Int(-1, -1);
            int bestLevel = int.MaxValue;
            var bestDistance = float.MaxValue;
            for (var dy = -1; dy <= 1; dy++)
            for (var dx = -1; dx <= 1; dx++)
            {
                int nx = tileX + dx, ny = tileY + dy;
                if (nx < 0 || ny < 0 || nx >= maps.Width || ny >= maps.Height) continue;
                var neighbourLevel = maps.LevelAt(nx, ny);
                if (neighbourLevel < level) continue;
                var gapX = Mathf.Max(Mathf.Max(nx * TileSize - centreX, centreX - (nx + 1) * TileSize), 0);
                var gapY = Mathf.Max(Mathf.Max(ny * TileSize - centreY, centreY - (ny + 1) * TileSize), 0);
                var distance = gapX * gapX + gapY * gapY;
                if (neighbourLevel < bestLevel || neighbourLevel == bestLevel && distance < bestDistance)
                {
                    best = new Vector2Int(nx, ny);
                    bestLevel = neighbourLevel;
                    bestDistance = distance;
                }
            }

            if (best.x < 0)
                throw new InvalidOperationException($"Texel {x},{y} is drawn at level {level}, but no tile around it reaches that level.");
            return best;
        }

        /// <summary>The cell at a texel drawn at the level, or the nearest one beside it of that level.</summary>
        private static Vector2Int CellOfLevel(GroundMaterialMap materials, TerrainHeightField heights, int x, int y, int level)
        {
            int cx = x / TexelsPerCell, cy = y / TexelsPerCell;
            var best = new Vector2Int(cx, cy);
            if (heights.CellLevel(cx, cy) == level) return best;
            var away = float.MaxValue;
            for (var ny = Mathf.Max(cy - 2, 0); ny <= Mathf.Min(cy + 2, materials.Height - 1); ny++)
            for (var nx = Mathf.Max(cx - 2, 0); nx <= Mathf.Min(cx + 2, materials.Width - 1); nx++)
            {
                var distance = new Vector2((nx + 0.5f) * TexelsPerCell - x - 0.5f, (ny + 0.5f) * TexelsPerCell - y - 0.5f)
                    .sqrMagnitude;
                if (distance >= away || heights.CellLevel(nx, ny) != level) continue;
                away = distance;
                best = new Vector2Int(nx, ny);
            }

            return best;
        }

        /// <summary>
        /// Stamps detail over a material: about <see cref="TerrainScatter.perTile"/> tries per tile at random texels, each
        /// kept only where the material covers the whole stamp and <see cref="TerrainScatter.edgeClearance"/> around it.
        /// A stamp stands on the texel by its bottom middle.
        /// </summary>
        private static void Scatter(GroundMaterial material, TerrainScatter scatter, byte[] materials, Color32[] pixels,
            int width, int height, System.Random random, int salt, TerrainHeightField heights, float[] inlandDistances,
            float cliffGrounding = 0f, RoadMarks roadMarks = null)
        {
            var stamps = scatter.stamps.GetPixels32();
            var size = scatter.stamps.height;
            var count = scatter.stamps.width / size;
            var rarity = scatter.rarity;
            int totalWeight = 0;
            if (rarity != null)
                foreach (var entry in rarity) totalWeight += entry.weight;
            var tries = Mathf.RoundToInt(scatter.perTile * width * height / (TileSize * TileSize));
            bool Higher(int nx, int ny, float ownH) =>
                nx >= 0 && nx < width && ny >= 0 && ny < height && heights.Heights[ny * width + nx] > ownH + 0.15f;
            for (var t = 0; t < tries; t++)
            {
                int x = random.Next(width), y = random.Next(height);
                var roll = random.Next(totalWeight > 0 ? totalWeight : count);
                if (scatter.beachOnly)
                {
                    int center = Mathf.Min(y + size / 2, height - 1) * width + x;
                    float level = heights.Heights[center];
                    if (inlandDistances[center] > 2 * TileSize || level > 1 || level < Scenery.SeaLevel - 0.5f) continue;
                }
                if (scatter.clumpSize > 0)
                {
                    var clumpCut = scatter.clumpAmount;
                    if (!scatter.beachOnly && cliffGrounding > 0f)
                    {
                        int cx = Mathf.Clamp(x, 0, width - 1), cy = Mathf.Clamp(y + size / 2, 0, height - 1);
                        int ownAt = cy * width + cx;
                        float ownH = heights.Heights[ownAt];
                        var nearEdge = roadMarks != null && roadMarks.Damp[ownAt] > 0;
                        if (!nearEdge && ownH >= Scenery.SeaLevel)
                        {
                            for (var step = 4; step <= 16 && !nearEdge; step += 4)
                            {
                                var back = Math.Min(step, 8);
                                if (Higher(cx, cy + step, ownH) || Higher(cx + step, cy, ownH)
                                    || Higher(cx - step, cy, ownH) || Higher(cx, cy - back, ownH))
                                    nearEdge = true;
                            }
                        }
                        clumpCut = nearEdge ? Mathf.Max(0.05f, clumpCut - 0.25f) : Mathf.Min(0.95f, clumpCut + 0.14f);
                    }
                    if (Noise(x, y, scatter.clumpSize * TileSize, salt) <= Threshold(clumpCut)) continue;
                }
                int left = x - size / 2, clearance = scatter.edgeClearance;
                if (!Covered(left - clearance, y - clearance, left + size + clearance, y + size + clearance)) continue;
                int stamp = roll;
                if (totalWeight > 0)
                {
                    stamp = 0;
                    while (roll >= rarity[stamp].weight)
                    {
                        roll -= rarity[stamp].weight;
                        stamp++;
                    }
                }
                for (var sy = 0; sy < size; sy++)
                for (var sx = 0; sx < size; sx++)
                {
                    var colour = stamps[sy * scatter.stamps.width + stamp * size + sx];
                    if (colour.a < 128) continue;
                    pixels[(y + sy) * width + left + sx] = colour;
                }
            }

            bool Covered(int x0, int y0, int x1, int y1)
            {
                if (x0 < 0 || y0 < 0 || x1 > width || y1 > height) return false;
                for (var y = y0; y < y1; y++)
                for (var x = x0; x < x1; x++)
                    if (materials[y * width + x] != (byte)material) return false;
                return true;
            }
        }

        /// <summary>
        /// Smooth noise in [0, 1] with features about <paramref name="size"/> texels across: value noise on a lattice that
        /// far apart, with half as much again at half the size, so shapes are irregular.
        /// </summary>
        private static float Noise(int x, int y, float size, int salt)
        {
            return (Octave(size) * 2 + Octave(size / 2)) / 3;

            float Octave(float spacing)
            {
                float u = x / spacing, v = y / spacing;
                int x0 = Mathf.FloorToInt(u), y0 = Mathf.FloorToInt(v);
                float fx = Smooth(u - x0), fy = Smooth(v - y0);
                var s = salt * 7919 + (int)spacing;
                return Mathf.Lerp(Mathf.Lerp(Hash(x0 + s, y0), Hash(x0 + 1 + s, y0), fx),
                    Mathf.Lerp(Hash(x0 + s, y0 + 1), Hash(x0 + 1 + s, y0 + 1), fx), fy);
            }

            static float Smooth(float t) => t * t * (3 - 2 * t);
        }

        /// <summary>The noise's value at every tenth of its range, measured: it gathers around a half.</summary>
        private static readonly float[] NoiseDeciles = { 0, 0.29f, 0.356f, 0.409f, 0.456f, 0.501f, 0.546f, 0.593f, 0.645f, 0.712f, 1 };

        /// <summary>The noise value above which about <paramref name="amount"/> of the ground lies.</summary>
        private static float Threshold(float amount)
        {
            var position = Mathf.Clamp01(1 - amount) * 10;
            var below = Mathf.Min(Mathf.FloorToInt(position), 9);
            return Mathf.Lerp(NoiseDeciles[below], NoiseDeciles[below + 1], position - below);
        }

        /// <summary>The ground shaders' hash (World.hlsl PixelHash): [0, 1] from a texel.</summary>
        private static float Hash(int x, int y)
        {
            unchecked
            {
                var h = (uint)x * 73856093u ^ (uint)y * 19349663u;
                h ^= h >> 13;
                h *= 0x5bd1e995u;
                h ^= h >> 15;
                return (h & 0xffff) / 65535f;
            }
        }
    }
}
