using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// The sun, light steps and baked terrain shadows every pixel world shader draws with, published as shader globals.
    /// Light has three fixed steps: lit (texture color), turned away from the sun and in cast shadow, each a cool tint.
    /// </summary>
    public sealed class PixelWorldLook
    {
        private static readonly int ShadowMapId = Shader.PropertyToID("_PixelShadowMap");
        private static readonly int SunDirectionId = Shader.PropertyToID("_PixelSunDirection");
        private static readonly int AwayTintId = Shader.PropertyToID("_PixelAwayTint");
        private static readonly int ShadowTintId = Shader.PropertyToID("_PixelShadowTint");

        public PixelWorldLook(Texture2D shadowMap, Vector2 shadowPerLevel, Color awayTint, Color shadowTint)
        {
            Shader.SetGlobalTexture(ShadowMapId, shadowMap);
            Shader.SetGlobalVector(SunDirectionId, -new Vector3(shadowPerLevel.x, shadowPerLevel.y, 1).normalized);
            Shader.SetGlobalColor(AwayTintId, awayTint);
            Shader.SetGlobalColor(ShadowTintId, shadowTint);
        }
    }
}
