using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// A map's rock as Vulcanus baked it: the prefab's meshes draw it, in the map's space from its south-west corner, and
    /// this holds the rock's top over each texel, for the shadows it casts.
    /// </summary>
    public sealed class BakedRock : MonoBehaviour
    {
        public const int TexelsPerTile = LowResCamera.PixelsPerUnit;

        [SerializeField] private string mapId;
        [Tooltip("The south-west texel of the heights, from the map's south-west corner.")]
        [SerializeField] private Vector2Int heightsCorner;
        [SerializeField] private int heightsWidth;
        [Tooltip("The rock's top in levels from level 0, rows from the south; zero where no rock is.")]
        [SerializeField] private float[] heights = Array.Empty<float>();

        public string MapId => mapId;
        public Vector2Int HeightsCorner => heightsCorner;
        public int HeightsWidth => heightsWidth;
        public IReadOnlyList<float> Heights => heights;

        /// <summary>Whether rock stands over the texel, counted from the map's south-west corner.</summary>
        public bool Covers(Vector2Int texel)
        {
            var local = texel - heightsCorner;
            return local.x >= 0 && local.y >= 0 && local.x < heightsWidth && local.y < heights.Length / heightsWidth
                && heights[local.y * heightsWidth + local.x] > 0;
        }

        /// <summary>The tiles whose centre is rock, which nothing walks onto.</summary>
        public IEnumerable<Vector2Int> BlockedTiles()
        {
            int rows = heights.Length / heightsWidth;
            var from = new Vector2Int(heightsCorner.x / TexelsPerTile, heightsCorner.y / TexelsPerTile);
            var to = new Vector2Int((heightsCorner.x + heightsWidth) / TexelsPerTile, (heightsCorner.y + rows) / TexelsPerTile);
            for (var y = from.y; y < to.y; y++)
            for (var x = from.x; x < to.x; x++)
            {
                var tile = new Vector2Int(x, y);
                if (Covers(tile * TexelsPerTile + Vector2Int.one * (TexelsPerTile / 2))) yield return tile;
            }
        }

        internal void Configure(string id, Vector2Int corner, int width, float[] tops)
        {
            mapId = id;
            heightsCorner = corner;
            heightsWidth = width;
            heights = tops;
        }
    }
}
