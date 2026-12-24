using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// A map's cliffs as Vulcanus baked them: the prefab's meshes draw their painted faces, in the map's space from its
    /// south-west corner, and this holds the lines the cliffs run along and the ground of each tile they cut. Levels are
    /// the world's (<see cref="MapTerrain.GroundRise"/> above the authored ones).
    /// </summary>
    public sealed class BakedCliffs : MonoBehaviour
    {
        /// <summary>Pixels of ground along each side of a tile.</summary>
        public const int TexelsPerTile = LowResCamera.PixelsPerUnit;

        /// <summary>A line along the cliffs, the higher ground on its left; a closed line ends where it starts.</summary>
        [Serializable]
        public struct Line
        {
            /// <summary>Whether it is the sloping side wall of a ramp.</summary>
            public bool ramp;
            /// <summary>East and north in tiles from the map's south-west corner, the level above and the level below.</summary>
            public Vector4[] points;
            /// <summary>Outward horizontal facing `(nx, ny)` at each point of <see cref="points"/>.</summary>
            public Vector2[] normals;
            /// <summary>Whether segment <c>i -&gt; i + 1</c> is marked as a brushable pull-up ledge.</summary>
            public bool[] ledges;
        }

        [SerializeField] private string mapId;
        [SerializeField] private Vector2Int[] cutTiles = Array.Empty<Vector2Int>();
        [Tooltip("The level at each pixel of each cut tile, rows from the south, tile after tile.")]
        [SerializeField] private byte[] cutLevels = Array.Empty<byte>();
        [SerializeField] private Line[] lines = Array.Empty<Line>();

        public string MapId => mapId;

        /// <summary>The tiles a line runs through, whose ground is not all at the tile's level.</summary>
        public IReadOnlyList<Vector2Int> CutTiles => cutTiles;

        public IReadOnlyList<Line> Lines => lines;

        private HashSet<Vector2Int> _cut;

        /// <summary>Whether a line runs through the tile.</summary>
        public bool Cuts(Vector2Int tile) => (_cut ??= new HashSet<Vector2Int>(cutTiles)).Contains(tile);

        /// <summary>The level at a pixel of the cut tile at <paramref name="index"/> of <see cref="CutTiles"/>.</summary>
        public int LevelAt(int index, int x, int y) => cutLevels[(index * TexelsPerTile + y) * TexelsPerTile + x];

        internal void Configure(string id, Vector2Int[] tiles, byte[] levels, Line[] cliffLines)
        {
            if (levels.Length != tiles.Length * TexelsPerTile * TexelsPerTile)
                throw new ArgumentException("Each cut tile needs a level per pixel.", nameof(levels));
            mapId = id;
            cutTiles = tiles;
            _cut = null;
            cutLevels = levels;
            lines = cliffLines;
        }
    }
}
