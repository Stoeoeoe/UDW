using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// The ground characters stand on in a generated location: the height field, raised in front of each ladder over
    /// a climbing zone <see cref="ClimbDepth"/> deep, so a character walking into the ladder rises up the cliff face
    /// and comes out on top of it. A ladder is given by the tile at its foot, south of a cliff one level high. With cliff
    /// meshes, the ground under their leaning walls counts as the cliff's top (<see cref="CliffMeshBuilder.Aprons"/>).
    /// </summary>
    public sealed class TerrainGround : IGroundHeight
    {
        /// <summary>
        /// Tiles of ground in front of a ladder over which a character climbs one level. It is shallower than the gap a
        /// character's collider keeps from a cliff, so walking along the foot of a cliff never enters it.
        /// </summary>
        public const float ClimbDepth = 0.5f;

        private readonly TerrainHeightField _heights;
        internal TerrainHeightField Heights => _heights;
        private readonly IReadOnlyList<Vector2Int> _ladders;
        private readonly float[] _aprons;

        /// <param name="aprons">Heights per texel of the height field that the ground rises to, if any.</param>
        public TerrainGround(TerrainHeightField heights, IReadOnlyList<Vector2Int> ladders, float[] aprons = null)
        {
            if (aprons != null && aprons.Length != heights.Heights.Length)
                throw new System.ArgumentException("The aprons must cover the height field.", nameof(aprons));
            _heights = heights;
            _ladders = ladders;
            _aprons = aprons;
        }

        public float GroundHeight(Vector2 mapPosition)
        {
            if (!TryClimbZone(mapPosition, out var ladder)) return Mathf.Max(_heights.GroundHeight(mapPosition), Apron(mapPosition));
            var top = ladder.y + 1;
            var foot = _heights.GroundHeight(new Vector2(ladder.x + 0.5f, ladder.y + 0.5f));
            return foot + (mapPosition.y - (top - ClimbDepth)) / ClimbDepth;
        }

        private float Apron(Vector2 mapPosition)
        {
            if (_aprons == null) return float.NegativeInfinity;
            var texel = Vector2Int.FloorToInt(mapPosition * TerrainHeightField.TexelsPerTile);
            if (texel.x < 0 || texel.y < 0 || texel.x >= _heights.Width || texel.y >= _heights.Height) return float.NegativeInfinity;
            return _aprons[texel.y * _heights.Width + texel.x];
        }

        /// <summary>The ladder whose climbing zone holds the position.</summary>
        public bool TryClimbZone(Vector2 mapPosition, out Vector2Int ladder) =>
            TryLadder(mapPosition, ClimbDepth, 0, out ladder);

        /// <summary>The ladder whose column holds the position, from <paramref name="below"/> tiles under its face to
        /// <paramref name="above"/> tiles over it.</summary>
        public bool TryLadder(Vector2 mapPosition, float below, float above, out Vector2Int ladder)
        {
            foreach (var candidate in _ladders)
            {
                var top = candidate.y + 1;
                if (mapPosition.x < candidate.x || mapPosition.x >= candidate.x + 1) continue;
                if (mapPosition.y < top - below || mapPosition.y >= top + above) continue;
                ladder = candidate;
                return true;
            }

            ladder = default;
            return false;
        }
    }
}
