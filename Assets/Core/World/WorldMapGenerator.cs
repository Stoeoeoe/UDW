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

        [Tooltip("Least distance between two ramps in tiles.")]
        [Min(1)] public int rampSpacing;

        [Tooltip("Most tiles a ramp spans across its climb.")]
        [Min(1)] public int rampWidth;
    }

    /// <summary>Ad-hoc noise generation of the world maps: simplex hills, Voronoi paths and simplex dirt patches.</summary>
    public sealed class WorldMapGenerator
    {
        /// <summary>Builds the procedural house demo or its hand-made slope showcase.</summary>
        internal WorldMaps GenerateHouseTerrain(WorldGenerationSettings settings, HouseSpec house, int treeCount,
            bool slopeShowcase, out GroundMaterialMap materials, out IReadOnlyList<Vector2Int> trees, out int houseLevel)
        {
            var maps = slopeShowcase ? SlopeShowcase.CreateMaps(settings.width, settings.height) : Generate(settings);
            houseLevel = Scenery.FlattenHouseGround(maps, house);
            var footprint = house.Footprint;
            var keepFlat = new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, footprint.height + 2);
            if (!slopeShowcase) AddLadders(maps, settings, keepFlat);
            var northRamps = slopeShowcase ? new List<RectInt>() : AddRamps(maps, settings, keepFlat);
            trees = slopeShowcase ? Array.Empty<Vector2Int>() : PickTreeTiles(maps, footprint, treeCount, settings.seed);
            materials = slopeShowcase ? SlopeShowcase.CreateMaterials(maps) : GenerateMaterials(maps, settings);
            // Cobbles in front of the house and paving at the foot of every second north ramp.
            materials.FillTiles(new RectInt(footprint.x - 1, footprint.y - 1, footprint.width + 2, 1), GroundMaterial.Cobblestone);
            for (var i = 0; i < northRamps.Count; i += 2)
            {
                var ramp = northRamps[i];
                materials.FillTiles(new RectInt(ramp.x, ramp.y - 1, ramp.width, ramp.height + 2), GroundMaterial.Cobblestone);
            }
            return maps;
        }

        private static List<Vector2Int> PickTreeTiles(WorldMaps maps, RectInt footprint, int count, int seed)
        {
            var random = new System.Random(seed);
            var reserved = new RectInt(footprint.x - 1, footprint.y - 2, footprint.width + 2, footprint.height + 3);
            var used = new HashSet<Vector2Int>();
            var tiles = new List<Vector2Int>();
            var center = new Vector2(maps.Width, maps.Height) * 0.5f;
            for (var i = 0; i < count; i++)
            {
                var tile = Vector2Int.FloorToInt(center + new Vector2(random.Next(-20, 21), random.Next(-12, 13)));
                if (tile.x < 0 || tile.y < 0 || tile.x >= maps.Width || tile.y >= maps.Height || reserved.Contains(tile)
                    || maps.SlopeAt(tile.x, tile.y) != TileSlope.Flat || !used.Add(tile))
                    continue;
                tiles.Add(tile);
            }
            return tiles;
        }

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
                // Grass dominates; the other materials only show where their noise peaks, so the ground stays calm.
                if (onPath) material = wet > 0.65f ? GroundMaterial.Mud : rock > 0.55f ? GroundMaterial.Gravel : GroundMaterial.Dirt;
                else if (rock > 0.6f && (level == top || rock > 0.85f)) material = GroundMaterial.Stone;
                else if (level == 0 && wet < -0.6f) material = GroundMaterial.Sand;
                else if (inPatch) material = GroundMaterial.Dirt;
                else if (woods > 0.55f) material = GroundMaterial.ForestFloor;
                else material = GroundMaterial.Grass;
                materials.Set(x, y, material);
            }

            return materials;
        }

        /// <summary>
        /// Turns path tiles into ramps where the path climbs one level. A ramp rising east or west takes the path tile;
        /// a ramp rising north takes the path tile and the tile above it, cut into the higher ground. The ground in front
        /// of a ramp must stay on its level and the ground behind it one level higher, all flat. A ramp widens across its
        /// climb up to <see cref="WorldGenerationSettings.rampWidth"/> tiles where the ground allows, and ramps keep
        /// <see cref="WorldGenerationSettings.rampSpacing"/> tiles apart. Tiles inside <paramref name="keepFlat"/>
        /// take no part in a ramp.
        /// </summary>
        /// <returns>The tiles of each ramp rising north, both halves and all lanes.</returns>
        public List<RectInt> AddRamps(WorldMaps maps, WorldGenerationSettings settings, RectInt keepFlat)
        {
            var northRamps = new List<RectInt>();
            var random = new Unity.Mathematics.Random((uint)settings.seed * 2654435761u | 1u);
            // The same offsets as Generate, so the ramps follow its paths.
            random.NextFloat2(-10000, 10000);
            var pathOffset = random.NextFloat2(-10000, 10000);
            var climbs = new[] { new Vector2Int(0, 1), new Vector2Int(1, 0), new Vector2Int(-1, 0) };
            var taken = new HashSet<Vector2Int>();
            // Ladders placed before keep their distance from ramps like other ramps.
            var ramps = new List<Vector2Int>(maps.Ladders);
            var lanes = new List<Vector2Int>();

            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
            {
                var tile = new Vector2Int(x, y);
                if (ramps.Exists(ramp => Mathf.Max(Mathf.Abs(ramp.x - x), Mathf.Abs(ramp.y - y)) < settings.rampSpacing)) continue;
                var cell = noise.cellular(new float2(x + 0.5f, y + 0.5f) / settings.pathCellSize + pathOffset);
                if (cell.y - cell.x >= settings.pathWidth) continue;

                foreach (var toward in climbs)
                {
                    if (!Fits(tile, toward)) continue;
                    var across = new Vector2Int(toward.y, toward.x);
                    lanes.Clear();
                    lanes.Add(tile);
                    for (var step = 1; lanes.Count < settings.rampWidth && step <= settings.rampWidth; step++)
                    {
                        var before = lanes.Count;
                        if (lanes.Count < settings.rampWidth && Fits(tile + across * step, toward) && lanes.Contains(tile + across * (step - 1)))
                            lanes.Add(tile + across * step);
                        if (lanes.Count < settings.rampWidth && Fits(tile - across * step, toward) && lanes.Contains(tile - across * (step - 1)))
                            lanes.Add(tile - across * step);
                        if (lanes.Count == before) break;
                    }

                    foreach (var lane in lanes) Build(lane, toward);
                    ramps.Add(tile);
                    if (toward.y > 0)
                    {
                        int west = tile.x, east = tile.x;
                        foreach (var lane in lanes)
                        {
                            west = Mathf.Min(west, lane.x);
                            east = Mathf.Max(east, lane.x);
                        }

                        northRamps.Add(new RectInt(west, tile.y, east - west + 1, 2));
                    }

                    break;
                }
            }

            return northRamps;

            // Whether a ramp climbing towards the given side can start at the tile.
            bool Fits(Vector2Int start, Vector2Int toward)
            {
                var level = Inside(maps, start) ? maps.LevelAt(start.x, start.y) : -1;
                var north = toward.y > 0;
                return Ground(start - toward, level)
                       && Ground(start, level)
                       && (!north || Ground(start + toward, level + 1))
                       && Ground(start + toward * (north ? 2 : 1), level + 1);
            }

            bool Ground(Vector2Int at, int level) =>
                Inside(maps, at) && !keepFlat.Contains(at) && !taken.Contains(at)
                && maps.LevelAt(at.x, at.y) == level && maps.SlopeAt(at.x, at.y) == TileSlope.Flat;

            void Build(Vector2Int start, Vector2Int toward)
            {
                var north = toward.y > 0;
                taken.Add(start - toward);
                taken.Add(start);
                taken.Add(start + toward);
                if (!north)
                {
                    maps.Slopes[maps.Index(start.x, start.y)] = toward.x > 0 ? TileSlope.RisesEast : TileSlope.RisesWest;
                    return;
                }

                var upper = start + toward;
                taken.Add(upper + toward);
                maps.AddNorthRamp(start.x, start.y);
            }
        }

        /// <summary>
        /// Puts a ladder where a path meets a straight cliff one level high facing south: the path tile at the foot of
        /// the cliff and the tiles beside it share a level, the three tiles above stand one level higher, the ground
        /// above the ladder is flat, and ladders lie twice <see cref="WorldGenerationSettings.rampSpacing"/> tiles apart.
        /// Runs before <see cref="AddRamps"/>, which keeps its ramps away from the ladders. Tiles inside
        /// <paramref name="keepFlat"/> take no part.
        /// </summary>
        public void AddLadders(WorldMaps maps, WorldGenerationSettings settings, RectInt keepFlat)
        {
            var random = new Unity.Mathematics.Random((uint)settings.seed * 2654435761u | 1u);
            // The same offsets as Generate, so the ladders follow its paths.
            random.NextFloat2(-10000, 10000);
            var pathOffset = random.NextFloat2(-10000, 10000);

            for (var y = 1; y < maps.Height - 2; y++)
            for (var x = 1; x < maps.Width - 1; x++)
            {
                var cell = noise.cellular(new float2(x + 0.5f, y + 0.5f) / settings.pathCellSize + pathOffset);
                if (cell.y - cell.x >= settings.pathWidth) continue;
                var level = maps.LevelAt(x, y);
                if (!Flat(x - 1, y, level) || !Flat(x, y, level) || !Flat(x + 1, y, level)) continue;
                if (!Flat(x - 1, y + 1, level + 1) || !Flat(x, y + 1, level + 1) || !Flat(x + 1, y + 1, level + 1)
                    || !Flat(x, y + 2, level + 1))
                    continue;
                if (Crowded(x, y)) continue;
                maps.Ladders.Add(new Vector2Int(x, y));
            }

            bool Flat(int x, int y, int level) =>
                !keepFlat.Contains(new Vector2Int(x, y)) && maps.LevelAt(x, y) == level && maps.SlopeAt(x, y) == TileSlope.Flat;

            bool Crowded(int x, int y)
            {
                foreach (var ladder in maps.Ladders)
                    if (Mathf.Max(Mathf.Abs(ladder.x - x), Mathf.Abs(ladder.y - y)) < settings.rampSpacing * 2) return true;
                return false;
            }
        }

        private static bool Inside(WorldMaps maps, Vector2Int tile) =>
            tile.x >= 0 && tile.y >= 0 && tile.x < maps.Width && tile.y < maps.Height;

        /// <summary>Two octaves of simplex noise, mapped to [0, 1].</summary>
        private static float Fractal(float2 p)
        {
            var value = noise.snoise(p) + 0.5f * noise.snoise(p * 2 + 31.7f);
            return math.saturate(value / 1.5f * 0.5f + 0.5f);
        }
    }
}
