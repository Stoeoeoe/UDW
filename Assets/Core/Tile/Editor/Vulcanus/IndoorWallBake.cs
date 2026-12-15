using System;
using System.Collections.Generic;
using UnityEditor.AssetImporters;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Tilemaps;
using Object = UnityEngine.Object;

namespace Core.Tile.Editor.Vulcanus
{
    /// <summary>Extrudes the static footprints already imported for the room's 2D collision.</summary>
    internal static class IndoorWallBake
    {
        private const float WallHeight = 1.5f;

        public static void Build(AssetImportContext context, string mapId, IReadOnlyList<Collider2D> sources)
        {
            int layer = LayerMask.NameToLayer("Obstacles");
            if (layer < 0) throw new InvalidOperationException("Indoor walls require the Obstacles layer.");
            int index = 0;
            foreach (var source in sources)
            {
                if (source is TilemapCollider2D tilemap) tilemap.ProcessTilemapChanges();
                Physics2D.SyncTransforms();
                // Without a Rigidbody2D, Unity generates the planar mesh in world coordinates.
                var footprint = source.CreateMesh(false, false);
                if (!footprint)
                    throw new InvalidOperationException($"Map '{mapId}' could not bake the indoor collision on '{source.name}'.");

                Mesh mesh;
                try { mesh = Extrude(footprint, source.transform); }
                finally { Object.DestroyImmediate(footprint); }

                var wall = new GameObject("3D walls") { layer = layer };
                wall.transform.SetParent(source.transform, false);
                wall.AddComponent<MeshCollider>().sharedMesh = mesh;
                context.AddObjectToAsset($"indoor-wall-{index++}", mesh);
            }
        }

        private static Mesh Extrude(Mesh footprint, Transform parent)
        {
            var sourceVertices = footprint.vertices;
            var vertices = new List<Vector3>();
            var indices = new Dictionary<Vector2, int>();
            var remap = new int[sourceVertices.Length];
            for (int i = 0; i < sourceVertices.Length; i++)
            {
                Vector2 point = parent.InverseTransformPoint(sourceVertices[i]);
                if (!indices.TryGetValue(point, out int index))
                {
                    index = vertices.Count;
                    indices.Add(point, index);
                    vertices.Add(new Vector3(point.x, point.y, 0));
                    vertices.Add(new Vector3(point.x, point.y, -WallHeight));
                }
                remap[i] = index;
            }

            var triangles = new List<int>();
            var boundary = new HashSet<(int from, int to)>();
            var faces = footprint.triangles;
            for (int i = 0; i < faces.Length; i += 3)
            {
                int a = remap[faces[i]], b = remap[faces[i + 1]], c = remap[faces[i + 2]];
                float cross = Vector3.Cross(vertices[b] - vertices[a], vertices[c] - vertices[a]).z;
                if (cross == 0) continue;
                if (cross < 0) (b, c) = (c, b);
                Triangle(a, b, c);
                Triangle(a + 1, c + 1, b + 1);
                Edge(a, b);
                Edge(b, c);
                Edge(c, a);
            }

            // Only perimeter edges need a vertical face. Internal edges cancel in pairs.
            foreach (var (a, b) in boundary)
            {
                Triangle(a + 1, b + 1, b);
                Triangle(a + 1, b, a);
            }

            var mesh = new Mesh { name = "Indoor walls", indexFormat = IndexFormat.UInt32 };
            mesh.SetVertices(vertices);
            mesh.SetTriangles(triangles, 0);
            return mesh;

            void Edge(int from, int to)
            {
                if (!boundary.Remove((to, from))) boundary.Add((from, to));
            }

            void Triangle(int a, int b, int c)
            {
                triangles.Add(a);
                triangles.Add(b);
                triangles.Add(c);
            }
        }
    }
}
