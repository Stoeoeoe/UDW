using System;
using Core.Tile.Vulcanus;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// A location's painted ground (<see cref="GroundPainter"/>) as it changes during play: tilled and watered farmland is
    /// painted over it tile by tile, and only the tiles around a change are painted again and uploaded. Tilled tiles are
    /// neat squares of the palette's tilled soil (watered soil once watered), joined into one bed with neighbouring
    /// tilled tiles, with the farmland edge tint along the sides that meet untilled ground. Untilling brings the ground
    /// back as painted, detail and all.
    /// </summary>
    public sealed class GroundCanvas
    {
        private const int TileSize = GroundPainter.TileSize;

        /// <summary>The painted ground the land and cliff lips show. Its owner destroys it.</summary>
        public Texture2D Texture { get; }

        internal WorldMaps Maps { get; }
        internal GroundMaterialMap Materials { get; }

        private readonly TerrainPalette _palette;
        private readonly IReadOnlyDictionary<Vector2Int, GroundMaterial> _roadTiles;
        private readonly HashSet<Vector2Int> _freshwater;
        private readonly Color32[] _ground;
        private readonly Color32[] _pixels;
        private readonly int _width, _height, _tilesWide, _tilesHigh;
        private readonly Color32[] _tilled, _watered;
        private readonly bool _coastal;

        /// <summary>Each tile's farmland: none, tilled or watered.</summary>
        private readonly Farmland[] _farmland;

        private enum Farmland : byte
        {
            None,
            Tilled,
            Watered,
        }

        public GroundCanvas(GroundMaterialMap materials, WorldMaps maps, TerrainHeightField heights, TerrainPalette palette, int seed,
            MapTerrain island = null, float[] inlandDistances = null)
            : this(materials, maps, palette,
                GroundPainter.PaintStamps(
                    GroundPainter.PaintPixels(materials, maps, heights, palette, seed,
                        island?.Roads ?? Array.Empty<GroundRoad>(), island?.PondWater, inlandDistances),
                    maps.Width * TileSize, island?.Stamps ?? Array.Empty<VulcanusImportedMap.PlacedStamp>()),
                island, inlandDistances != null)
        {
        }

        internal GroundCanvas(GroundMaterialMap materials, WorldMaps maps, TerrainPalette palette, Texture2D painted,
            MapTerrain island, bool coastal)
            : this(materials, maps, palette, painted.GetPixels32(), island, coastal)
        {
        }

        private GroundCanvas(GroundMaterialMap materials, WorldMaps maps, TerrainPalette palette, Color32[] ground,
            MapTerrain island, bool coastal)
        {
            Maps = maps;
            Materials = materials;
            _palette = palette;
            _roadTiles = island?.RoadTiles;
            _freshwater = island == null ? null : new HashSet<Vector2Int>(island.Freshwater);
            _coastal = coastal;
            _ground = ground;
            _pixels = (Color32[])_ground.Clone();
            _width = materials.Width * TileSize / GroundMaterialMap.CellsPerTile;
            _height = materials.Height * TileSize / GroundMaterialMap.CellsPerTile;
            _tilesWide = _width / TileSize;
            _tilesHigh = _height / TileSize;
            _farmland = new Farmland[_tilesWide * _tilesHigh];
            _tilled = palette.tilledTiles ? palette.tilledTiles.GetPixels32() : null;
            _watered = palette.wateredTiles ? palette.wateredTiles.GetPixels32() : null;

            Texture = new Texture2D(_width, _height, TextureFormat.RGBA32, false)
            {
                name = "Painted ground",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            Texture.SetPixels32(_pixels);
            // Kept readable, so changed tiles can be uploaded on their own.
            Texture.Apply(false, false);
        }

        internal GroundMaterial TileMaterial(Vector2Int tile) =>
            _roadTiles != null && _roadTiles.TryGetValue(tile, out var road) ? road : Materials.MainAt(tile.x, tile.y);

        internal bool IsFarmable(GroundMaterial material) => _palette.IsFarmable(material);

        internal bool IsFreshwater(Vector2Int tile) => _freshwater?.Contains(tile) == true;

        /// <summary>Shows a tile as untilled, tilled or watered farmland.</summary>
        public void SetFarmland(Vector2Int tile, bool tilled, bool watered)
        {
            if (tile.x < 0 || tile.y < 0 || tile.x >= _tilesWide || tile.y >= _tilesHigh)
                throw new ArgumentOutOfRangeException(nameof(tile), $"Tile {tile} lies off the ground.");
            if (tilled && (_tilled == null || _watered == null))
                throw new InvalidOperationException($"Terrain palette '{_palette.name}' needs tilled and watered tiles for farmland.");
            var farmland = !tilled ? Farmland.None : watered ? Farmland.Watered : Farmland.Tilled;
            if (_farmland[Index(tile.x, tile.y)] == farmland) return;
            _farmland[Index(tile.x, tile.y)] = farmland;

            // The tile and its neighbours, whose edges may join or part.
            int x0 = Mathf.Max(0, tile.x - 1), y0 = Mathf.Max(0, tile.y - 1);
            int x1 = Mathf.Min(_tilesWide - 1, tile.x + 1), y1 = Mathf.Min(_tilesHigh - 1, tile.y + 1);
            for (var y = y0; y <= y1; y++)
            for (var x = x0; x <= x1; x++)
                PaintTile(x, y);

            int left = x0 * TileSize, bottom = y0 * TileSize, width = (x1 - x0 + 1) * TileSize, height = (y1 - y0 + 1) * TileSize;
            var block = new Color32[width * height];
            for (var y = 0; y < height; y++)
                Array.Copy(_pixels, (bottom + y) * _width + left, block, y * width, width);
            Texture.SetPixels32(left, bottom, width, height, block);
            Texture.Apply(false, false);
        }

        private int Index(int x, int y) => y * _tilesWide + x;

        private bool Tilled(int x, int y) =>
            x >= 0 && y >= 0 && x < _tilesWide && y < _tilesHigh && _farmland[Index(x, y)] != Farmland.None;

        private void PaintTile(int tileX, int tileY)
        {
            var farmland = _farmland[Index(tileX, tileY)];
            var art = farmland == Farmland.Watered ? _palette.wateredTiles : _palette.tilledTiles;
            var source = farmland == Farmland.Watered ? _watered : _tilled;
            var variant = art ? GroundPainter.Variant(tileX, tileY, 0, art.width / TileSize) : 0;
            bool north = Tilled(tileX, tileY + 1), south = Tilled(tileX, tileY - 1),
                east = Tilled(tileX + 1, tileY), west = Tilled(tileX - 1, tileY);
            Color32 edge = _palette.farmlandEdgeTint;
            for (var y = 0; y < TileSize; y++)
            for (var x = 0; x < TileSize; x++)
            {
                var index = (tileY * TileSize + y) * _width + tileX * TileSize + x;
                if (farmland == Farmland.None)
                {
                    _pixels[index] = _ground[index];
                    continue;
                }

                var colour = source[y * art.width + variant * TileSize + x];
                // The bed's edge: the outermost texel on each side that meets untilled ground.
                if ((x == 0 && !west) || (x == TileSize - 1 && !east) || (y == 0 && !south) || (y == TileSize - 1 && !north))
                    colour = new Color32((byte)(colour.r * edge.r / 255), (byte)(colour.g * edge.g / 255), (byte)(colour.b * edge.b / 255), 255);
                if (_coastal) colour.a = 0;
                _pixels[index] = colour;
            }
        }
    }
}
