using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Paints a world's flat ground once, when it loads, into a texture with one texel per world texel (16 per tile) that
    /// the land and the cliff lips show (<see cref="GroundCanvas"/>). Each texel takes:
    /// - its material: the material map's cell, overlapped by any neighbouring cell stacked higher (later in
    ///   <see cref="GroundMaterial"/>) up to about <see cref="Reach"/> texels away, in two-texel bumps, so borders are ragged
    ///   but chunky. Ground keeps to its level: where the smoothed outline of a plateau (<see cref="TerrainHeightField"/>)
    ///   draws a texel at another level than its tile's, the texel takes the ground of the nearest neighbouring tile at
    ///   that level, and borders are ragged only between cells at the texel's level, so a cliff is always a clean edge;
    /// - the texel of that material's tile, a variant picked per tile, or of its patch tile where the material's patch
    ///   noise is high: patches have ragged two-texel edges like material borders;
    /// - the palette's rim tint where it borders a material stacked lower.
    /// Then each definition's detail is stamped over its material, keeping clear of other materials, evenly or only where
    /// its clump noise is high.
    /// </summary>
    public static class GroundPainter
    {
        public const int TileSize = LowResCamera.PixelsPerUnit;

        /// <summary>Texels a material reaches into a neighbouring cell stacked lower, at most.</summary>
        public const float Reach = 2.5f;

        private const int TexelsPerCell = TileSize / GroundMaterialMap.CellsPerTile;

        /// <summary>The painted ground's texels, row-major from the south-west corner.</summary>
        /// <param name="maps">The world's tile levels and slopes, which the height field was built from.</param>
        /// <param name="heights">The drawn height of every texel.</param>
        public static Color32[] PaintPixels(GroundMaterialMap materials, WorldMaps maps, TerrainHeightField heights,
            TerrainPalette palette, int seed)
        {
            if (maps.Width * GroundMaterialMap.CellsPerTile != materials.Width || maps.Height * GroundMaterialMap.CellsPerTile != materials.Height
                || heights.Width != maps.Width * TileSize || heights.Height != maps.Height * TileSize)
                throw new ArgumentException("The ground's materials, maps and heights must cover the same world.");
            var definitions = palette.ByMaterial();
            int width = materials.Width * TexelsPerCell, height = materials.Height * TexelsPerCell;

            var material = new byte[width * height];
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                material[y * width + x] = (byte)MaterialAt(materials, maps, heights, x, y);

            var tiles = new Color32[definitions.Length][];
            var patchTiles = new Color32[definitions.Length][];
            for (var i = 0; i < definitions.Length; i++)
            {
                tiles[i] = definitions[i].tiles.GetPixels32();
                if (definitions[i].patchTiles) patchTiles[i] = definitions[i].patchTiles.GetPixels32();
            }

            var pixels = new Color32[width * height];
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
                var variants = art.width / TileSize;
                var variant = Variant(x / TileSize, y / TileSize, own, variants);
                var colour = (patch ? patchTiles : tiles)[own][(y % TileSize) * art.width + variant * TileSize + x % TileSize];
                if (Lower(x + 1, y) || Lower(x - 1, y) || Lower(x, y + 1) || Lower(x, y - 1))
                    colour = new Color32((byte)(colour.r * rim.r / 255), (byte)(colour.g * rim.g / 255), (byte)(colour.b * rim.b / 255), 255);
                pixels[index] = colour;

                bool Lower(int nx, int ny) =>
                    material[Mathf.Clamp(ny, 0, height - 1) * width + Mathf.Clamp(nx, 0, width - 1)] < own;
            }

            var random = new System.Random(seed);
            foreach (var definition in definitions)
                for (var i = 0; i < definition.scatter.Length; i++)
                    Scatter(definition.material, definition.scatter[i], material, pixels, width, height, random,
                        seed + (int)definition.material * 211 + i * 31);
            return pixels;
        }

        /// <summary>The variant of a material's tiles a world tile takes, picked by hash.</summary>
        public static int Variant(int tileX, int tileY, int material, int variants) =>
            (int)(Hash(tileX * 7 + material, tileY * 7 + material) * variants) % variants;

        /// <summary>
        /// The material at a texel: the cell of the tile whose ground shows there (<see cref="SourceTile"/>), or a
        /// higher-stacked neighbouring cell at the texel's level within its ragged reach.
        /// </summary>
        private static GroundMaterial MaterialAt(GroundMaterialMap materials, WorldMaps maps, TerrainHeightField heights, int x, int y)
        {
            var level = DrawnLevel(maps, heights, x, y);
            var source = SourceTile(maps, x, y, level);
            const int cells = GroundMaterialMap.CellsPerTile;
            var material = materials.At(
                Mathf.Clamp(x / TexelsPerCell, source.x * cells, source.x * cells + cells - 1),
                Mathf.Clamp(y / TexelsPerCell, source.y * cells, source.y * cells + cells - 1));

            int cellX = x / TexelsPerCell, cellY = y / TexelsPerCell;
            var reach = Reach * (0.65f * Hash(x >> 1, y >> 1) + 0.35f * Hash(x + 7919, y + 7919));
            float centreX = x + 0.5f, centreY = y + 0.5f;
            for (var dy = -1; dy <= 1; dy++)
            for (var dx = -1; dx <= 1; dx++)
            {
                int nx = cellX + dx, ny = cellY + dy;
                if (nx < 0 || ny < 0 || nx >= materials.Width || ny >= materials.Height) continue;
                if (maps.LevelAt(nx / cells, ny / cells) != level) continue;
                var neighbour = materials.At(nx, ny);
                if (neighbour <= material) continue;
                float lowX = nx * TexelsPerCell, lowY = ny * TexelsPerCell;
                var gapX = Mathf.Max(Mathf.Max(lowX - centreX, centreX - (lowX + TexelsPerCell)), 0);
                var gapY = Mathf.Max(Mathf.Max(lowY - centreY, centreY - (lowY + TexelsPerCell)), 0);
                if (Mathf.Sqrt(gapX * gapX + gapY * gapY) < reach) material = neighbour;
            }

            return material;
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

        /// <summary>
        /// Stamps detail over a material: about <see cref="TerrainScatter.perTile"/> tries per tile at random texels, each
        /// kept only where the material covers the whole stamp and <see cref="TerrainScatter.edgeClearance"/> around it.
        /// A stamp stands on the texel by its bottom middle.
        /// </summary>
        private static void Scatter(GroundMaterial material, TerrainScatter scatter, byte[] materials, Color32[] pixels,
            int width, int height, System.Random random, int salt)
        {
            var stamps = scatter.stamps.GetPixels32();
            var size = scatter.stamps.height;
            var count = scatter.stamps.width / size;
            var tries = Mathf.RoundToInt(scatter.perTile * width * height / (TileSize * TileSize));
            for (var t = 0; t < tries; t++)
            {
                int x = random.Next(width), y = random.Next(height), stamp = random.Next(count);
                if (scatter.clumpSize > 0 && Noise(x, y, scatter.clumpSize * TileSize, salt) <= Threshold(scatter.clumpAmount)) continue;
                int left = x - size / 2, clearance = scatter.edgeClearance;
                if (!Covered(left - clearance, y - clearance, left + size + clearance, y + size + clearance)) continue;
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
