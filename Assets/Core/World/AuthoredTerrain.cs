using System;
using System.Collections.Generic;
using System.Linq;
using Core.Tile.Vulcanus;
using UnityEngine;

namespace Core.World
{
    /// <summary>Dry terrain painted in Vulcanus for the height-aware location and its house.</summary>
    public sealed class AuthoredTerrain
    {
        public WorldMaps Maps { get; }
        public GroundMaterialMap Materials { get; }
        public int HouseLevel { get; }
        public IReadOnlyList<VulcanusMapAnchor> Anchors { get; }

        public AuthoredTerrain(VulcanusImportedMap map, IReadOnlyList<IslandGround> ground, RectInt house)
        {
            if (!map.HasRelief || map.TileSize != LowResCamera.PixelsPerUnit)
                throw new InvalidOperationException($"Map '{map.MapId}' needs relief and {LowResCamera.PixelsPerUnit}-pixel tiles.");

            Maps = new WorldMaps(map.Width, map.Height, map.ReliefMoisture);
            for (var index = 0; index < Maps.Levels.Length; index++)
            {
                var level = map.ReliefLevels[index];
                if (level < 0)
                    throw new InvalidOperationException($"Map '{map.MapId}' has submerged terrain at {index % map.Width},{index / map.Width}; use the island source for sea.");
                Maps.Levels[index] = level;
                Maps.Slopes[index] = map.ReliefSlopes[index];
            }
            Maps.Ladders.AddRange(map.Ladders);

            if (house.xMin < 0 || house.yMin < 0 || house.xMax > Maps.Width || house.yMax > Maps.Height)
                throw new InvalidOperationException($"The house footprint is outside map '{map.MapId}'.");
            HouseLevel = Maps.LevelAt(house.x, house.y);
            foreach (var tile in house.allPositionsWithin)
                if (Maps.LevelAt(tile.x, tile.y) != HouseLevel || Maps.SlopeAt(tile.x, tile.y) != TileSlope.Flat)
                    throw new InvalidOperationException($"Map '{map.MapId}' must have level ground under the house at {tile}.");

            var materialByTerrain = ground.ToDictionary(entry => entry.terrainId, entry => entry.material, StringComparer.Ordinal);
            var painted = new bool[Maps.Levels.Length];
            Materials = new GroundMaterialMap(map.Width, map.Height);
            foreach (var cell in map.TerrainCells)
            {
                if (!materialByTerrain.TryGetValue(cell.terrainId, out var material))
                    throw new InvalidOperationException($"Map '{map.MapId}' has no ground material for terrain '{cell.terrainId}'.");
                painted[Maps.Index(cell.x, cell.y)] = true;
                Materials.FillTiles(new RectInt(cell.x, cell.y, 1, 1), material);
            }
            var uncovered = Array.IndexOf(painted, false);
            if (uncovered >= 0)
                throw new InvalidOperationException($"Map '{map.MapId}' has no painted terrain at {uncovered % map.Width},{uncovered / map.Width}.");

            Anchors = map.GetComponentsInChildren<VulcanusMapAnchor>(true);
            var starts = Anchors.Where(anchor => anchor.Tags.Contains(VulcanusMapAnchor.DebugSpawnPointTag)).ToArray();
            if (starts.Length != 1)
                throw new InvalidOperationException($"Map '{map.MapId}' needs exactly one debug spawn point.");
            var start = NavigationMap.CellAt(map.transform.InverseTransformPoint(starts[0].transform.position));
            if (start.x < 0 || start.y < 0 || start.x >= Maps.Width || start.y >= Maps.Height
                || house.Contains(start) || Maps.SlopeAt(start.x, start.y) != TileSlope.Flat)
                throw new InvalidOperationException($"Map '{map.MapId}' must place its debug spawn point on flat ground clear of the house.");
        }
    }
}
