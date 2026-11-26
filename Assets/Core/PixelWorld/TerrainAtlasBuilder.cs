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

    /// <summary>
    /// Packs color tiles into one index atlas: red holds the shade and green the ramp of the nearest palette color.
    /// </summary>
    public static class TerrainAtlasBuilder
    {
        public static Texture2D Build(PixelPalette palette, IReadOnlyList<TileSource> tiles, out Rect[] uvs)
        {
            if (tiles.Count == 0) throw new ArgumentException("The atlas needs at least one tile.", nameof(tiles));
            const int size = PixelWorldCamera.PixelsPerUnit;
            var columns = Mathf.CeilToInt(Mathf.Sqrt(tiles.Count));
            var rows = Mathf.CeilToInt((float)tiles.Count / columns);
            var atlas = new Texture2D(columns * size, rows * size, TextureFormat.RG16, false, true)
            {
                name = "Terrain index atlas",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };

            var texels = new byte[atlas.width * atlas.height * 2];
            uvs = new Rect[tiles.Count];
            for (var i = 0; i < tiles.Count; i++)
            {
                var source = tiles[i];
                if (!source.Texture || !source.Texture.isReadable || source.Rect.width != size || source.Rect.height != size)
                    throw new ArgumentException($"Tile {i} must be a {size} px tile of a readable texture.", nameof(tiles));
                var colors = source.Texture.GetPixels32();
                int originX = i % columns * size, originY = i / columns * size;
                for (var y = 0; y < size; y++)
                for (var x = 0; x < size; x++)
                {
                    var (ramp, shade) = palette.Nearest(colors[(source.Rect.y + y) * source.Texture.width + source.Rect.x + x]);
                    var texel = ((originY + y) * atlas.width + originX + x) * 2;
                    texels[texel] = shade;
                    texels[texel + 1] = ramp;
                }

                uvs[i] = new Rect((float)originX / atlas.width, (float)originY / atlas.height,
                    (float)size / atlas.width, (float)size / atlas.height);
            }

            atlas.SetPixelData(texels, 0);
            atlas.Apply(false, true);
            return atlas;
        }
    }
}
