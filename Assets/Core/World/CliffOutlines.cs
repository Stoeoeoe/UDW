using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>One cliff line: the outline where the ground drops from <see cref="Level"/> to below it, in texels.</summary>
    public sealed class CliffCurve
    {
        public int Level { get; }

        /// <summary>Points in texels from the maps' south-west corner, with the higher ground on the left.</summary>
        public IReadOnlyList<Vector2> Points { get; }

        /// <summary>Whether the last point joins back to the first.</summary>
        public bool Closed { get; }

        public CliffCurve(int level, IReadOnlyList<Vector2> points, bool closed)
        {
            Level = level;
            Points = points;
            Closed = closed;
        }
    }

    /// <summary>
    /// Traces the terrain's cliffs from its height field as smooth curves. Proof of concept: every level's outline is
    /// followed along the texel borders, then straightened (stair steps become diagonals), made of runs at slopes pixel
    /// art draws cleanly, and its corners rounded.
    /// Beside ramps, the walls taper with the ramp; across a ramp's surface there is none.
    /// </summary>
    public static class CliffOutlines
    {
        /// <summary>How far, in texels, a straightened outline may stray from the texel borders.</summary>
        private const float Tolerance = 2f;

        /// <summary>Texels along each side a rounded corner starts at most.</summary>
        private const float CornerCut = 2;

        private const int SmoothingPasses = 3;

        /// <summary>Turns below this many degrees, such as between two neighbouring clean slopes, are left sharp.</summary>
        private const float CornerAngle = 25;

        /// <summary>
        /// The directions pixel art draws as even steps: straight, and rising 1 in 3, 1 in 2, 1 in 1, 2 in 1 and 3 in 1, all
        /// round, in degrees from east.
        /// </summary>
        private static readonly float[] CleanAngles = BuildCleanAngles();

        private static float[] BuildCleanAngles()
        {
            var octant = new[] { 0f, 1 / 3f, 0.5f, 1, 2, 3 };
            var angles = new List<float>();
            for (var quadrant = 0; quadrant < 4; quadrant++)
                foreach (var slope in octant)
                    angles.Add(quadrant * 90 + Mathf.Atan(slope) * Mathf.Rad2Deg);
            angles.Add(360);
            return angles.ToArray();
        }

        /// <param name="lowestLevel">The lowest level whose drops become cliffs; on an island 2, as the beach meets the sea without one.</param>
        public static List<CliffCurve> Trace(TerrainHeightField heights, WorldMaps maps, int lowestLevel)
        {
            var curves = new List<CliffCurve>();
            for (var level = lowestLevel; level <= heights.TopLevel; level++)
            foreach (var (points, closed) in Chains(heights, maps, level))
            {
                var smooth = Smooth(SnapToCleanSlopes(Simplify(points, closed), closed), closed);
                if (smooth.Count >= 2) curves.Add(new CliffCurve(level, smooth, closed));
            }

            return curves;
        }

        /// <summary>The least height, in levels, a wall needs on a texel border to be drawn (about two texels).</summary>
        private const float LeastWall = 0.1f;

        /// <summary>
        /// The texel borders where the ground drops through part of the band from one level below this one up to it, joined
        /// into chains with the higher ground on the left. Beside a ramp, the drop shrinks as the ramp climbs, so the wall
        /// along it tapers; across a ramp's own surface (both texels on ramps) there is none.
        /// </summary>
        private static List<(List<Vector2> Points, bool Closed)> Chains(TerrainHeightField heights, WorldMaps maps, int level)
        {
            int width = heights.Width, height = heights.Height;
            float HeightAt(int x, int y) => heights.Heights[y * width + x];
            bool OnRamp(int x, int y) => maps.SlopeAt(x / TerrainHeightField.TexelsPerTile, y / TerrainHeightField.TexelsPerTile) != TileSlope.Flat;
            // Whether the border between two texels has a wall within this level's band.
            bool Wall(int ax, int ay, int bx, int by)
            {
                if (OnRamp(ax, ay) && OnRamp(bx, by)) return false;
                float a = HeightAt(ax, ay), b = HeightAt(bx, by);
                return Mathf.Min(Mathf.Max(a, b), level) - Mathf.Max(Mathf.Min(a, b), level - 1) > LeastWall;
            }

            var edges = new List<(Vector2Int From, Vector2Int To)>();
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                // The border with the texel to the west, then with the one to the south.
                if (x > 0 && Wall(x - 1, y, x, y))
                    edges.Add(HeightAt(x - 1, y) > HeightAt(x, y) ? (new Vector2Int(x, y), new Vector2Int(x, y + 1)) : (new Vector2Int(x, y + 1), new Vector2Int(x, y)));
                if (y > 0 && Wall(x, y - 1, x, y))
                    edges.Add(HeightAt(x, y) > HeightAt(x, y - 1) ? (new Vector2Int(x, y), new Vector2Int(x + 1, y)) : (new Vector2Int(x + 1, y), new Vector2Int(x, y)));
            }

            var outgoing = new Dictionary<Vector2Int, List<int>>();
            var incoming = new HashSet<Vector2Int>();
            for (var i = 0; i < edges.Count; i++)
            {
                if (!outgoing.TryGetValue(edges[i].From, out var list)) outgoing[edges[i].From] = list = new List<int>();
                list.Add(i);
                incoming.Add(edges[i].To);
            }

            var used = new bool[edges.Count];
            var chains = new List<(List<Vector2>, bool)>();
            // Open chains first, from the ends where an outline leaves a ramp or the map, then the closed loops.
            for (var i = 0; i < edges.Count; i++)
                if (!used[i] && !incoming.Contains(edges[i].From)) chains.Add(Follow(i));
            for (var i = 0; i < edges.Count; i++)
                if (!used[i]) chains.Add(Follow(i));
            return chains;

            (List<Vector2>, bool) Follow(int first)
            {
                var points = new List<Vector2> { edges[first].From };
                var current = first;
                while (true)
                {
                    used[current] = true;
                    var (from, to) = edges[current];
                    points.Add(to);
                    if (!outgoing.TryGetValue(to, out var next)) break;
                    // Where two outlines touch at a corner, turn left, keeping the higher ground of each apart.
                    var direction = to - from;
                    var chosen = -1;
                    foreach (var candidate in next)
                    {
                        if (used[candidate]) continue;
                        var turn = edges[candidate].To - edges[candidate].From;
                        if (chosen < 0 || direction.x * turn.y - direction.y * turn.x > 0) chosen = candidate;
                    }

                    if (chosen < 0) break;
                    current = chosen;
                }

                var closed = points.Count > 2 && points[^1] == points[0];
                if (closed) points.RemoveAt(points.Count - 1);
                return (points, closed);
            }
        }

        /// <summary>Drops points until the outline strays at most <see cref="Tolerance"/> from them (Douglas-Peucker).</summary>
        private static List<Vector2> Simplify(List<Vector2> points, bool closed)
        {
            if (closed) points = new List<Vector2>(points) { points[0] };
            var keep = new bool[points.Count];
            keep[0] = keep[^1] = true;
            var stack = new Stack<(int, int)>();
            stack.Push((0, points.Count - 1));
            while (stack.Count > 0)
            {
                var (start, end) = stack.Pop();
                var farthest = -1;
                var distance = Tolerance;
                for (var i = start + 1; i < end; i++)
                {
                    var d = DistanceToSegment(points[i], points[start], points[end]);
                    if (d > distance) (distance, farthest) = (d, i);
                }

                if (farthest < 0) continue;
                keep[farthest] = true;
                stack.Push((start, farthest));
                stack.Push((farthest, end));
            }

            var kept = new List<Vector2>();
            for (var i = 0; i < points.Count; i++)
                if (keep[i]) kept.Add(points[i]);
            if (closed) kept.RemoveAt(kept.Count - 1);
            return kept;
        }

        /// <summary>
        /// Replaces each segment by runs in the clean directions on either side of it, which meet its end exactly, so the
        /// outline keeps its place: two runs, or, where their corner would stray more than <see cref="Tolerance"/> from
        /// the segment, those of each half.
        /// </summary>
        private static List<Vector2> SnapToCleanSlopes(List<Vector2> points, bool closed)
        {
            var snapped = new List<Vector2>();
            var segments = closed ? points.Count : points.Count - 1;
            for (var i = 0; i < segments; i++) Snap(points[i], points[(i + 1) % points.Count]);
            if (!closed) snapped.Add(points[^1]);
            return snapped;

            // Adds the start of the segment and the corners of its runs.
            void Snap(Vector2 start, Vector2 end)
            {
                var run = end - start;
                var angle = Mathf.Repeat(Mathf.Atan2(run.y, run.x) * Mathf.Rad2Deg, 360);
                var k = 0;
                while (CleanAngles[k + 1] <= angle) k++;
                float below = CleanAngles[k], above = CleanAngles[k + 1];
                if (angle - below < 0.5f || above - angle < 0.5f)
                {
                    snapped.Add(start);
                    return;
                }

                // run = first * d1 + second * d2, both non-negative as the run lies between the two directions.
                Vector2 d1 = Direction(below), d2 = Direction(above);
                var determinant = d1.x * d2.y - d1.y * d2.x;
                var corner = start + d1 * ((run.x * d2.y - run.y * d2.x) / determinant);
                if (DistanceToSegment(corner, start, end) > Tolerance && run.sqrMagnitude > 4)
                {
                    var middle = (start + end) * 0.5f;
                    Snap(start, middle);
                    Snap(middle, end);
                    return;
                }

                snapped.Add(start);
                snapped.Add(corner);
            }

            static Vector2 Direction(float degrees) =>
                new(Mathf.Cos(degrees * Mathf.Deg2Rad), Mathf.Sin(degrees * Mathf.Deg2Rad));
        }

        /// <summary>
        /// Rounds corners by cutting them off repeatedly, at most <see cref="CornerCut"/> texels along each side. Turns
        /// gentler than <see cref="CornerAngle"/> stay, so runs at clean slopes stay straight.
        /// </summary>
        private static List<Vector2> Smooth(List<Vector2> points, bool closed)
        {
            for (var pass = 0; pass < SmoothingPasses && points.Count >= 3; pass++)
            {
                var smoothed = new List<Vector2>();
                var count = points.Count;
                for (var i = 0; i < count; i++)
                {
                    // An open outline keeps its ends where they are.
                    if (!closed && (i == 0 || i == count - 1))
                    {
                        smoothed.Add(points[i]);
                        continue;
                    }

                    Vector2 previous = points[(i - 1 + count) % count], point = points[i], next = points[(i + 1) % count];
                    Vector2 inbound = point - previous, outbound = next - point;
                    if (Vector2.Angle(inbound, outbound) < CornerAngle)
                    {
                        smoothed.Add(point);
                        continue;
                    }

                    smoothed.Add(point - inbound.normalized * Mathf.Min(CornerCut, inbound.magnitude * 0.25f));
                    smoothed.Add(point + outbound.normalized * Mathf.Min(CornerCut, outbound.magnitude * 0.25f));
                }

                points = smoothed;
            }

            return points;
        }

        private static float DistanceToSegment(Vector2 point, Vector2 a, Vector2 b)
        {
            var ab = b - a;
            var t = ab.sqrMagnitude > 0 ? Mathf.Clamp01(Vector2.Dot(point - a, ab) / ab.sqrMagnitude) : 0;
            return Vector2.Distance(point, a + ab * t);
        }
    }
}
