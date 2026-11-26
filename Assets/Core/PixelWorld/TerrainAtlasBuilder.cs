using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>One 16 px tile cut from a readable color texture.</summary>
    public readonly struct TileSource
    {
        public Texture2D Texture { get; }
        public RectInt Rect { get; }

        public TileSource(Texture2D texture, RectInt rect)
        {
            Texture = texture;
            Rect = rect;
        }
    }

    /// <summary>Copies tiles from several textures into one atlas, so the terrain draws with a single material.</summary>
    public static class TerrainAtlasBuilder
    {
        public static Texture2D Build(IReadOnlyList<TileSource> tiles, out Rect[] uvs)
        {
            if (tiles.Count == 0) throw new ArgumentException("The atlas needs at least one tile.", nameof(tiles));
            const int size = PixelWorldCamera.PixelsPerUnit;
            var columns = Mathf.CeilToInt(Mathf.Sqrt(tiles.Count));
            var rows = Mathf.CeilToInt((float)tiles.Count / columns);
            var atlas = new Texture2D(columns * size, rows * size, TextureFormat.RGBA32, false)
            {
                name = "Terrain atlas",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };

            uvs = new Rect[tiles.Count];
            for (var i = 0; i < tiles.Count; i++)
            {
                var source = tiles[i];
                if (!source.Texture || !source.Texture.isReadable || source.Rect.width != size || source.Rect.height != size)
                    throw new ArgumentException($"Tile {i} must be a {size} px tile of a readable texture.", nameof(tiles));
                int x = i % columns * size, y = i / columns * size;
                atlas.SetPixels(x, y, size, size,
                    source.Texture.GetPixels(source.Rect.x, source.Rect.y, size, size));
                uvs[i] = new Rect((float)x / atlas.width, (float)y / atlas.height,
                    (float)size / atlas.width, (float)size / atlas.height);
            }

            atlas.Apply(false, true);
            return atlas;
        }
    }
}
