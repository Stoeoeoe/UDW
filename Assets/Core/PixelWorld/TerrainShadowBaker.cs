using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// Bakes the shadows the terrain casts onto tile tops into a 2D map with one texel per world texel
    /// (16 per tile). A texel is shadowed when the ray towards the sun passes below a higher tile's top.
    /// </summary>
    public static class TerrainShadowBaker
    {
        /// <param name="shadowPerLevel">How far, in tiles on XY, a shadow reaches per level of height.</param>
        public static Texture2D Bake(WorldMaps maps, Vector2 shadowPerLevel)
        {
            const int texelsPerTile = PixelWorldCamera.PixelsPerUnit;
            var width = maps.Width * texelsPerTile;
            var height = maps.Height * texelsPerTile;
            var shadows = new byte[width * height];

            var maxLevel = 0;
            foreach (var level in maps.Levels) maxLevel = Mathf.Max(maxLevel, level);
            var reach = Mathf.Max(Mathf.Abs(shadowPerLevel.x), Mathf.Abs(shadowPerLevel.y));

            if (reach > 0)
            {
                // March one texel at a time along the longer axis towards the sun.
                var step = 1f / (texelsPerTile * reach);
                for (var ty = 0; ty < height; ty++)
                for (var tx = 0; tx < width; tx++)
                {
                    var x = (tx + 0.5f) / texelsPerTile;
                    var y = (ty + 0.5f) / texelsPerTile;
                    var own = maps.LevelAt(tx / texelsPerTile, ty / texelsPerTile);
                    for (var rise = step; rise < maxLevel - own; rise += step)
                    {
                        var qx = Mathf.FloorToInt(x - shadowPerLevel.x * rise);
                        var qy = Mathf.FloorToInt(y - shadowPerLevel.y * rise);
                        if (qx < 0 || qy < 0 || qx >= maps.Width || qy >= maps.Height) break;
                        if (maps.LevelAt(qx, qy) <= own + rise) continue;
                        shadows[ty * width + tx] = 255;
                        break;
                    }
                }
            }

            var texture = new Texture2D(width, height, TextureFormat.R8, false, true)
            {
                name = "Terrain shadows",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixelData(shadows, 0);
            texture.Apply(false, true);
            return texture;
        }
    }
}
