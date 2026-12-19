using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// What a building baked in Vulcanus stands on, in tiles from its origin (the massing blocks' south-west corner on
    /// the ground), y north: the tiles of its footprint, its entrance tile, and what stands over the footprint, one
    /// bottom and top height per world texel. Roofs over their own walls stand from the ground; eaves jutting out are
    /// thin sheets.
    /// </summary>
    public sealed class BakedBuilding : MonoBehaviour
    {
        public const int TexelsPerTile = LowResCamera.PixelsPerUnit;

        [SerializeField] private string buildingId;
        [Tooltip("Footprint rows north of the origin; the footprint's north-west tile lies at (0, northRows - 1).")]
        [SerializeField] private int northRows;
        [SerializeField] private Vector2Int[] footprint = Array.Empty<Vector2Int>();
        [SerializeField] private Vector2Int entrance;
        [Tooltip("The south-west texel of the heights, from the origin.")]
        [SerializeField] private Vector2Int heightsCorner;
        [SerializeField] private int heightsWidth;
        [Tooltip("Top heights in levels above the ground, rows from the south; zero where nothing stands.")]
        [SerializeField] private float[] heights = Array.Empty<float>();
        [Tooltip("Bottom heights in levels above the ground, rows from the south.")]
        [SerializeField] private float[] bottoms = Array.Empty<float>();

        public string BuildingId => buildingId;
        public int NorthRows => northRows;
        public IReadOnlyList<Vector2Int> Footprint => footprint;
        public Vector2Int Entrance => entrance;
        public Vector2Int HeightsCorner => heightsCorner;
        public int HeightsWidth => heightsWidth;
        public IReadOnlyList<float> Heights => heights;
        public IReadOnlyList<float> Bottoms => bottoms;

        internal void Configure(string id, int north, Vector2Int[] tiles, Vector2Int door, Vector2Int corner, int width,
            float[] tops, float[] lows)
        {
            buildingId = id;
            northRows = north;
            footprint = tiles;
            entrance = door;
            heightsCorner = corner;
            heightsWidth = width;
            heights = tops;
            bottoms = lows;
        }
    }
}
