using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.PixelWorld
{
    /// <summary>Texture rectangles (normalized UVs) the terrain mesh draws its tiles with.</summary>
    public sealed class TerrainTileUvs
    {
        public Rect[] Grass { get; }
        public Rect[] Dirt { get; }
        public Rect CliffTop { get; }
        public Rect CliffBody { get; }

        public TerrainTileUvs(Rect[] grass, Rect[] dirt, Rect cliffTop, Rect cliffBody)
        {
            if (grass is not { Length: > 0 } || dirt is not { Length: > 0 })
                throw new ArgumentException("Terrain needs at least one grass and one dirt tile.");
            Grass = grass;
            Dirt = dirt;
            CliffTop = cliffTop;
            CliffBody = cliffBody;
        }
    }

    /// <summary>
    /// Builds stepped terrain from world maps. The ground lies on XY with one unit per tile; a level raises it by one
    /// unit towards the camera (-Z). Submesh 0 holds the tile tops, submesh 1 the south-facing cliff faces, one
    /// cliff tile per level. Other faces are never visible from the fixed oblique camera.
    /// </summary>
    public static class TerrainMeshBuilder
    {
        public static Mesh Build(WorldMaps maps, TerrainTileUvs uvs)
        {
            var vertices = new List<Vector3>();
            var normals = new List<Vector3>();
            var texcoords = new List<Vector2>();
            var tops = new List<int>();
            var cliffs = new List<int>();

            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
            {
                var level = maps.LevelAt(x, y);
                var variants = maps.Ground[maps.Index(x, y)] == WorldGround.Dirt ? uvs.Dirt : uvs.Grass;
                var uv = variants[Hash(x, y) % variants.Length];
                AddQuad(tops,
                    new Vector3(x, y, -level), new Vector3(x, y + 1, -level),
                    new Vector3(x + 1, y + 1, -level), new Vector3(x + 1, y, -level),
                    Vector3.back, uv);

                var southLevel = y > 0 ? maps.LevelAt(x, y - 1) : 0;
                for (var step = southLevel; step < level; step++)
                    AddQuad(cliffs,
                        new Vector3(x, y, -step), new Vector3(x, y, -step - 1),
                        new Vector3(x + 1, y, -step - 1), new Vector3(x + 1, y, -step),
                        Vector3.down, step == level - 1 ? uvs.CliffTop : uvs.CliffBody);
            }

            var mesh = new Mesh { name = "Generated terrain", indexFormat = IndexFormat.UInt32, subMeshCount = 2 };
            mesh.SetVertices(vertices);
            mesh.SetNormals(normals);
            mesh.SetUVs(0, texcoords);
            mesh.SetTriangles(tops, 0);
            mesh.SetTriangles(cliffs, 1);
            mesh.RecalculateBounds();
            return mesh;

            // Corners are given bottom-left, top-left, top-right, bottom-right as they appear on screen.
            void AddQuad(List<int> triangles, Vector3 a, Vector3 b, Vector3 c, Vector3 d, Vector3 normal, Rect uv)
            {
                var first = vertices.Count;
                vertices.Add(a);
                vertices.Add(b);
                vertices.Add(c);
                vertices.Add(d);
                for (var i = 0; i < 4; i++) normals.Add(normal);
                texcoords.Add(new Vector2(uv.xMin, uv.yMin));
                texcoords.Add(new Vector2(uv.xMin, uv.yMax));
                texcoords.Add(new Vector2(uv.xMax, uv.yMax));
                texcoords.Add(new Vector2(uv.xMax, uv.yMin));
                triangles.Add(first);
                triangles.Add(first + 1);
                triangles.Add(first + 2);
                triangles.Add(first);
                triangles.Add(first + 2);
                triangles.Add(first + 3);
            }
        }

        private static int Hash(int x, int y)
        {
            unchecked
            {
                var h = (uint)(x * 73856093) ^ (uint)(y * 19349663);
                h ^= h >> 13;
                h *= 0x5bd1e995;
                h ^= h >> 15;
                return (int)(h & 0x7fffffff);
            }
        }
    }
}
