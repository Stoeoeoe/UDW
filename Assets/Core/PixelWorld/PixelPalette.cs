using System;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// Color ramps from a palette image: one ramp per row from the top, shades from dark (left) to light (right).
    /// Textures store a ramp and shade per texel instead of a color, so lighting moves whole shades along a ramp.
    /// </summary>
    public sealed class PixelPalette
    {
        public const int MaxShades = 8;

        public Texture2D Texture { get; }
        public int Ramps { get; }
        public int Shades { get; }

        private readonly Color32[] _colors;

        public PixelPalette(Texture2D texture)
        {
            if (!texture || !texture.isReadable)
                throw new ArgumentException("The palette needs a readable texture.", nameof(texture));
            if (texture.width < 2 || texture.width > MaxShades || texture.height < 1)
                throw new ArgumentException($"Palette '{texture.name}' must hold 2-{MaxShades} shades per ramp row.", nameof(texture));
            Texture = texture;
            Ramps = texture.height;
            Shades = texture.width;
            _colors = texture.GetPixels32();
        }

        public Color32 Color(int ramp, int shade) => _colors[(Ramps - 1 - ramp) * Shades + shade];

        /// <summary>The ramp and shade closest to a color. Art drawn in palette colors maps exactly.</summary>
        public (byte ramp, byte shade) Nearest(Color32 color)
        {
            var best = (ramp: (byte)0, shade: (byte)0);
            var bestDistance = int.MaxValue;
            for (var ramp = 0; ramp < Ramps; ramp++)
            for (var shade = 0; shade < Shades; shade++)
            {
                var candidate = Color(ramp, shade);
                int r = color.r - candidate.r, g = color.g - candidate.g, b = color.b - candidate.b;
                var distance = r * r + g * g + b * b;
                if (distance >= bestDistance) continue;
                bestDistance = distance;
                best = ((byte)ramp, (byte)shade);
            }

            return best;
        }
    }
}
