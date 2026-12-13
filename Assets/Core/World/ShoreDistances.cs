using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// How far each texel of a world's water lies from land, in logical pixels (texels) between texel centres, so the
    /// first water texel beside land is 1 away. Land is any texel of the height field at the sea level or above, so a shelf
    /// under the water counts as water; outside the
    /// maps is open water. Distances are capped at a range, which reads as open sea. The sea shader reads them per texel.
    /// </summary>
    public static class ShoreDistances
    {
        /// <param name="heights">The terrain; texels below the sea level are water.</param>
        /// <param name="range">The largest distance kept, in pixels.</param>
        /// <returns>One float per texel, row-major from the south-west corner.</returns>
        public static float[] Measure(TerrainHeightField heights, float range)
            => Measure(heights, range, toOcean: false);

        /// <summary>Inland distance to the nearest sea texel, in pixels, capped at the audible range.</summary>
        internal static float[] MeasureInland(TerrainHeightField heights, float range)
            => Measure(heights, range, toOcean: true);

        private static float[] Measure(TerrainHeightField heights, float range, bool toOcean)
        {
            if (!(range > 0)) throw new ArgumentOutOfRangeException(nameof(range), "The shore range must be positive.");
            int width = heights.Width, height = heights.Height;
            var squared = new float[width * height];
            for (var i = 0; i < squared.Length; i++)
            {
                var isOcean = heights.Heights[i] < Scenery.SeaLevel;
                squared[i] = isOcean == toOcean ? 0 : float.PositiveInfinity;
            }

            // Exact Euclidean distances: squared distances along each column, then along each row of those.
            var line = new float[Math.Max(width, height)];
            var result = new float[line.Length];
            var sites = new int[line.Length];
            var bounds = new float[line.Length + 1];
            for (var x = 0; x < width; x++)
            {
                for (var y = 0; y < height; y++) line[y] = squared[y * width + x];
                Transform(line, height, result, sites, bounds);
                for (var y = 0; y < height; y++) squared[y * width + x] = result[y];
            }

            for (var y = 0; y < height; y++)
            {
                Array.Copy(squared, y * width, line, 0, width);
                Transform(line, width, result, sites, bounds);
                Array.Copy(result, 0, squared, y * width, width);
            }

            for (var i = 0; i < squared.Length; i++) squared[i] = Mathf.Min(range, Mathf.Sqrt(squared[i]));
            return squared;
        }

        /// <summary>One distance per world texel. The surf also samples between centres along the incoming swell.</summary>
        public static Texture2D CreateTexture(TerrainHeightField heights, float range)
        {
            var texture = new Texture2D(heights.Width, heights.Height, TextureFormat.RFloat, false, true)
            {
                name = "Shore distances",
                filterMode = FilterMode.Bilinear,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixelData(Measure(heights, range), 0);
            texture.Apply(false, true);
            return texture;
        }

        // The lower envelope of parabolas rooted at the finite samples (Felzenszwalb and Huttenlocher's distance transform).
        // A line without finite samples stays infinite.
        private static void Transform(float[] input, int count, float[] output, int[] sites, float[] bounds)
        {
            var k = -1;
            for (var q = 0; q < count; q++)
            {
                if (float.IsPositiveInfinity(input[q])) continue;
                var start = float.NegativeInfinity;
                while (k >= 0)
                {
                    var p = sites[k];
                    start = (input[q] + q * q - (input[p] + p * p)) / (2f * (q - p));
                    if (start > bounds[k]) break;
                    k--;
                }

                k++;
                sites[k] = q;
                bounds[k] = k == 0 ? float.NegativeInfinity : start;
                bounds[k + 1] = float.PositiveInfinity;
            }

            if (k < 0)
            {
                Array.Fill(output, float.PositiveInfinity, 0, count);
                return;
            }

            var j = 0;
            for (var q = 0; q < count; q++)
            {
                while (bounds[j + 1] < q) j++;
                var site = sites[j];
                output[q] = (q - site) * (q - site) + input[site];
            }
        }
    }
}
