using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.World
{
    /// <summary>
    /// Physical terrain that meets the same unshifted cliff faces used for rendering. Every cliff curve gets its wall, and
    /// the ground beside a wall lies at that curve's levels, so no ledge sticks out of a wall and no gap opens before it.
    /// </summary>
    internal static class CliffCollision
    {
        private const float Cell = 1f / TerrainHeightField.TexelsPerTile;
        private const float Epsilon = 0.00001f;

        /// <summary>
        /// How far from a curve, in tiles, its outline can disagree with the height field: the straightening (up to about
        /// five texels) and a wall's lean at its foot (up to six). Farther away the height field is right.
        /// </summary>
        private const float Reach = 8 * Cell;

        private readonly struct Edge
        {
            public readonly Vector2 A, B;

            /// <summary>The curve the edge belongs to, or -1 for a border between texels of different heights.</summary>
            public readonly int Curve;

            /// <summary>Whether the edge runs along the wall's top rather than its foot.</summary>
            public readonly bool Lip;

            /// <summary>Whether the curve's higher ground lies east of the edge, and north of it.</summary>
            public readonly bool HighEast, HighNorth;

            public Edge(Vector2 from, Vector2 to, int curve, bool lip)
            {
                (A, B) = from.y <= to.y ? (from, to) : (to, from);
                Curve = curve;
                Lip = lip;
                // The higher ground lies on the left of a curve's direction.
                HighEast = to.y < from.y;
                HighNorth = to.x > from.x;
            }

            public float XAt(float y) => Mathf.LerpUnclamped(A.x, B.x, (y - A.y) / (B.y - A.y));
        }

        internal static Mesh Build(TerrainHeightField heights, WorldMaps maps, IReadOnlyList<CliffCurve> curves,
            CliffDefinition definition)
        {
            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            var contours = new List<Edge>();
            for (var c = 0; c < curves.Count; c++)
            {
                var curve = curves[c];
                var wall = CliffMeshBuilder.ResolveWall(curve, heights, definition);
                var segments = curve.Closed ? wall.Length : wall.Length - 1;
                for (var i = 0; i < segments; i++)
                {
                    var a = wall[i];
                    var b = wall[(i + 1) % wall.Length];
                    contours.Add(new Edge(a.Lip, b.Lip, c, true));
                    contours.Add(new Edge(a.Foot, b.Foot, c, false));
                    Quad(Point(a.Foot, a.Bottom), Point(a.Lip, a.Top), Point(b.Lip, b.Top), Point(b.Foot, b.Bottom));
                }
            }

            var rowEdges = new List<Edge>();
            var nearby = new List<Edge>();
            var slices = new List<Edge>();
            var cuts = new List<float>();
            var nearCurves = new HashSet<int>();
            for (int y = 0; y < heights.Height; y++)
            {
                float bottom = y * Cell, top = (y + 1) * Cell;
                int tileY = Mathf.FloorToInt(bottom);
                rowEdges.Clear();
                nearby.Clear();
                cuts.Clear();
                cuts.Add(bottom);
                cuts.Add(top);
                nearCurves.Clear();
                foreach (var edge in contours)
                {
                    if (edge.B.y >= bottom - Reach && edge.A.y <= top + Reach)
                    {
                        nearby.Add(edge);
                        nearCurves.Add(edge.Curve);
                    }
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
                    if (a.Curve < 0 && b.Curve < 0) continue;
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
                        float level = 0;
                        if (!ramp && !TryFloor(center, out level)) continue;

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

                // The level of flat ground at a point, or false between a wall's top and its foot, where the wall itself
                // carries the character. Near a curve the ground lies at its top inside the lip and at its foot outside,
                // whatever the texels say; the highest top and the lowest foot win where curves stack.
                bool TryFloor(Vector2 point, out float floor)
                {
                    floor = HeightAt(Mathf.Clamp(Mathf.FloorToInt(point.x / Cell), 0, heights.Width - 1));
                    var highest = float.NegativeInfinity;
                    foreach (var curve in nearCurves)
                    {
                        var insideLip = Inside(point, curve, true);
                        var insideFoot = Inside(point, curve, false);
                        if (insideFoot == true && insideLip != true) return false;
                        if (insideLip == true) highest = Mathf.Max(highest, curves[curve].Level);
                        if (insideFoot == false) floor = Mathf.Min(floor, curves[curve].Level - 1);
                    }
                    floor = Mathf.Max(floor, highest);
                    return true;
                }

                // Which side of a curve's lip or foot a point lies on, from its nearest crossing along the row, else
                // along the column; null where neither lies within reach.
                bool? Inside(Vector2 point, int curve, bool lip)
                {
                    var nearest = Reach;
                    bool? side = null;
                    foreach (var edge in slices)
                    {
                        if (edge.Curve != curve || edge.Lip != lip) continue;
                        float x = edge.XAt(point.y), distance = Mathf.Abs(x - point.x);
                        if (distance < nearest) (nearest, side) = (distance, x <= point.x ? edge.HighEast : !edge.HighEast);
                    }
                    if (side != null) return side;

                    foreach (var edge in nearby)
                    {
                        if (edge.Curve != curve || edge.Lip != lip) continue;
                        float minX = Mathf.Min(edge.A.x, edge.B.x), maxX = Mathf.Max(edge.A.x, edge.B.x);
                        if (point.x < minX || point.x >= maxX || maxX - minX < Epsilon) continue;
                        float atY = Mathf.Lerp(edge.A.y, edge.B.y, (point.x - edge.A.x) / (edge.B.x - edge.A.x));
                        float distance = Mathf.Abs(atY - point.y);
                        if (distance < nearest) (nearest, side) = (distance, atY <= point.y ? edge.HighNorth : !edge.HighNorth);
                    }
                    return side;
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

        private static Edge Border(float x, float bottom, float top) => new(new Vector2(x, bottom), new Vector2(x, top), -1, false);

        private static Vector3 Point(Vector2 point, float height) => new(point.x, point.y, -height);
    }
}
