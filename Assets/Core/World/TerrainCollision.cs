using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.World
{
    /// <summary>Builds physical terrain in map coordinates, with height along negative Z.</summary>
    public static class TerrainCollision
    {
        /// <summary>Adds the house's authored footprint, extending from its ground level to its eaves.</summary>
        public static BoxCollider CreateHouse(Transform parent, HouseSpec house, int level)
        {
            var footprint = house.Footprint;
            return Box(parent, "House collision", new Vector3(footprint.center.x, footprint.center.y,
                -level - house.wallRows * 0.5f), new Vector3(footprint.width, footprint.height, house.wallRows));
        }

        /// <summary>Extrudes the same cells blocked by navigation to their baked exterior heights.</summary>
        internal static void CreateBuilding(Transform parent, TerrainMap.StandingBuilding standing)
        {
            var placed = standing.Placed;
            var building = placed.building;
            const int resolution = BakedBuilding.TexelsPerTile;
            var width = building.HeightsWidth;
            var rows = building.Heights.Count / width;
            foreach (var tile in standing.Blocked)
            {
                var corner = (tile - placed.origin) * resolution - building.HeightsCorner;
                float height = 0;
                for (var y = Mathf.Max(corner.y, 0); y < Mathf.Min(corner.y + resolution, rows); y++)
                for (var x = Mathf.Max(corner.x, 0); x < Mathf.Min(corner.x + resolution, width); x++)
                    height = Mathf.Max(height, building.Heights[y * width + x]);
                if (height <= 0)
                    throw new System.InvalidOperationException(
                        $"Building '{placed.instanceId}' has no baked height over blocked tile {tile}.");
                Box(parent, $"Building collision {placed.instanceId} {tile}",
                    new Vector3(tile.x + 0.5f, tile.y + 0.5f, -standing.Level - height * 0.5f),
                    new Vector3(1, 1, height));
            }
        }

        /// <summary>Adds four boundary walls outside the map. Heights are expressed as elevations above the map plane.</summary>
        public static void CreateBoundary(Transform parent, WorldMaps maps, float bottom, float top)
        {
            const float thickness = 1f;
            float middle = -(bottom + top) * 0.5f, height = top - bottom;
            Box(parent, "West boundary", new Vector3(-thickness * 0.5f, maps.Height * 0.5f, middle),
                new Vector3(thickness, maps.Height + 2 * thickness, height));
            Box(parent, "East boundary", new Vector3(maps.Width + thickness * 0.5f, maps.Height * 0.5f, middle),
                new Vector3(thickness, maps.Height + 2 * thickness, height));
            Box(parent, "South boundary", new Vector3(maps.Width * 0.5f, -thickness * 0.5f, middle),
                new Vector3(maps.Width, thickness, height));
            Box(parent, "North boundary", new Vector3(maps.Width * 0.5f, maps.Height + thickness * 0.5f, middle),
                new Vector3(maps.Width, thickness, height));
        }

        private static BoxCollider Box(Transform parent, string name, Vector3 center, Vector3 size)
        {
            var obj = new GameObject(name);
            obj.transform.SetParent(parent, false);
            var collider = obj.AddComponent<BoxCollider>();
            collider.center = center;
            collider.size = size;
            return collider;
        }

        public static Mesh Build(TerrainHeightField heights, WorldMaps maps)
        {
            const int resolution = TerrainHeightField.TexelsPerTile;
            const float cell = 1f / resolution;
            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            int width = heights.Width, height = heights.Height;

            // Merge level runs. Ramp tiles have one continuous planar top instead of a staircase.
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width;)
            {
                int tx = x / resolution, ty = y / resolution;
                if (maps.SlopeAt(tx, ty) != TileSlope.Flat)
                {
                    if (x % resolution == 0 && y % resolution == 0)
                        Top(tx, ty, tx + 1, ty + 1,
                            maps.HeightAt(tx, ty, Vector2.zero), maps.HeightAt(tx, ty, Vector2.up),
                            maps.HeightAt(tx, ty, Vector2.one), maps.HeightAt(tx, ty, Vector2.right));
                    x = (tx + 1) * resolution;
                    continue;
                }
                float h = heights.Heights[y * width + x];
                int end = x + 1;
                while (end < width && maps.SlopeAt(end / resolution, ty) == TileSlope.Flat &&
                       heights.Heights[y * width + end] == h) end++;
                Top(x * cell, y * cell, end * cell, (y + 1) * cell, h, h, h, h);
                x = end;
            }

            // Shared borders use each side's actual height at both ends, so ramp walls taper and
            // ramp-to-plateau joins meet exactly. Faces point towards the lower ground.
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                if (x + 1 < width)
                {
                    float a0 = Height(x, y, x + 1, y), a1 = Height(x, y, x + 1, y + 1);
                    float b0 = Height(x + 1, y, x + 1, y), b1 = Height(x + 1, y, x + 1, y + 1);
                    Face(new Vector2((x + 1) * cell, y * cell), new Vector2((x + 1) * cell, (y + 1) * cell),
                        a0, a1, b0, b1);
                }
                if (y + 1 < height)
                {
                    float a0 = Height(x, y, x + 1, y + 1), a1 = Height(x, y, x, y + 1);
                    float b0 = Height(x, y + 1, x + 1, y + 1), b1 = Height(x, y + 1, x, y + 1);
                    Face(new Vector2((x + 1) * cell, (y + 1) * cell), new Vector2(x * cell, (y + 1) * cell),
                        a0, a1, b0, b1);
                }
            }

            var mesh = new Mesh { name = "Terrain collision", indexFormat = IndexFormat.UInt32 };
            mesh.SetVertices(vertices);
            mesh.SetTriangles(triangles, 0);
            mesh.RecalculateBounds();
            return mesh;

            float Height(int x, int y, int cornerX, int cornerY)
            {
                int tx = x / resolution, ty = y / resolution;
                return maps.SlopeAt(tx, ty) == TileSlope.Flat ? heights.Heights[y * width + x] :
                    maps.HeightAt(tx, ty, new Vector2(cornerX * cell - tx, cornerY * cell - ty));
            }

            void Top(float x0, float y0, float x1, float y1, float a, float b, float c, float d) =>
                Quad(new Vector3(x0, y0, -a), new Vector3(x0, y1, -b),
                    new Vector3(x1, y1, -c), new Vector3(x1, y0, -d));

            void Face(Vector2 from, Vector2 to, float a0, float a1, float b0, float b1)
            {
                if (Mathf.Approximately(a0, b0) && Mathf.Approximately(a1, b1)) return;
                if (a0 + a1 >= b0 + b1)
                    Quad(new Vector3(from.x, from.y, -a0), new Vector3(to.x, to.y, -a1),
                        new Vector3(to.x, to.y, -b1), new Vector3(from.x, from.y, -b0));
                else
                    Quad(new Vector3(to.x, to.y, -b1), new Vector3(from.x, from.y, -b0),
                        new Vector3(from.x, from.y, -a0), new Vector3(to.x, to.y, -a1));
            }

            void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d)
            {
                int first = vertices.Count;
                vertices.Add(a); vertices.Add(b); vertices.Add(c); vertices.Add(d);
                triangles.Add(first); triangles.Add(first + 1); triangles.Add(first + 2);
                triangles.Add(first); triangles.Add(first + 2); triangles.Add(first + 3);
            }
        }
    }
}
