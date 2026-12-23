using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Bakes the shadows cast onto tile tops into a 2D map with one texel per world texel (16 per tile). A texel is
    /// shadowed when the ray towards the sun passes below higher ground in the height field, so a shadow follows the line
    /// a cliff runs along, or through a proxy in the occluder field.
    /// </summary>
    public static class TerrainShadowBaker
    {
        /// <param name="shadowPerLevel">How far, in tiles on XY, a shadow reaches per level of height.</param>
        public static Texture2D Bake(TerrainHeightField heights, OccluderField occluders, Vector2 shadowPerLevel)
        {
            var texture = new Texture2D(heights.Width, heights.Height, TextureFormat.R8, false, true)
            {
                name = "Terrain shadows",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixelData(Trace(heights, occluders, shadowPerLevel), 0);
            texture.Apply(false, true);
            return texture;
        }

        /// <summary>255 for each shadowed texel of the height field, 0 for each lit one.</summary>
        internal static byte[] Trace(TerrainHeightField heights, OccluderField occluders, Vector2 shadowPerLevel)
        {
            const int texelsPerTile = TerrainHeightField.TexelsPerTile;
            var width = heights.Width;
            var height = heights.Height;
            var ground = heights.Heights;
            var shadows = new byte[width * height];

            var highest = Mathf.Max(heights.TopLevel, occluders.Highest);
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
                    var own = ground[ty * width + tx];
                    for (var rise = step; rise < highest - own; rise += step)
                    {
                        var rx = x - shadowPerLevel.x * rise;
                        var ry = y - shadowPerLevel.y * rise;
                        var qx = Mathf.FloorToInt(rx * texelsPerTile);
                        var qy = Mathf.FloorToInt(ry * texelsPerTile);
                        if (qx < 0 || qy < 0 || qx >= width || qy >= height) break;
                        if (ground[qy * width + qx] <= own + rise && !occluders.Blocks(qx, qy, own + rise))
                            continue;
                        shadows[ty * width + tx] = 255;
                        break;
                    }
                }
            }

            return shadows;
        }
    }
}
