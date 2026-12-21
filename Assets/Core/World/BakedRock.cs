using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// A map's rock as Vulcanus baked it: the prefab's mesh draws it, in the map's space from its south-west corner, and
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

        internal void Configure(string id, Vector2Int corner, int width, float[] tops)
        {
            mapId = id;
            heightsCorner = corner;
            heightsWidth = width;
            heights = tops;
        }
    }
}
