using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// The sun, light steps and terrain data every World shader draws with, published as shader globals.
    /// Light has three fixed steps: lit (texture color), turned away from the sun and in cast shadow, each a cool tint.
    /// Tile tops read the baked shadow map; upright sprites test each texel against the height field and the occluder field
    /// instead, so a shadow edge climbs over a sprite row by row.
    /// </summary>
    public sealed class WorldLook : IDisposable
    {
        private static readonly int ShadowMapId = Shader.PropertyToID("_PixelShadowMap");
        private static readonly int LevelMapId = Shader.PropertyToID("_PixelLevelMap");
        private static readonly int HeightMapId = Shader.PropertyToID("_PixelHeightMap");
        private static readonly int OccluderMapId = Shader.PropertyToID("_PixelOccluderMap");
        private static readonly int ShadowMarchId = Shader.PropertyToID("_PixelShadowMarch");
        private static readonly int SunDirectionId = Shader.PropertyToID("_PixelSunDirection");
        private static readonly int AwayTintId = Shader.PropertyToID("_PixelAwayTint");
        private static readonly int ShadowTintId = Shader.PropertyToID("_PixelShadowTint");
        private static readonly int WorldOriginId = Shader.PropertyToID("_WorldOrigin");

        private readonly Texture2D _shadowMap;
        private readonly Texture2D _levelMap;
        private readonly Texture2D _occluderMap;
        private readonly Texture2D _heightMap;

        /// <param name="origin">World position of the maps' south-west corner; everything built from them sits there.</param>
        /// <param name="shadePerLevel">Where the light shading faces stands, as the shadows it would cast per level.</param>
        public WorldLook(WorldMaps maps, TerrainHeightField heights, OccluderField occluders, Vector2 shadowPerLevel, Vector2 shadePerLevel,
            Color awayTint, Color shadowTint, Vector2 origin = default)
        {
            Shader.SetGlobalVector(WorldOriginId, origin);
            _shadowMap = TerrainShadowBaker.Bake(heights, occluders, shadowPerLevel);
            _heightMap = heights.CreateTexture();
            _levelMap = LevelTexture(maps);
            _occluderMap = occluders.CreateTexture();

            var highest = Mathf.Max(heights.TopLevel, occluders.Highest);
            var reach = Mathf.Max(Mathf.Abs(shadowPerLevel.x), Mathf.Abs(shadowPerLevel.y));
            var step = reach > 0 ? 1f / (LowResCamera.PixelsPerUnit * reach) : 0;

            Shader.SetGlobalTexture(ShadowMapId, _shadowMap);
            Shader.SetGlobalTexture(LevelMapId, _levelMap);
            Shader.SetGlobalTexture(OccluderMapId, _occluderMap);
            Shader.SetGlobalTexture(HeightMapId, _heightMap);
            Shader.SetGlobalVector(ShadowMarchId, new Vector4(shadowPerLevel.x, shadowPerLevel.y, highest, step));
            Shader.SetGlobalVector(SunDirectionId, -new Vector3(shadePerLevel.x, shadePerLevel.y, 1).normalized);
            Shader.SetGlobalColor(AwayTintId, awayTint);
            Shader.SetGlobalColor(ShadowTintId, shadowTint);
        }

        public void Dispose()
        {
            // Outside play mode (the editor's island preview) only immediate destruction is allowed.
            foreach (var texture in new UnityEngine.Object[] { _shadowMap, _levelMap, _occluderMap, _heightMap })
                if (Application.isPlaying) UnityEngine.Object.Destroy(texture);
                else UnityEngine.Object.DestroyImmediate(texture);
        }

        /// <summary>Green value marking a sea tile in the level map, in place of its slope (World.hlsl reads it).</summary>
        private const byte SeaFlag = 255;

        /// <summary>One texel per tile holding its level (red) and slope (green), or <see cref="SeaFlag"/> for sea.</summary>
        private static Texture2D LevelTexture(WorldMaps maps)
        {
            var levels = new byte[maps.Levels.Length * 2];
            for (var i = 0; i < maps.Levels.Length; i++)
            {
                if (maps.Levels[i] is < 0 or > byte.MaxValue)
                    throw new InvalidOperationException($"Level {maps.Levels[i]} does not fit the level map.");
                levels[i * 2] = (byte)maps.Levels[i];
                levels[i * 2 + 1] = maps.Sea[i] ? SeaFlag : (byte)maps.Slopes[i];
            }

            var texture = new Texture2D(maps.Width, maps.Height, TextureFormat.RG16, false, true)
            {
                name = "Terrain levels",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixelData(levels, 0);
            texture.Apply(false, true);
            return texture;
        }
    }
}
