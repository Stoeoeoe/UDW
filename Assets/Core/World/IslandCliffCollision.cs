using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.World
{
    /// <summary>The island plateau and beach meet the same unshifted cliff faces used for rendering.</summary>
    internal static class IslandCliffCollision
    {
        private const float Cell = 1f / TerrainHeightField.TexelsPerTile;
        private const float Epsilon = 0.00001f;
        private const int Lip = 1;
        private const int Foot = 2;

        private readonly struct Edge
        {
            public readonly Vector2 A, B;
            public readonly int Boundary;

            public Edge(Vector2 a, Vector2 b, int boundary)
            {
                (A, B) = a.y <= b.y ? (a, b) : (b, a);
                Boundary = boundary;
            }

            public float XAt(float y) => Mathf.LerpUnclamped(A.x, B.x, (y - A.y) / (B.y - A.y));
        }

        internal static Mesh Build(string mapId, TerrainHeightField heights, WorldMaps maps,
            IReadOnlyList<CliffCurve> curves, CliffDefinition definition)
        {
            if (heights.TopLevel != 2 || curves.Count != 1 || curves[0].Level != 2)
                throw new InvalidOperationException($"Island '{mapId}' needs a single level-2 plateau for its physical cliff bake.");

            var curve = curves[0];
            var wall = CliffMeshBuilder.ResolveWall(curve, heights, definition).ToList();
            if (!curve.Closed)
            {
                // The traced cliff ends where its remaining rise is too small to draw. Carry that
                // last wedge to the actual top of the north ramp so the capsule has a closed seam.
                var first = RampJoin(wall[0]);
                var last = RampJoin(wall[^1]);
                if (!Mathf.Approximately(first.Lip.y, last.Lip.y))
                    throw new InvalidOperationException($"Island '{mapId}' has a cliff that ends on different ramp heights.");
                for (int x = Mathf.RoundToInt(Mathf.Min(first.Lip.x, last.Lip.x));
                    x < Mathf.RoundToInt(Mathf.Max(first.Lip.x, last.Lip.x)); x++)
                    if (maps.SlopeAt(x, Mathf.RoundToInt(first.Lip.y) - 1) != TileSlope.RisesNorthUpper)
                        throw new InvalidOperationException($"Island '{mapId}' has an open cliff outside its ramp.");
                wall.Insert(0, first);
                wall.Add(last);
            }

            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            var contours = new List<Edge>();
            for (int i = 0; i < wall.Count; i++)
            {
                var a = wall[i];
                var b = wall[(i + 1) % wall.Count];
                contours.Add(new Edge(a.Lip, b.Lip, Lip));
                contours.Add(new Edge(a.Foot, b.Foot, Foot));
                // Closing the contours across the ramp labels the planes only. There is no wall there.
                if (curve.Closed || i + 1 < wall.Count)
                    Quad(Point(a.Foot, a.Bottom), Point(a.Lip, a.Top), Point(b.Lip, b.Top), Point(b.Foot, b.Bottom));
            }

            var rowEdges = new List<Edge>();
            var slices = new List<Edge>();
            var cuts = new List<float>();
            for (int y = 0; y < heights.Height; y++)
            {
                float bottom = y * Cell, top = (y + 1) * Cell;
                int tileY = Mathf.FloorToInt(bottom);
                rowEdges.Clear();
                cuts.Clear();
                cuts.Add(bottom);
                cuts.Add(top);
                foreach (var edge in contours)
                {
                    if (edge.B.y <= bottom || edge.A.y >= top) continue;
                    Cut(edge.A.y);
                    Cut(edge.B.y);
                    if (edge.B.y > edge.A.y + Epsilon) rowEdges.Add(edge);
                }

                // Keep the sampled beach and shelf away from the cliff. Inside ramp tiles the
                // same planar surface that the ramp endpoints join carries the character.
                rowEdges.Add(new Edge(new Vector2(0, bottom), new Vector2(0, top), 0));
                for (int x = 1; x < heights.Width; x++)
                {
                    int tileX = x / TerrainHeightField.TexelsPerTile;
                    bool rampBorder = x % TerrainHeightField.TexelsPerTile == 0 &&
                        (maps.SlopeAt(tileX - 1, tileY) != TileSlope.Flat || maps.SlopeAt(tileX, tileY) != TileSlope.Flat);
                    if (LowerHeight(x - 1, y) == LowerHeight(x, y) && !rampBorder) continue;
                    rowEdges.Add(new Edge(new Vector2(x * Cell, bottom), new Vector2(x * Cell, top), 0));
                }
                rowEdges.Add(new Edge(new Vector2(maps.Width, bottom), new Vector2(maps.Width, top), 0));

                // An ordering change is a strip boundary. This includes a cliff sliding across a
                // texel or a ramp edge, so the adjacent trapezoids terminate on the same segment.
                for (int i = 0; i < rowEdges.Count; i++)
                for (int j = i + 1; j < rowEdges.Count; j++)
                {
                    var a = rowEdges[i];
                    var b = rowEdges[j];
                    if (a.Boundary == 0 && b.Boundary == 0) continue;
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
                    int inside = 0;
                    for (int i = 0; i + 1 < slices.Count; i++)
                    {
                        var left = slices[i];
                        var right = slices[i + 1];
                        inside ^= left.Boundary;
                        float x0 = left.XAt(middle), x1 = right.XAt(middle);
                        if (x1 <= x0 + Epsilon) continue;
                        float center = (x0 + x1) * 0.5f;
                        int tileX = Mathf.FloorToInt(center);
                        bool ramp = maps.SlopeAt(tileX, tileY) != TileSlope.Flat;
                        if (!ramp && (inside & Lip) == 0 && (inside & Foot) != 0) continue;
                        float level = (inside & Lip) != 0 ? 2 : LowerHeight(Mathf.FloorToInt(center / Cell), y);

                        Quad(Surface(left.XAt(y0), y0), Surface(left.XAt(y1), y1),
                            Surface(right.XAt(y1), y1), Surface(right.XAt(y0), y0));

                        Vector3 Surface(float x, float atY) => new(x, atY, ramp
                            ? -maps.HeightAt(tileX, tileY, new Vector2(x - tileX, atY - tileY)) : -level);
                    }
                    y0 = y1;
                }

                void Cut(float yCut)
                {
                    if (yCut > bottom && yCut < top) cuts.Add(yCut);
                }
            }

            var mesh = new Mesh { name = "Island terrain collision", indexFormat = IndexFormat.UInt32 };
            mesh.SetVertices(vertices);
            mesh.SetTriangles(triangles, 0);
            return mesh;

            float LowerHeight(int x, int y) => Mathf.Min(1, heights.Heights[y * heights.Width + x]);

            CliffMeshBuilder.WallPoint RampJoin(CliffMeshBuilder.WallPoint end)
            {
                int x = Mathf.FloorToInt(end.Lip.x + end.Normal.x * Cell);
                int y = Mathf.FloorToInt(end.Lip.y);
                if (x < 0 || x >= maps.Width || y < 0 || y >= maps.Height ||
                    maps.SlopeAt(x, y) != TileSlope.RisesNorthUpper || !Mathf.Approximately(end.Lip.x, Mathf.Round(end.Lip.x)))
                    throw new InvalidOperationException($"Island '{mapId}' has an open cliff at {end.Lip} that does not end at a north ramp.");
                var join = new Vector2(end.Lip.x, y + 1);
                return new CliffMeshBuilder.WallPoint(join, join, end.Normal, 2, 2);
            }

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

        private static Vector3 Point(Vector2 point, float height) => new(point.x, point.y, -height);
    }
}
