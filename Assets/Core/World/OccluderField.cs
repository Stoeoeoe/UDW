using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>Approximate 3D shape of a tree: a trunk cylinder and an ellipsoid canopy, in tiles above its ground point.</summary>
    [Serializable]
    public struct TreeProxy
    {
        [Min(0)] public float trunkRadius;
        [Min(0)] public float trunkHeight;
        [Min(0.01f)] public float canopyRadius;
        [Tooltip("Height of the canopy center above the ground.")]
        [Min(0)] public float canopyCenter;
        [Min(0.01f)] public float canopyHalfHeight;
    }

    /// <summary>
    /// A 2D map of what stands on the terrain, one texel per world texel (16 per tile). Each texel holds the bottom and
    /// top height of the proxies standing there, so shadows can be traced through trees like through the terrain.
    /// </summary>
    public sealed class OccluderField
    {
        public const int TexelsPerTile = LowResCamera.PixelsPerUnit;

        public int Width { get; }
        public int Height { get; }

        /// <summary>The highest proxy top, in levels.</summary>
        public float Highest { get; private set; }

        private readonly WorldMaps _maps;
        private readonly float[] _bottom;
        private readonly float[] _top;

        public OccluderField(WorldMaps maps)
        {
            _maps = maps;
            Width = maps.Width * TexelsPerTile;
            Height = maps.Height * TexelsPerTile;
            _bottom = new float[Width * Height];
            _top = new float[Width * Height];
        }

        /// <summary>Whether a proxy occupies the height inside the given texel.</summary>
        public bool Blocks(int x, int y, float height)
        {
            if (x < 0 || y < 0 || x >= Width || y >= Height) return false;
            var i = y * Width + x;
            return height > _bottom[i] && height < _top[i];
        }

        public void AddTree(Vector2 ground, TreeProxy proxy)
        {
            var tile = Vector2Int.FloorToInt(ground);
            if (tile.x < 0 || tile.y < 0 || tile.x >= _maps.Width || tile.y >= _maps.Height)
                throw new ArgumentOutOfRangeException(nameof(ground), "A tree must stand inside the world.");
            float baseLevel = _maps.LevelAt(tile.x, tile.y);
            var reach = Mathf.Max(proxy.canopyRadius, proxy.trunkRadius);

            var min = Vector2Int.FloorToInt((ground - Vector2.one * reach) * TexelsPerTile);
            var max = Vector2Int.FloorToInt((ground + Vector2.one * reach) * TexelsPerTile);
            for (var y = Mathf.Max(min.y, 0); y <= Mathf.Min(max.y, Height - 1); y++)
            for (var x = Mathf.Max(min.x, 0); x <= Mathf.Min(max.x, Width - 1); x++)
            {
                var distance = Vector2.Distance(new Vector2(x + 0.5f, y + 0.5f) / TexelsPerTile, ground);
                if (distance < proxy.trunkRadius)
                    Add(x, y, baseLevel, baseLevel + proxy.trunkHeight);
                if (distance < proxy.canopyRadius)
                {
                    var d = distance / proxy.canopyRadius;
                    var half = proxy.canopyHalfHeight * Mathf.Sqrt(1 - d * d);
                    var center = baseLevel + proxy.canopyCenter;
                    Add(x, y, center - half, center + half);
                }
            }
        }

        /// <summary>A house: its walls up to the eave, then the gable roof rising to the ridge over the footprint center.</summary>
        public void AddHouse(HouseSpec spec, int baseLevel)
        {
            var footprint = spec.Footprint;
            var ridgeX = footprint.x + spec.width / 2f;
            float eave = baseLevel + spec.wallRows;
            for (var y = footprint.yMin * TexelsPerTile; y < footprint.yMax * TexelsPerTile; y++)
            for (var x = footprint.xMin * TexelsPerTile; x < footprint.xMax * TexelsPerTile; x++)
            {
                var distance = Mathf.Abs((x + 0.5f) / TexelsPerTile - ridgeX);
                Add(x, y, baseLevel, eave + spec.width / 2f - distance);
            }
        }

        /// <summary>A baked building standing with its origin at the given tile on the given level.</summary>
        public void AddBuilding(BakedBuilding building, Vector2Int origin, int baseLevel)
        {
            var corner = origin * TexelsPerTile + building.HeightsCorner;
            var heights = building.Heights;
            var bottoms = building.Bottoms;
            for (var i = 0; i < heights.Count; i++)
            {
                if (heights[i] <= 0) continue;
                int x = corner.x + i % building.HeightsWidth, y = corner.y + i / building.HeightsWidth;
                if (x < 0 || y < 0 || x >= Width || y >= Height)
                    throw new ArgumentOutOfRangeException(nameof(origin), $"Building '{building.BuildingId}' stands outside the world.");
                Add(x, y, baseLevel + bottoms[i], baseLevel + heights[i]);
            }
        }

        /// <summary>Adds the map's rock, standing from level 0 to its top over each texel, raised with the ground.</summary>
        public void AddRock(BakedRock rock)
        {
            var heights = rock.Heights;
            for (var i = 0; i < heights.Count; i++)
            {
                if (heights[i] <= 0) continue;
                int x = rock.HeightsCorner.x + i % rock.HeightsWidth, y = rock.HeightsCorner.y + i / rock.HeightsWidth;
                if (x < 0 || y < 0 || x >= Width || y >= Height)
                    throw new ArgumentOutOfRangeException(nameof(rock), $"Map '{rock.MapId}' has rock outside the world.");
                Add(x, y, 0, heights[i] + MapTerrain.GroundRise);
            }
        }

        private void Add(int x, int y, float bottom, float top)
        {
            var i = y * Width + x;
            if (_top[i] <= _bottom[i])
            {
                _bottom[i] = bottom;
                _top[i] = top;
            }
            else
            {
                _bottom[i] = Mathf.Min(_bottom[i], bottom);
                _top[i] = Mathf.Max(_top[i], top);
            }

            Highest = Mathf.Max(Highest, top);
        }

        /// <summary>Red holds the bottom, green the top height of each texel; empty texels have no extent.</summary>
        public Texture2D CreateTexture()
        {
            var texels = new Color[_bottom.Length];
            for (var i = 0; i < texels.Length; i++) texels[i] = new Color(_bottom[i], _top[i], 0, 0);
            var texture = new Texture2D(Width, Height, TextureFormat.RGHalf, false, true)
            {
                name = "Occluders",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixels(texels);
            texture.Apply(false, true);
            return texture;
        }
    }
}
