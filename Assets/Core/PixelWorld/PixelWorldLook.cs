using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// The palette, sun and baked terrain shadows every pixel world shader draws with, published as shader globals.
    /// Converts sprite sheets to palette index sheets once and owns them.
    /// </summary>
    public sealed class PixelWorldLook : IDisposable
    {
        private static readonly int PaletteId = Shader.PropertyToID("_PixelPalette");
        private static readonly int ShadowMapId = Shader.PropertyToID("_PixelShadowMap");
        private static readonly int SunDirectionId = Shader.PropertyToID("_PixelSunDirection");

        public PixelPalette Palette { get; }

        private readonly Dictionary<Texture2D, Texture2D> _indexSheets = new();

        public PixelWorldLook(PixelPalette palette, Texture2D shadowMap, Vector2 shadowPerLevel)
        {
            Palette = palette;
            Shader.SetGlobalTexture(PaletteId, palette.Texture);
            Shader.SetGlobalTexture(ShadowMapId, shadowMap);
            Shader.SetGlobalVector(SunDirectionId, -new Vector3(shadowPerLevel.x, shadowPerLevel.y, 1).normalized);
        }

        /// <summary>The sheet converted to ramp (green) and shade (red) of the nearest palette color, alpha kept.</summary>
        public Texture2D IndexSheet(Texture2D sheet)
        {
            if (_indexSheets.TryGetValue(sheet, out var index)) return index;
            if (!sheet.isReadable) throw new ArgumentException($"Sprite sheet '{sheet.name}' must be readable.", nameof(sheet));

            var colors = sheet.GetPixels32();
            var texels = new Color32[colors.Length];
            for (var i = 0; i < colors.Length; i++)
            {
                if (colors[i].a < 128) continue;
                var (ramp, shade) = Palette.Nearest(colors[i]);
                texels[i] = new Color32(shade, ramp, 0, 255);
            }

            index = new Texture2D(sheet.width, sheet.height, TextureFormat.RGBA32, false, true)
            {
                name = sheet.name + " index",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            index.SetPixels32(texels);
            index.Apply(false, true);
            _indexSheets.Add(sheet, index);
            return index;
        }

        public void Dispose()
        {
            foreach (var index in _indexSheets.Values) UnityEngine.Object.Destroy(index);
            _indexSheets.Clear();
        }
    }
}
