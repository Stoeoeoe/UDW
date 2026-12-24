using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// The ground characters stand on in a generated location: the height field, raised in front of each ladder over
    /// a climbing zone <see cref="ClimbDepth"/> deep, so a character walking into the ladder rises up the cliff face
    /// and comes out on top of it. A ladder is given by the tile at its foot, south of a cliff one level high.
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
        private readonly IReadOnlyList<BakedCliffs.Line> _cliffLines;

        public IReadOnlyList<BakedCliffs.Line> CliffLines => _cliffLines;

        public TerrainGround(TerrainHeightField heights, IReadOnlyList<Vector2Int> ladders,
            IReadOnlyList<BakedCliffs.Line> cliffLines = null)
        {
            _heights = heights;
            _ladders = ladders;
            _cliffLines = cliffLines ?? System.Array.Empty<BakedCliffs.Line>();
        }

        public float GroundHeight(Vector2 mapPosition)
        {
            if (!TryClimbZone(mapPosition, out var ladder)) return _heights.GroundHeight(mapPosition);
            var top = ladder.y + 1;
            var foot = _heights.GroundHeight(new Vector2(ladder.x + 0.5f, ladder.y + 0.5f));
            return foot + (mapPosition.y - (top - ClimbDepth)) / ClimbDepth;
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
