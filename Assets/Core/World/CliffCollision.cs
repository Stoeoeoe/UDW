using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.World
{
    /// <summary>
    /// Physical terrain that meets the painted cliffs: a wall stands on every cliff line, and the ground ends along the
    /// same line, at the line's upper level on one side and its lower level on the other.
    /// </summary>
    internal static class CliffCollision
    {
        private const float Cell = 1f / TerrainHeightField.TexelsPerTile;
        private const float Epsilon = 0.00001f;

        /// <summary>
        /// How far from a line, in tiles, the height field, which has one level per texel, can disagree with it. Farther
        /// away the height field is right.
        /// </summary>
        private const float Reach = 2 * Cell;

        private readonly struct Edge
        {
            public readonly Vector2 A, B;

            /// <summary>Whether the edge is part of a cliff line rather than a border between texels of different heights.</summary>
            public readonly bool Line;

            /// <summary>Whether the line's higher ground lies east of the edge, and north of it.</summary>
            public readonly bool HighEast, HighNorth;

            /// <summary>The levels above (x) and below (y) the line at each end.</summary>
            private readonly Vector2 _levelsA, _levelsB;

            public Edge(Vector2 from, Vector2 to)
            {
                (A, B) = from.y <= to.y ? (from, to) : (to, from);
                Line = false;
                HighEast = HighNorth = false;
                _levelsA = _levelsB = default;
            }

            public Edge(Vector4 from, Vector4 to)
            {
                var (first, second) = from.y <= to.y ? (from, to) : (to, from);
                A = first;
                B = second;
                _levelsA = new Vector2(first.z, first.w);
                _levelsB = new Vector2(second.z, second.w);
                Line = true;
                // The higher ground lies on the left of a line's direction.
                HighEast = to.y < from.y;
                HighNorth = to.x > from.x;
            }

            public float XAt(float y) => Mathf.LerpUnclamped(A.x, B.x, (y - A.y) / (B.y - A.y));

            /// <summary>The level on one side of the line, a share of the way from <see cref="A"/> to <see cref="B"/>.</summary>
            public float Level(float share, bool high)
            {
                var levels = Vector2.Lerp(_levelsA, _levelsB, share);
                return high ? levels.x : levels.y;
            }
        }

        internal static Mesh Build(TerrainHeightField heights, WorldMaps maps, IReadOnlyList<BakedCliffs.Line> lines)
        {
            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            var contours = new List<Edge>();
            foreach (var line in lines)
                for (var i = 0; i + 1 < line.points.Length; i++)
                {
                    Vector4 a = line.points[i], b = line.points[i + 1];
                    if ((Vector2)a == (Vector2)b) continue;
                    contours.Add(new Edge(a, b));
                    // Where a ramp meets the ground its side wall has no height.
                    if (a.z > a.w || b.z > b.w) Quad(Point(a, a.w), Point(a, a.z), Point(b, b.z), Point(b, b.w));
                }

            var rowEdges = new List<Edge>();
            var nearby = new List<Edge>();
            var slices = new List<Edge>();
            var cuts = new List<float>();
            for (int y = 0; y < heights.Height; y++)
            {
                float bottom = y * Cell, top = (y + 1) * Cell;
                int tileY = Mathf.FloorToInt(bottom);
                rowEdges.Clear();
                nearby.Clear();
                cuts.Clear();
                cuts.Add(bottom);
                cuts.Add(top);
                foreach (var edge in contours)
                {
                    if (edge.B.y >= bottom - Reach && edge.A.y <= top + Reach) nearby.Add(edge);
                    if (edge.B.y <= bottom || edge.A.y >= top) continue;
                    Cut(edge.A.y);
                    Cut(edge.B.y);
                    if (edge.B.y > edge.A.y + Epsilon) rowEdges.Add(edge);
                }

                // Texel borders where the ground's height changes, and the borders of ramp tiles, whose planar surface
                // carries the character.
                rowEdges.Add(Border(0, bottom, top));
                for (int x = 1; x < heights.Width; x++)
                {
                    int tileX = x / TerrainHeightField.TexelsPerTile;
                    bool rampBorder = x % TerrainHeightField.TexelsPerTile == 0 &&
                        (maps.SlopeAt(tileX - 1, tileY) != TileSlope.Flat || maps.SlopeAt(tileX, tileY) != TileSlope.Flat);
                    if (HeightAt(x - 1) == HeightAt(x) && !rampBorder) continue;
                    rowEdges.Add(Border(x * Cell, bottom, top));
                }
                rowEdges.Add(Border(maps.Width, bottom, top));

                // An ordering change is a strip boundary. This includes a cliff sliding across a
                // texel or a ramp edge, so the adjacent trapezoids terminate on the same segment.
                for (int i = 0; i < rowEdges.Count; i++)
                for (int j = i + 1; j < rowEdges.Count; j++)
                {
                    var a = rowEdges[i];
                    var b = rowEdges[j];
                    if (!a.Line && !b.Line) continue;
                    float lo = Mathf.Max(bottom, Mathf.Max(a.A.y, b.A.y));
                    float hi = Mathf.Min(top, Mathf.Min(a.B.y, b.B.y));
                    if (hi <= lo + Epsilon) continue;
                    float d0 = a.XAt(lo) - b.XAt(lo), d1 = a.XAt(hi) - b.XAt(hi);
                    if (d0 * d1 < 0) Cut(Mathf.Lerp(lo, hi, d0 / (d0 - d1)));
                }

                cuts.Sort();
                float y0 = cuts[0];
                for (int k = 1; k < cuts.Count; k++)
                {
                    float y1 = cuts[k];
                    if (y1 < y0 + Epsilon) continue;
                    float middle = (y0 + y1) * 0.5f;
                    slices.Clear();
                    foreach (var edge in rowEdges)
                        if (middle > edge.A.y && middle < edge.B.y) slices.Add(edge);
                    slices.Sort((a, b) => a.XAt(middle).CompareTo(b.XAt(middle)));
                    for (int i = 0; i + 1 < slices.Count; i++)
                    {
                        var left = slices[i];
                        var right = slices[i + 1];
                        float x0 = left.XAt(middle), x1 = right.XAt(middle);
                        if (x1 <= x0 + Epsilon) continue;
                        var center = new Vector2((x0 + x1) * 0.5f, middle);
                        int tileX = Mathf.FloorToInt(center.x);
                        bool ramp = maps.SlopeAt(tileX, tileY) != TileSlope.Flat;
                        float level = ramp ? 0 : Floor(center);

                        Quad(Surface(left.XAt(y0), y0), Surface(left.XAt(y1), y1),
                            Surface(right.XAt(y1), y1), Surface(right.XAt(y0), y0));

                        Vector3 Surface(float x, float atY) => new(x, atY, ramp
                            ? -maps.HeightAt(tileX, tileY, new Vector2(x - tileX, atY - tileY)) : -level);
                    }
                    y0 = y1;
                }

                float HeightAt(int x) => heights.Heights[y * heights.Width + x];

                void Cut(float yCut)
                {
                    if (yCut > bottom && yCut < top) cuts.Add(yCut);
                }

                // The level of flat ground at a point. Near a line it is that of the side of the nearest line the point
                // lies on, whatever the texels say: found along the row, else along the column.
                float Floor(Vector2 point)
                {
                    var nearest = Reach;
                    var level = HeightAt(Mathf.Clamp(Mathf.FloorToInt(point.x / Cell), 0, heights.Width - 1));
                    var found = false;
                    foreach (var edge in slices)
                    {
                        if (!edge.Line) continue;
                        float x = edge.XAt(point.y), distance = Mathf.Abs(x - point.x);
                        if (distance >= nearest) continue;
                        nearest = distance;
                        level = edge.Level((point.y - edge.A.y) / (edge.B.y - edge.A.y),
                            x <= point.x ? edge.HighEast : !edge.HighEast);
                        found = true;
                    }
                    if (found) return level;

                    foreach (var edge in nearby)
                    {
                        float minX = Mathf.Min(edge.A.x, edge.B.x), maxX = Mathf.Max(edge.A.x, edge.B.x);
                        if (point.x < minX || point.x >= maxX || maxX - minX < Epsilon) continue;
                        float share = (point.x - edge.A.x) / (edge.B.x - edge.A.x);
                        float atY = Mathf.Lerp(edge.A.y, edge.B.y, share), distance = Mathf.Abs(atY - point.y);
                        if (distance >= nearest) continue;
                        nearest = distance;
                        level = edge.Level(share, atY <= point.y ? edge.HighNorth : !edge.HighNorth);
                    }
                    return level;
                }
            }

            var mesh = new Mesh { name = "Terrain collision", indexFormat = IndexFormat.UInt32 };
            mesh.SetVertices(vertices);
            mesh.SetTriangles(triangles, 0);
            mesh.RecalculateBounds();
            return mesh;

            void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d)
            {
                int start = vertices.Count;
                vertices.Add(a);
                vertices.Add(b);
                vertices.Add(c);
                vertices.Add(d);
                triangles.Add(start);
                triangles.Add(start + 1);
                triangles.Add(start + 2);
                triangles.Add(start);
                triangles.Add(start + 2);
                triangles.Add(start + 3);
            }
        }

        private static Edge Border(float x, float bottom, float top) => new(new Vector2(x, bottom), new Vector2(x, top));

        private static Vector3 Point(Vector2 point, float height) => new(point.x, point.y, -height);
    }
}
