using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.World
{
    /// <summary>
    /// Builds cliffs as meshes along traced outlines (<see cref="CliffOutlines"/>), in map units from the maps' south-west
    /// corner, height towards the camera (-Z). Each outline gets:
    /// - a wall one level tall, textured with the definition's strip along its length. Walls facing east or west lean out
    ///   at their foot, so they show on screen; walls facing north are hidden behind their top and left out;
    /// - a cap on the higher ground along the top edge, drawn as the ground there with an outline and a lip;
    /// - a shadow on the lower ground at the foot of walls facing south (submesh 1), with UV0.y its texels out from the foot.
    /// Everything is pulled a little towards the camera along (0, -1, -1), which keeps its place on screen but puts it in
    /// front of the land drawn at the same spot, whose depth is that of its texel centres, up to half a texel off.
    /// Outlines are thin strips in submesh 1, one screen pixel wide at any angle: along the top of every drop, and along the
    /// foot of every wall, which for a leaning wall is its outer edge.
    /// UV0 holds (texels along the outline, texels across: up a wall or in from the edge, 0 for a wall, 1 for a cap, 2
    /// for a wall of plain side rock or 3 for a wall under a taller cliff's wall); in
    /// submesh 1, its y is 0 on outlines and 2 on shadows. UV1 holds how far in, in map units, a cap takes its ground
    /// from: a little further in than where it lies, so ground from below the drop never shows on its top.
    /// </summary>
    public static class CliffMeshBuilder
    {
        private const float Pull = 0.025f;
        private const float TexelsPerUnit = TerrainHeightField.TexelsPerTile;

        public static Mesh Build(IReadOnlyList<CliffCurve> curves, TerrainHeightField heights, CliffDefinition definition)
        {
            var vertices = new List<Vector3>();
            var normals = new List<Vector3>();
            var uvs = new List<Vector3>();
            var colors = new List<Color>();
            var samples = new List<Vector2>();
            var surfaces = new List<int>();
            var shadows = new List<int>();

            foreach (var curve in curves)
            {
                var count = curve.Points.Count;
                var points = new Vector2[count];
                for (var i = 0; i < count; i++) points[i] = curve.Points[i] / TexelsPerUnit;

                var pointNormals = PointNormals(points, curve.Closed);
                var segments = curve.Closed ? count : count - 1;

                // Texels along the outline at each point, so the strip runs on unbroken.
                var along = new float[count + 1];
                for (var i = 0; i < segments; i++)
                    along[i + 1] = along[i] + Vector2.Distance(points[i], points[(i + 1) % count]) * TexelsPerUnit;

                var shortFace = ShortFaceRuns(points, curve.Closed, along);
                float level = curve.Level, below = curve.Level - 1;
                for (var i = 0; i < segments; i++)
                {
                    var j = (i + 1) % count;
                    Vector2 a = points[i], b = points[j], na = pointNormals[i], nb = pointNormals[j];
                    float ua = along[i], ub = along[i + 1];
                    var segmentNormal = RightNormal(b - a);
                    var middle = (a + b) * 0.5f;

                    // The wall, unless it faces mostly north: walls facing east or west a little north still lean into view.
                    // Its top and foot follow the ground on either side within this level's band, so beside a ramp it
                    // tapers; the strip stays anchored to its top edge.
                    // Read along both the point's and the segment's normal: at a sharp corner the point's can point astray.
                    float topA = Mathf.Max(Top(a, na, level), Top(a, segmentNormal, level)),
                        topB = Mathf.Max(Top(b, nb, level), Top(b, segmentNormal, level));
                    float bottomA = Mathf.Min(Bottom(a, na, topA, level), Bottom(a, segmentNormal, topA, level)),
                        bottomB = Mathf.Min(Bottom(b, nb, topB, level), Bottom(b, segmentNormal, topB, level));
                    // The lean grows with the wall's height, so a wall tapering beside a ramp narrows to a point.
                    Vector2 footA = a + na * (Lean(na, definition) * Mathf.Clamp01(topA - bottomA)),
                        footB = b + nb * (Lean(nb, definition) * Mathf.Clamp01(topB - bottomB));
                    if ((segmentNormal.y < 0.35f || Mathf.Abs(segmentNormal.x) > 0.6f) && topA + topB - bottomA - bottomB > 0.04f)
                    {
                        var down = Point(footA, bottomA) - Point(a, topA);
                        // Facing the lower ground, on the right of the outline's direction.
                        var wallNormal = Vector3.Cross(Point(b, topB) - Point(a, topA), down).normalized;
                        // A wall tapering beside a ramp is plain side rock: the strip's mossy top would run down its
                        // slanted edge.
                        // A wall under a taller cliff's wall takes the body strip (3), so only the top level has what grows
                        // along the top edge.
                        var kind = shortFace[i] || Mathf.Min(topA, topB) < level - 0.05f || Mathf.Max(bottomA, bottomB) > below + 0.05f ? 2
                            : heights.GroundHeight(middle - segmentNormal * (1.5f / TexelsPerUnit)) > level + 0.25f ? 3 : 0;
                        AddQuad(surfaces,
                            Point(footA, bottomA), Point(a, topA), Point(b, topB), Point(footB, bottomB), wallNormal,
                            new Vector3(ua, TexelsPerUnit * (1 - (topA - bottomA)), kind), new Vector3(ua, TexelsPerUnit, kind),
                            new Vector3(ub, TexelsPerUnit, kind), new Vector3(ub, TexelsPerUnit * (1 - (topB - bottomB)), kind),
                            Color.white);
                        // The outline along the foot, unless another wall carries on below it.
                        if (heights.GroundHeight(middle + segmentNormal * (1.5f / TexelsPerUnit)) > below - 0.25f)
                            AddLine(footA, footB, bottomA, bottomB, segmentNormal);
                    }

                    // The cap, where the ground behind the edge stands at this level along the whole segment: not under a
                    // taller cliff's wall, nor on a ramp climbing towards it.
                    if (heights.GroundHeight(middle - segmentNormal * (1.5f / TexelsPerUnit)) < level + 0.25f
                        && Mathf.Min(topA, topB) > level - 0.02f)
                    {
                        float capA = CapTexels(na), capB = CapTexels(nb);
                        AddQuad(surfaces,
                            Point(a, level), Point(a - na * (capA / TexelsPerUnit), level),
                            Point(b - nb * (capB / TexelsPerUnit), level), Point(b, level), Vector3.back,
                            new Vector3(ua, 0, 1), new Vector3(ua, capA, 1), new Vector3(ub, capB, 1), new Vector3(ub, 0, 1),
                            Color.white);
                        Vector2 sampleA = -na * ((definition.capTexels + 2) / TexelsPerUnit),
                            sampleB = -nb * ((definition.capTexels + 2) / TexelsPerUnit);
                        samples[^4] = samples[^3] = sampleA;
                        samples[^2] = samples[^1] = sampleB;
                        AddLine(a, b, level, level, -segmentNormal);
                    }
                    // A wall whose top follows a ramp has no lip, but still an outline along its top edge.
                    else if (heights.GroundHeight(middle - segmentNormal * (1.5f / TexelsPerUnit)) < level + 0.25f
                             && topA + topB - bottomA - bottomB > 0.04f
                             && (segmentNormal.y < 0.35f || Mathf.Abs(segmentNormal.x) > 0.6f))
                        AddLine(a, b, topA, topB, -segmentNormal);

                    // The foot shadow, on ground one level lower in front of a wall facing south.
                    float shadowA = FootShadow(na), shadowB = FootShadow(nb);
                    if (shadowA + shadowB > 0 &&
                        Mathf.Abs(heights.GroundHeight(middle + segmentNormal * (1.5f / TexelsPerUnit)) - below) < 0.25f)
                    {
                        var width = definition.footShadowTexels / TexelsPerUnit;
                        AddQuad(shadows,
                            Point(footA + na * width, below), Point(footA, below), Point(footB, below), Point(footB + nb * width, below),
                            Vector3.back, new Vector3(0, 2, 0), new Vector3(0, 2, 0), new Vector3(0, 2, 0), new Vector3(0, 2, 0),
                            new Color(1, 1, 1, shadowA), new Color(1, 1, 1, shadowA), new Color(1, 1, 1, shadowB),
                            new Color(1, 1, 1, shadowB));
                    }
                }
            }

            var mesh = new Mesh { name = "Cliffs", indexFormat = IndexFormat.UInt32, subMeshCount = 2 };
            mesh.SetVertices(vertices);
            mesh.SetNormals(normals);
            mesh.SetUVs(0, uvs);
            mesh.SetUVs(1, samples);
            mesh.SetColors(colors);
            mesh.SetTriangles(surfaces, 0);
            mesh.SetTriangles(shadows, 1);
            mesh.RecalculateBounds();
            return mesh;

            // A strip one screen pixel wide beside the line from a to b at a height, on the given side: shifted by a texel
            // across the screen axis the line runs least along, so every row or column it crosses gets one pixel.
            void AddLine(Vector2 a, Vector2 b, float heightA, float heightB, Vector2 side)
            {
                var direction = b - a;
                var shift = Mathf.Abs(direction.x) >= Mathf.Abs(direction.y)
                    ? new Vector2(0, Mathf.Sign(side.y))
                    : new Vector2(Mathf.Sign(side.x), 0);
                shift /= TexelsPerUnit;
                AddQuad(shadows, Point(a, heightA, 2), Point(a + shift, heightA, 2), Point(b + shift, heightB, 2),
                    Point(b, heightB, 2), Vector3.back, Vector3.zero, Vector3.zero, Vector3.zero, Vector3.zero, Color.white);
            }

            // The ground either side of an outline point, within the curve's band: the wall's top behind it and its foot in
            // front, no higher than its top. Straightening and snapping each let an outline stray up to two texels from the
            // texel borders, so each reads the ground at 1.5, 3 and 4.5 texels out and takes the highest top and lowest foot.
            float Top(Vector2 point, Vector2 normal, float level) => Mathf.Clamp(
                Mathf.Max(Ground(point, -normal, 1.5f), Ground(point, -normal, 3), Ground(point, -normal, 4.5f)), level - 1, level);
            float Bottom(Vector2 point, Vector2 normal, float top, float level) => Mathf.Clamp(
                Mathf.Min(Ground(point, normal, 1.5f), Ground(point, normal, 3), Ground(point, normal, 4.5f)), level - 1, top);
            float Ground(Vector2 point, Vector2 direction, float texels) =>
                heights.GroundHeight(point + direction * (texels / TexelsPerUnit));

            float CapTexels(Vector2 normal) => normal.y < -0.5f ? definition.southCapTexels : definition.capTexels;
            // Only walls facing mainly south cast the foot shadow; under diagonal walls it would smear the ground.
            float FootShadow(Vector2 normal) => Mathf.SmoothStep(0, 1, Mathf.InverseLerp(0.75f, 0.9f, -normal.y));

            void AddQuad(List<int> triangles, Vector3 p0, Vector3 p1, Vector3 p2, Vector3 p3, Vector3 normal,
                Vector3 uv0, Vector3 uv1, Vector3 uv2, Vector3 uv3, Color c0, Color? c1 = null, Color? c2 = null,
                Color? c3 = null)
            {
                var first = vertices.Count;
                vertices.Add(p0);
                vertices.Add(p1);
                vertices.Add(p2);
                vertices.Add(p3);
                for (var k = 0; k < 4; k++)
                {
                    normals.Add(normal);
                    samples.Add(Vector2.zero);
                }
                uvs.Add(uv0);
                uvs.Add(uv1);
                uvs.Add(uv2);
                uvs.Add(uv3);
                colors.Add(c0);
                colors.Add(c1 ?? c0);
                colors.Add(c2 ?? c0);
                colors.Add(c3 ?? c0);
                triangles.Add(first);
                triangles.Add(first + 1);
                triangles.Add(first + 2);
                triangles.Add(first);
                triangles.Add(first + 2);
                triangles.Add(first + 3);
            }
        }

        /// <summary>
        /// The ground under leaning walls, which characters treat as the top of the cliff: one height per texel of the
        /// height field, the wall's level under a wall facing east or west and negative infinity elsewhere. Walking off
        /// the top then drops a character at the wall's foot, and a jump never lands inside the rock.
        /// </summary>
        public static float[] Aprons(IReadOnlyList<CliffCurve> curves, TerrainHeightField heights, CliffDefinition definition)
        {
            var aprons = new float[heights.Width * heights.Height];
            System.Array.Fill(aprons, float.NegativeInfinity);
            foreach (var curve in curves)
            {
                var feet = Feet(curve, definition);
                var count = curve.Points.Count;
                var segments = curve.Closed ? count : count - 1;
                for (var i = 0; i < segments; i++)
                {
                    var j = (i + 1) % count;
                    Vector2 a = curve.Points[i], b = curve.Points[j], footA = feet[i] * TexelsPerUnit, footB = feet[j] * TexelsPerUnit;
                    // Only where the wall leans out, at full height (the ground behind at this level).
                    if ((footA - a).sqrMagnitude + (footB - b).sqrMagnitude < 0.25f) continue;
                    var normal = RightNormal(b - a);
                    if (Mathf.Abs(heights.GroundHeight((a + b) * 0.5f / TexelsPerUnit - normal * (1.5f / TexelsPerUnit)) - curve.Level) > 0.25f) continue;
                    int minX = Mathf.FloorToInt(Mathf.Min(Mathf.Min(a.x, b.x), Mathf.Min(footA.x, footB.x)));
                    int maxX = Mathf.CeilToInt(Mathf.Max(Mathf.Max(a.x, b.x), Mathf.Max(footA.x, footB.x)));
                    int minY = Mathf.FloorToInt(Mathf.Min(Mathf.Min(a.y, b.y), Mathf.Min(footA.y, footB.y)));
                    int maxY = Mathf.CeilToInt(Mathf.Max(Mathf.Max(a.y, b.y), Mathf.Max(footA.y, footB.y)));
                    for (var y = Mathf.Max(0, minY); y < Mathf.Min(heights.Height, maxY); y++)
                    for (var x = Mathf.Max(0, minX); x < Mathf.Min(heights.Width, maxX); x++)
                    {
                        var centre = new Vector2(x + 0.5f, y + 0.5f);
                        if (InTriangle(centre, a, b, footB) || InTriangle(centre, a, footB, footA))
                            aprons[y * heights.Width + x] = Mathf.Max(aprons[y * heights.Width + x], curve.Level);
                    }
                }
            }

            return aprons;

            static bool InTriangle(Vector2 p, Vector2 a, Vector2 b, Vector2 c)
            {
                float Side(Vector2 u, Vector2 v, Vector2 w) => (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x);
                float d1 = Side(a, b, p), d2 = Side(b, c, p), d3 = Side(c, a, p);
                return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
            }
        }

        /// <summary>Where each point of an outline's wall stands on the lower ground, in map units.</summary>
        public static Vector2[] Feet(CliffCurve curve, CliffDefinition definition)
        {
            var points = new Vector2[curve.Points.Count];
            for (var i = 0; i < points.Length; i++) points[i] = curve.Points[i] / TexelsPerUnit;
            var normals = PointNormals(points, curve.Closed);
            for (var i = 0; i < points.Length; i++) points[i] += normals[i] * Lean(normals[i], definition);
            return points;
        }

        /// <summary>Texels of wall facing south a stretch needs between side walls to take the face strip.</summary>
        private const float LeastFaceRun = 12;

        /// <summary>
        /// The segments of stretches facing south shorter than <see cref="LeastFaceRun"/> with side walls (facing east or
        /// west) on both ends, such as where a side wall jogs: they take the side rock, as the face strip's top growth
        /// would show as stray bits on the side.
        /// </summary>
        private static bool[] ShortFaceRuns(Vector2[] points, bool closed, float[] along)
        {
            var count = points.Length;
            var segments = closed ? count : count - 1;
            var side = new bool[segments];
            for (var i = 0; i < segments; i++)
                side[i] = Mathf.Abs(RightNormal(points[(i + 1) % count] - points[i]).x) > 0.5f;
            var result = new bool[segments];
            for (var start = 0; start < segments;)
            {
                if (side[start])
                {
                    start++;
                    continue;
                }

                var end = start;
                while (end + 1 < segments && !side[end + 1]) end++;
                var length = along[end + 1] - along[start];
                bool sideBefore = start > 0 ? side[start - 1] : closed && side[segments - 1];
                bool sideAfter = end + 1 < segments ? side[end + 1] : closed && side[0];
                if (length < LeastFaceRun && sideBefore && sideAfter)
                    for (var i = start; i <= end; i++) result[i] = true;
                start = end + 1;
            }

            return result;
        }

        /// <summary>Each point's normal towards the lower ground: the mean of its segments' right-hand normals.</summary>
        private static Vector2[] PointNormals(Vector2[] points, bool closed)
        {
            var count = points.Length;
            var normals = new Vector2[count];
            var segments = closed ? count : count - 1;
            for (var i = 0; i < segments; i++)
            {
                var normal = RightNormal(points[(i + 1) % count] - points[i]);
                normals[i] += normal;
                normals[(i + 1) % count] += normal;
            }

            for (var i = 0; i < count; i++) normals[i] = normals[i].normalized;
            return normals;
        }

        /// <summary>
        /// How far a wall's foot stands out from its top edge, in map units. Only walls facing mostly east or west lean;
        /// walls facing south stand upright on a steady foot.
        /// </summary>
        private static float Lean(Vector2 normal, CliffDefinition definition) =>
            definition.leanTexels * Mathf.SmoothStep(0, 1, Mathf.InverseLerp(0.5f, 0.9f, Mathf.Abs(normal.x))) / TexelsPerUnit;

        /// <summary>A point at a height in levels, pulled towards the camera (outlines twice as far, over walls and caps).</summary>
        private static Vector3 Point(Vector2 ground, float height, float pulls = 1) =>
            new(ground.x, ground.y - Pull * pulls, -height - Pull * pulls);

        /// <summary>The normal on the right of a direction, which faces the lower ground.</summary>
        private static Vector2 RightNormal(Vector2 direction) => new Vector2(direction.y, -direction.x).normalized;
    }
}
