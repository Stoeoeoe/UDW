using System;
using System.Collections.Generic;
using Unity.Mathematics;
using UnityEngine;

namespace Core.World
{
    [Serializable]
    public struct WorldGenerationSettings
    {
        public int seed;
        [Min(1)] public int width;
        [Min(1)] public int height;

        [Tooltip("Number of height levels, each one tile of cliff.")]
        [Min(1)] public int levels;

        [Tooltip("Size of the hills in tiles.")]
        [Min(1)] public float hillSize;

        [Tooltip("How much the ground rises from the south to the north edge, relative to the hills (0 = none). Ground " +
                 "rising away from the camera turns most steps into visible cliffs facing south.")]
        [Min(0)] public float northRise;

        [Tooltip("Size of the cells whose borders become dirt paths, in tiles.")]
        [Min(1)] public float pathCellSize;

        [Tooltip("Path width as a fraction of the cell distance (0 = no paths).")]
        [Range(0, 1)] public float pathWidth;

        [Tooltip("Size of the bare dirt patches in tiles.")]
        [Min(1)] public float patchSize;

        [Tooltip("Share of tiles turned into dirt patches (0 = none).")]
        [Range(0, 1)] public float patchAmount;

        [Tooltip("Plateaus smaller than this many tiles merge into the level around them; one-tile wide strips and notches are " +
                 "evened out (0 = keep the raw noise).")]
        [Min(0)] public int minimumPlateau;
    }

    /// <summary>Ad-hoc noise generation of the world maps: simplex hills, Voronoi paths and simplex dirt patches.</summary>
    public sealed class WorldMapGenerator
    {
        public WorldMaps Generate(WorldGenerationSettings settings)
        {
            if (settings.levels < 1 || settings.hillSize <= 0 || settings.pathCellSize <= 0 || settings.patchSize <= 0)
                throw new ArgumentOutOfRangeException(nameof(settings), "Generation needs at least one level and positive feature sizes.");

            var maps = new WorldMaps(settings.width, settings.height);
            var random = new Unity.Mathematics.Random((uint)settings.seed * 2654435761u | 1u);
            var hillOffset = random.NextFloat2(-10000, 10000);
            var pathOffset = random.NextFloat2(-10000, 10000);
            var patchOffset = random.NextFloat2(-10000, 10000);

            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
            {
                var tile = new float2(x + 0.5f, y + 0.5f);
                var i = maps.Index(x, y);

                var hill = (Fractal(tile / settings.hillSize + hillOffset) + settings.northRise * tile.y / maps.Height)
                    / (1 + settings.northRise);
                maps.Levels[i] = math.min((int)(hill * settings.levels), settings.levels - 1);

                var cell = noise.cellular(tile / settings.pathCellSize + pathOffset);
                var onPath = cell.y - cell.x < settings.pathWidth;
                var patch = noise.snoise(tile / settings.patchSize + patchOffset) * 0.5f + 0.5f;
                var inPatch = patch > 1 - settings.patchAmount;
                maps.Ground[i] = onPath || inPatch ? WorldGround.Dirt : WorldGround.Grass;
            }

            if (settings.minimumPlateau > 0) CalmLevels(maps, settings.minimumPlateau);
            return maps;
        }

        /// <summary>
        /// Turns noisy levels into terraces: one-tile wide strips and notches take the level on both sides of them, and
        /// plateaus (edge-connected tiles of one level) smaller than <paramref name="minimumPlateau"/> take the most
        /// common level around them. Repeats until nothing changes.
        /// </summary>
        private static void CalmLevels(WorldMaps maps, int minimumPlateau)
        {
            var region = new int[maps.Levels.Length];
            var changed = true;
            for (var pass = 0; changed && pass < 16; pass++)
            {
                changed = false;
                for (var y = 0; y < maps.Height; y++)
                for (var x = 0; x < maps.Width; x++)
                {
                    var level = maps.LevelAt(x, y);
                    if (x > 0 && x < maps.Width - 1 && maps.LevelAt(x - 1, y) == maps.LevelAt(x + 1, y) && maps.LevelAt(x - 1, y) != level)
                        changed |= Set(x, y, maps.LevelAt(x - 1, y));
                    else if (y > 0 && y < maps.Height - 1 && maps.LevelAt(x, y - 1) == maps.LevelAt(x, y + 1) && maps.LevelAt(x, y - 1) != level)
                        changed |= Set(x, y, maps.LevelAt(x, y - 1));
                }

                Array.Fill(region, -1);
                var members = new List<int>();
                var around = new Dictionary<int, int>();
                for (var start = 0; start < region.Length; start++)
                {
                    if (region[start] >= 0) continue;
                    var level = maps.Levels[start];
                    members.Clear();
                    around.Clear();
                    members.Add(start);
                    region[start] = start;
                    for (var m = 0; m < members.Count; m++)
                    {
                        var i = members[m];
                        int x = i % maps.Width, y = i / maps.Width;
                        Visit(x - 1, y);
                        Visit(x + 1, y);
                        Visit(x, y - 1);
                        Visit(x, y + 1);
                    }

                    if (members.Count >= minimumPlateau || around.Count == 0) continue;
                    var target = -1;
                    foreach (var (candidate, count) in around)
                        if (target < 0 || count > around[target]) target = candidate;
                    foreach (var i in members) maps.Levels[i] = target;
                    changed = true;

                    void Visit(int nx, int ny)
                    {
                        if (nx < 0 || ny < 0 || nx >= maps.Width || ny >= maps.Height) return;
                        var n = maps.Index(nx, ny);
                        if (maps.Levels[n] != level)
                        {
                            around[maps.Levels[n]] = around.GetValueOrDefault(maps.Levels[n]) + 1;
                            return;
                        }

                        if (region[n] >= 0) return;
                        region[n] = start;
                        members.Add(n);
                    }
                }
            }

            bool Set(int x, int y, int level)
            {
                maps.Levels[maps.Index(x, y)] = level;
                return true;
            }
        }

        /// <summary>Two octaves of simplex noise, mapped to [0, 1].</summary>
        private static float Fractal(float2 p)
        {
            var value = noise.snoise(p) + 0.5f * noise.snoise(p * 2 + 31.7f);
            return math.saturate(value / 1.5f * 0.5f + 0.5f);
        }
    }
}
