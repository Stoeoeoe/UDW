using System;
using System.Collections.Generic;
using System.Linq;
using Core.Tile;
using Core.Tile.Vulcanus;
using UnityEngine;

namespace Core.World
{
    /// <summary>The ground material an island's terrain type is drawn with.</summary>
    [Serializable]
    public struct IslandGround
    {
        [Tooltip("Terrain type ID in the island's terrain layer, such as grass or sand.")]
        public string terrainId;
        public GroundMaterial material;
    }

    /// <summary>
    /// The world maps of an island baked in Vulcanus. The island stands one level higher than baked, so the seabed, at
    /// any water depth, lies at level 0, one level below the beach.
    /// </summary>
    public sealed class BakedIsland
    {
        public WorldMaps Maps { get; }
        public GroundMaterialMap Materials { get; }

        /// <summary>The water tiles, which nothing may enter.</summary>
        public IReadOnlyList<Vector2Int> Water { get; }

        /// <summary>The tile the boat lands on.</summary>
        public Vector2Int Landing { get; }

        public BakedIsland(VulcanusImportedMap map, IReadOnlyList<IslandGround> ground)
        {
            if (!map.HasRelief)
                throw new InvalidOperationException($"Map '{map.MapId}' has no relief; bake it from an island candidate.");
            var materials = new Dictionary<string, GroundMaterial>(StringComparer.Ordinal);
            foreach (var entry in ground)
                if (!materials.TryAdd(entry.terrainId, entry.material))
                    throw new InvalidOperationException($"Island ground lists terrain '{entry.terrainId}' twice.");

            Maps = new WorldMaps(map.Width, map.Height);
            var water = new List<Vector2Int>();
            for (var i = 0; i < Maps.Levels.Length; i++)
            {
                var level = map.ReliefLevels[i];
                Maps.Levels[i] = Math.Max(0, level + 1);
                Maps.Slopes[i] = map.ReliefSlopes[i];
                if (level < 0) water.Add(new Vector2Int(i % map.Width, i / map.Width));
            }
            Maps.Ladders.AddRange(map.Ladders);
            Water = water;

            // The seabed takes sand until the island has water drawn over it.
            Materials = new GroundMaterialMap(map.Width, map.Height);
            foreach (var cell in map.TerrainCells)
            {
                if (Maps.LevelAt(cell.x, cell.y) == 0) continue;
                if (!materials.TryGetValue(cell.terrainId, out var material))
                    throw new InvalidOperationException($"Island ground has no material for terrain '{cell.terrainId}' of map '{map.MapId}'.");
                Materials.FillTiles(new RectInt(cell.x, cell.y, 1, 1), material);
            }

            var landings = map.GetComponentsInChildren<VulcanusMapAnchor>(true)
                .Where(anchor => anchor.Tags.Contains("island-landing")).ToArray();
            if (landings.Length != 1)
                throw new InvalidOperationException($"Map '{map.MapId}' needs one island landing anchor, not {landings.Length}.");
            // Anchors stand at the middle of their tile's drawn sprite, which sits half a tile below the logical cell.
            Landing = Vector2Int.FloorToInt((Vector2)landings[0].transform.localPosition - MapManager.TileVisualOffset);
        }
    }
}
