using System;
using Core.Tile.Vulcanus;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// A location's painted ground (<see cref="GroundPainter"/>), exposed as a runtime texture.
    /// </summary>
    public sealed class GroundCanvas
    {
        private const int TileSize = GroundPainter.TileSize;

        /// <summary>The painted ground the land and cliff lips show. Its owner destroys it.</summary>
        public Texture2D Texture { get; }
        /// <summary>Optional per-texel emission mask (R8) when any surface on the palette emits light.</summary>
        public Texture2D EmissionTexture { get; }

        internal WorldMaps Maps { get; }
        internal GroundMaterialMap Materials { get; }

        private readonly IReadOnlyDictionary<Vector2Int, GroundMaterial> _roadTiles;
        private readonly HashSet<Vector2Int> _freshwater;
        private readonly int _width, _height;

        public GroundCanvas(GroundMaterialMap materials, WorldMaps maps, TerrainHeightField heights, TerrainPalette palette, int seed,
            MapTerrain island = null, float[] inlandDistances = null)
        {
            var painted = GroundPainter.PaintPixels(materials, maps, heights, palette, seed,
                island?.Roads ?? Array.Empty<GroundRoad>(), island?.PondWater, inlandDistances, out var emission);
            Maps = maps;
            Materials = materials;
            _roadTiles = island?.RoadTiles;
            _freshwater = island == null ? null : new HashSet<Vector2Int>(island.Freshwater);
            _width = materials.Width * TileSize / GroundMaterialMap.CellsPerTile;
            _height = materials.Height * TileSize / GroundMaterialMap.CellsPerTile;

            Texture = new Texture2D(_width, _height, TextureFormat.RGBA32, false)
            {
                name = "Painted ground",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            Texture.SetPixels32(GroundPainter.PaintStamps(painted, maps.Width * TileSize,
                island?.Stamps ?? Array.Empty<VulcanusImportedMap.PlacedStamp>()));
            Texture.Apply(false, false);

            if (emission != null)
            {
                EmissionTexture = new Texture2D(_width, _height, TextureFormat.R8, false)
                {
                    name = "Painted emission",
                    filterMode = FilterMode.Point,
                    wrapMode = TextureWrapMode.Clamp,
                };
                EmissionTexture.SetPixelData(emission, 0);
                EmissionTexture.Apply(false, true);
            }
        }

        internal GroundCanvas(GroundMaterialMap materials, WorldMaps maps, TerrainPalette palette, Texture2D painted,
            MapTerrain island, bool coastal)
            : this(materials, maps, painted.GetPixels32(), island)
        {
        }

        private GroundCanvas(GroundMaterialMap materials, WorldMaps maps, Color32[] ground, MapTerrain island)
        {
            Maps = maps;
            Materials = materials;
            _roadTiles = island?.RoadTiles;
            _freshwater = island == null ? null : new HashSet<Vector2Int>(island.Freshwater);
            _width = materials.Width * TileSize / GroundMaterialMap.CellsPerTile;
            _height = materials.Height * TileSize / GroundMaterialMap.CellsPerTile;

            Texture = new Texture2D(_width, _height, TextureFormat.RGBA32, false)
            {
                name = "Painted ground",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            Texture.SetPixels32(ground);
            Texture.Apply(false, false);
        }

        internal GroundMaterial TileMaterial(Vector2Int tile) =>
            _roadTiles != null && _roadTiles.TryGetValue(tile, out var road) ? road : Materials.MainAt(tile.x, tile.y);

        internal bool IsFreshwater(Vector2Int tile) => _freshwater?.Contains(tile) == true;
    }
}
