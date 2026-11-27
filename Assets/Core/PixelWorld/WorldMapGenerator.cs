using System;
using Unity.Mathematics;
using UnityEngine;

namespace Core.PixelWorld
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

        [Tooltip("Size of the cells whose borders become dirt paths, in tiles.")]
        [Min(1)] public float pathCellSize;

        [Tooltip("Path width as a fraction of the cell distance (0 = no paths).")]
        [Range(0, 1)] public float pathWidth;

        [Tooltip("Size of the bare dirt patches in tiles.")]
        [Min(1)] public float patchSize;

        [Tooltip("Share of tiles turned into dirt patches (0 = none).")]
        [Range(0, 1)] public float patchAmount;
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

                var hill = Fractal(tile / settings.hillSize + hillOffset);
                maps.Levels[i] = math.min((int)(hill * settings.levels), settings.levels - 1);

                var cell = noise.cellular(tile / settings.pathCellSize + pathOffset);
                var onPath = cell.y - cell.x < settings.pathWidth;
                var patch = noise.snoise(tile / settings.patchSize + patchOffset) * 0.5f + 0.5f;
                var inPatch = patch > 1 - settings.patchAmount;
                maps.Ground[i] = onPath || inPatch ? WorldGround.Dirt : WorldGround.Grass;
            }

            return maps;
        }

        /// <summary>
        /// Ground materials at <see cref="GroundMaterialMap.CellsPerTile"/> cells per tile, from the same paths and patches
        /// as the ground map plus noise for wetness, rock and woods: paths are dirt, mud where wet and gravel where rocky;
        /// rocky ground on the top level is stone; dry ground on the lowest level is sand; woods have forest floor; the
        /// rest is grass.
        /// </summary>
        public GroundMaterialMap GenerateMaterials(WorldMaps maps, WorldGenerationSettings settings)
        {
            var materials = new GroundMaterialMap(maps.Width, maps.Height);
            var random = new Unity.Mathematics.Random((uint)settings.seed * 2654435761u | 1u);
            // The same first offsets as Generate, so paths and patches line up with the ground map.
            random.NextFloat2(-10000, 10000);
            var pathOffset = random.NextFloat2(-10000, 10000);
            var patchOffset = random.NextFloat2(-10000, 10000);
            var wetOffset = random.NextFloat2(-10000, 10000);
            var rockOffset = random.NextFloat2(-10000, 10000);
            var woodsOffset = random.NextFloat2(-10000, 10000);
            var top = settings.levels - 1;

            for (var y = 0; y < materials.Height; y++)
            for (var x = 0; x < materials.Width; x++)
            {
                var point = new float2(x + 0.5f, y + 0.5f) / GroundMaterialMap.CellsPerTile;
                var level = maps.LevelAt(x / GroundMaterialMap.CellsPerTile, y / GroundMaterialMap.CellsPerTile);

                var cell = noise.cellular(point / settings.pathCellSize + pathOffset);
                var onPath = cell.y - cell.x < settings.pathWidth;
                var inPatch = noise.snoise(point / settings.patchSize + patchOffset) * 0.5f + 0.5f > 1 - settings.patchAmount;
                var wet = noise.snoise(point / settings.patchSize + wetOffset);
                var rock = noise.snoise(point / settings.hillSize * 2 + rockOffset);
                var woods = noise.snoise(point / settings.hillSize * 1.5f + woodsOffset);

                GroundMaterial material;
                if (onPath) material = wet > 0.45f ? GroundMaterial.Mud : rock > 0.3f ? GroundMaterial.Gravel : GroundMaterial.Dirt;
                else if (rock > 0.35f && (level == top || rock > 0.7f)) material = GroundMaterial.Stone;
                else if (level == 0 && wet < -0.4f) material = GroundMaterial.Sand;
                else if (inPatch) material = GroundMaterial.Dirt;
                else if (woods > 0.3f) material = GroundMaterial.ForestFloor;
                else material = GroundMaterial.Grass;
                materials.Set(x, y, material);
            }

            return materials;
        }

        /// <summary>Two octaves of simplex noise, mapped to [0, 1].</summary>
        private static float Fractal(float2 p)
        {
            var value = noise.snoise(p) + 0.5f * noise.snoise(p * 2 + 31.7f);
            return math.saturate(value / 1.5f * 0.5f + 0.5f);
        }
    }
}
