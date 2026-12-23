using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// The terrain's height at texel resolution (<see cref="TexelsPerTile"/> per tile), in levels, row-major from the
    /// south-west corner. Plateau outlines are smoothed from the tile levels: every level's outline follows the bilinear
    /// blend of its tiles, which keeps straight runs on tile borders but rounds corners and turns stair-stepped borders
    /// into diagonals, plus a slight wobble so edges look drawn. A tile's centre keeps its level, so gameplay can keep
    /// reading one level per tile. Ramps keep their exact slope, and next to ramps and ladders outlines keep to the tile
    /// edges.
    /// <para>A map with baked cliffs (<see cref="BakedCliffs"/>) follows their lines instead: ground above the lowest land
    /// stands as each tile, or as each pixel of a tile a line cuts, and only the lowest land's shore is smoothed. Vulcanus
    /// draws the same (<c>texelHeight</c> in <c>groundPaint.ts</c>).</para>
    /// </summary>
    public sealed class TerrainHeightField : IGroundHeight
    {
        public const int TexelsPerTile = LowResCamera.PixelsPerUnit;

        /// <summary>How far an outline may wobble, as a share of the blend between two tiles (below 0.5).</summary>
        private const float Wobble = 0.16f;

        /// <summary>Texels between the points of the wobble noise.</summary>
        private const int WobbleSpacing = 8;

        public int Width { get; }
        public int Height { get; }
        public int TopLevel { get; }
        public float[] Heights { get; }

        /// <summary>Whether the ground ends along baked cliff lines rather than outlines smoothed from the tiles.</summary>
        public bool FollowsCliffLines => _cliffs;

        private readonly WorldMaps _maps;
        private readonly BakedCliffs _cliffs;
        /// <summary>Each cut tile's index among <see cref="BakedCliffs.CutTiles"/>.</summary>
        private readonly Dictionary<Vector2Int, int> _cut = new();

        /// <param name="cliffs">The map's baked cliffs; none for a map without any.</param>
        public TerrainHeightField(WorldMaps maps, int seed, BakedCliffs cliffs = null)
        {
            Width = maps.Width * TexelsPerTile;
            Height = maps.Height * TexelsPerTile;
            Heights = new float[Width * Height];
            foreach (var level in maps.Levels) TopLevel = Mathf.Max(TopLevel, level);
            var top = TopLevel;
            var shore = 1;
            for (var i = 0; i < maps.Levels.Length; i++)
                if (!maps.Sea[i]) shore = Mathf.Min(shore, maps.Levels[i]);
            _maps = maps;
            _cliffs = cliffs;
            if (cliffs)
                for (var i = 0; i < cliffs.CutTiles.Count; i++)
                {
                    var tile = cliffs.CutTiles[i];
                    if (tile.x < 0 || tile.y < 0 || tile.x >= maps.Width || tile.y >= maps.Height)
                        throw new ArgumentException($"The cliffs cut tile {tile}, off the map.", nameof(cliffs));
                    _cut.Add(tile, i);
                }

            for (var y = 0; y < Height; y++)
            for (var x = 0; x < Width; x++)
            {
                int tileX = x / TexelsPerTile, tileY = y / TexelsPerTile;
                var local = new Vector2((x % TexelsPerTile + 0.5f) / TexelsPerTile, (y % TexelsPerTile + 0.5f) / TexelsPerTile);
                if (maps.SlopeAt(tileX, tileY) != TileSlope.Flat)
                {
                    Heights[y * Width + x] = maps.HeightAt(tileX, tileY, local);
                    continue;
                }

                // Above the lowest land, ground ends on its tiles or along a cliff's line; below, the shore is smoothed.
                var limit = top;
                if (cliffs)
                {
                    var level = LevelAt(tileX, tileY, x % TexelsPerTile, y % TexelsPerTile);
                    if (level > shore)
                    {
                        Heights[y * Width + x] = level;
                        TopLevel = Mathf.Max(TopLevel, level);
                        continue;
                    }
                    limit = shore;
                }

                // Blend between the four tile centres around the texel.
                var u = (x + 0.5f) / TexelsPerTile - 0.5f;
                var v = (y + 0.5f) / TexelsPerTile - 0.5f;
                int x0 = Mathf.FloorToInt(u), y0 = Mathf.FloorToInt(v);
                float fx = u - x0, fy = v - y0;
                // Next to a ramp or a ladder the outline keeps to the tile edges, so the walls beside a ramp run
                // straight, the ground it leads onto meets it flush, and a ladder leans on a straight face.
                if (NearRamp(x0, y0) || NearLadder(x0, y0))
                {
                    Heights[y * Width + x] = Mathf.Min(maps.LevelAt(tileX, tileY), limit);
                    continue;
                }

                var wobble = (Noise(x, y, seed) - 0.5f) * 2 * Wobble;
                var height = 0;
                for (var level = 1; level <= limit; level++)
                {
                    var blend = Mathf.Lerp(
                        Mathf.Lerp(Reaches(x0, y0, level), Reaches(x0 + 1, y0, level), fx),
                        Mathf.Lerp(Reaches(x0, y0 + 1, level), Reaches(x0 + 1, y0 + 1, level), fx),
                        fy);
                    if (blend + wobble <= 0.5f) break;
                    height = level;
                }

                Heights[y * Width + x] = height;
            }

            // Whether a tile, clamped to the maps, stands at least at the level.
            float Reaches(int tileX, int tileY, int level) =>
                maps.LevelAt(Mathf.Clamp(tileX, 0, maps.Width - 1), Mathf.Clamp(tileY, 0, maps.Height - 1)) >= level ? 1 : 0;

            // Whether any of the four tiles from the given south-west one is a ladder's foot or the cliff above it.
            bool NearLadder(int tileX, int tileY)
            {
                foreach (var ladder in maps.Ladders)
                    if (tileX >= ladder.x - 1 && tileX <= ladder.x && tileY >= ladder.y - 1 && tileY <= ladder.y + 1) return true;
                return false;
            }

            // Whether any of the four tiles from the given south-west one is a ramp.
            bool NearRamp(int tileX, int tileY)
            {
                for (var dy = 0; dy <= 1; dy++)
                for (var dx = 0; dx <= 1; dx++)
                {
                    int nx = Mathf.Clamp(tileX + dx, 0, maps.Width - 1), ny = Mathf.Clamp(tileY + dy, 0, maps.Height - 1);
                    if (maps.SlopeAt(nx, ny) != TileSlope.Flat) return true;
                }

                return false;
            }
        }

        /// <summary>The level the cliffs' lines give a ground cell (<see cref="GroundMaterialMap.CellsPerTile"/>).</summary>
        internal int CellLevel(int cellX, int cellY)
        {
            const int cells = GroundMaterialMap.CellsPerTile, pixels = TexelsPerTile / cells;
            return LevelAt(cellX / cells, cellY / cells, cellX % cells * pixels + pixels / 2, cellY % cells * pixels + pixels / 2);
        }

        private int LevelAt(int tileX, int tileY, int pixelX, int pixelY) =>
            _cut.TryGetValue(new Vector2Int(tileX, tileY), out var index)
                ? _cliffs.LevelAt(index, pixelX, pixelY)
                : _maps.LevelAt(tileX, tileY);

        /// <summary>
        /// Raises the seabed near the shore into a shelf that slopes down from <paramref name="top"/>, the beach's height,
        /// at the shoreline to the seabed <paramref name="reach"/> pixels out, so a beach runs on under shallow water as a
        /// ramp instead of ending at a drop. Only texels below <paramref name="top"/> rise.
        /// </summary>
        /// <param name="distances">Each texel's distance to land in pixels (<see cref="ShoreDistances.Measure"/>).</param>
        public void RaiseShelf(float[] distances, float reach, float top)
        {
            if (distances.Length != Heights.Length) throw new ArgumentException("The distances must cover the height field.", nameof(distances));
            if (!(reach > 0)) return;
            for (var i = 0; i < Heights.Length; i++)
                if (Heights[i] < top && distances[i] < reach)
                    Heights[i] = Mathf.Max(Heights[i], top * (1 - distances[i] / reach));
        }

        /// <summary>The height of the texel at the position; outside the field, the nearest edge texel's.</summary>
        public float GroundHeight(Vector2 mapPosition)
        {
            var texel = Vector2Int.FloorToInt(mapPosition * TexelsPerTile);
            return Heights[Mathf.Clamp(texel.y, 0, Height - 1) * Width + Mathf.Clamp(texel.x, 0, Width - 1)];
        }

        public Texture2D CreateTexture()
        {
            var texture = new Texture2D(Width, Height, TextureFormat.RFloat, false, true)
            {
                name = "Terrain heights",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixelData(Heights, 0);
            texture.Apply(false, true);
            return texture;
        }

        /// <summary>Smooth value noise in [0, 1] on a lattice <see cref="WobbleSpacing"/> texels apart.</summary>
        private static float Noise(int x, int y, int seed)
        {
            float u = (float)x / WobbleSpacing, v = (float)y / WobbleSpacing;
            int x0 = Mathf.FloorToInt(u), y0 = Mathf.FloorToInt(v);
            float fx = Smooth(u - x0), fy = Smooth(v - y0);
            return Mathf.Lerp(
                Mathf.Lerp(Hash(x0, y0, seed), Hash(x0 + 1, y0, seed), fx),
                Mathf.Lerp(Hash(x0, y0 + 1, seed), Hash(x0 + 1, y0 + 1, seed), fx),
                fy);

            static float Smooth(float t) => t * t * (3 - 2 * t);
        }

        private static float Hash(int x, int y, int seed)
        {
            unchecked
            {
                var h = (uint)(x * 73856093) ^ (uint)(y * 19349663) ^ (uint)(seed * 83492791);
                h ^= h >> 13;
                h *= 0x5bd1e995;
                h ^= h >> 15;
                return (h & 0xffff) / 65535f;
            }
        }
    }
}
