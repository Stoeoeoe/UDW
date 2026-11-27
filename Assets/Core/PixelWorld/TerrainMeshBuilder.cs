using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.PixelWorld
{
    /// <summary>Atlas rectangles (normalized UVs) the terrain mesh draws its tiles with.</summary>
    public sealed class TerrainTileUvs
    {
        public IReadOnlyDictionary<WorldGround, Rect[]> Ground { get; }
        public Rect CliffTop { get; }
        public Rect CliffBody { get; }

        public TerrainTileUvs(IReadOnlyDictionary<WorldGround, Rect[]> ground, Rect cliffTop, Rect cliffBody)
        {
            foreach (var variants in ground.Values)
                if (variants.Length == 0)
                    throw new ArgumentException("Each ground material needs at least one tile.", nameof(ground));
            Ground = ground;
            CliffTop = cliffTop;
            CliffBody = cliffBody;
        }
    }

    /// <summary>
    /// Builds stepped terrain from world maps. The ground lies on XY with one unit per tile; a level raises it by one
    /// unit towards the camera (-Z). Tile tops and the south-facing cliff faces, one cliff tile per level, are the only
    /// surfaces the fixed oblique camera sees.
    /// </summary>
    public static class TerrainMeshBuilder
    {
        /// <summary>Tops and cliffs in one mesh, each tile drawn with an atlas tile of its ground.</summary>
        public static Mesh Build(WorldMaps maps, TerrainTileUvs uvs)
        {
            var parts = new MeshParts();
            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
            {
                var variants = uvs.Ground[maps.Ground[maps.Index(x, y)]];
                AddTop(parts, maps, x, y, variants[Hash(x, y) % variants.Length]);
                AddCliffs(parts, maps, x, y, uvs.CliffTop, uvs.CliffBody);
            }

            return parts.ToMesh("Generated terrain");
        }

        /// <summary>Only the tile tops; their UVs are unused, the ground shader colors them from world position.</summary>
        public static Mesh BuildGround(WorldMaps maps)
        {
            var parts = new MeshParts();
            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
                AddTop(parts, maps, x, y, default);
            return parts.ToMesh("Generated ground");
        }

        /// <summary>Only the south-facing cliff faces.</summary>
        public static Mesh BuildCliffs(WorldMaps maps, Rect cliffTop, Rect cliffBody)
        {
            var parts = new MeshParts();
            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
                AddCliffs(parts, maps, x, y, cliffTop, cliffBody);
            return parts.ToMesh("Generated cliffs");
        }

        private static void AddTop(MeshParts parts, WorldMaps maps, int x, int y, Rect uv)
        {
            var level = maps.LevelAt(x, y);
            parts.AddQuad(
                new Vector3(x, y, -level), new Vector3(x, y + 1, -level),
                new Vector3(x + 1, y + 1, -level), new Vector3(x + 1, y, -level),
                Vector3.back, uv);
        }

        private static void AddCliffs(MeshParts parts, WorldMaps maps, int x, int y, Rect cliffTop, Rect cliffBody)
        {
            var level = maps.LevelAt(x, y);
            var southLevel = y > 0 ? maps.LevelAt(x, y - 1) : 0;
            for (var step = southLevel; step < level; step++)
                parts.AddQuad(
                    new Vector3(x, y, -step), new Vector3(x, y, -step - 1),
                    new Vector3(x + 1, y, -step - 1), new Vector3(x + 1, y, -step),
                    Vector3.down, step == level - 1 ? cliffTop : cliffBody);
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

        private sealed class MeshParts
        {
            private readonly List<Vector3> _vertices = new();
            private readonly List<Vector3> _normals = new();
            private readonly List<Vector2> _texcoords = new();
            private readonly List<int> _triangles = new();

            // Corners are given bottom-left, top-left, top-right, bottom-right as they appear on screen.
            public void AddQuad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Vector3 normal, Rect uv)
            {
                var first = _vertices.Count;
                _vertices.Add(a);
                _vertices.Add(b);
                _vertices.Add(c);
                _vertices.Add(d);
                for (var i = 0; i < 4; i++) _normals.Add(normal);
                _texcoords.Add(new Vector2(uv.xMin, uv.yMin));
                _texcoords.Add(new Vector2(uv.xMin, uv.yMax));
                _texcoords.Add(new Vector2(uv.xMax, uv.yMax));
                _texcoords.Add(new Vector2(uv.xMax, uv.yMin));
                _triangles.Add(first);
                _triangles.Add(first + 1);
                _triangles.Add(first + 2);
                _triangles.Add(first);
                _triangles.Add(first + 2);
                _triangles.Add(first + 3);
            }

            public Mesh ToMesh(string name)
            {
                var mesh = new Mesh { name = name, indexFormat = IndexFormat.UInt32 };
                mesh.SetVertices(_vertices);
                mesh.SetNormals(_normals);
                mesh.SetUVs(0, _texcoords);
                mesh.SetTriangles(_triangles, 0);
                mesh.RecalculateBounds();
                return mesh;
            }
        }
    }
}
