using System;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>A house with a front gable: walls on a footprint and a 45° roof whose ridge runs north–south.</summary>
    [Serializable]
    public struct HouseSpec
    {
        [Tooltip("South-west corner tile of the footprint.")]
        public Vector2Int origin;
        [Tooltip("Width in tiles; even, so the ridge sits on a tile edge.")]
        [Min(2)] public int width;
        [Min(1)] public int depth;
        [Tooltip("Wall height in tiles. The door and windows assume three.")]
        [Min(3)] public int wallRows;
        public int doorColumn;
        public int[] windowColumns;

        public RectInt Footprint => new(origin.x, origin.y, width, depth);

        public void Validate()
        {
            if (width < 2 || width % 2 != 0 || depth < 1 || wallRows < 3)
                throw new InvalidOperationException("A house needs an even width of at least 2, a depth and at least three wall rows.");
            if (doorColumn < 0 || doorColumn >= width)
                throw new InvalidOperationException("The door must stand on the front wall.");
            foreach (var column in windowColumns ?? Array.Empty<int>())
                if (column < 0 || column >= width || column == doorColumn)
                    throw new InvalidOperationException($"Window column {column} must be on the front wall and not on the door.");
        }
    }

    /// <summary>
    /// Builds a live 3D house from a building kit sheet (the standard 16 px kit layout of the Vulcanus building editor).
    /// The kit pieces are composed into one texture per house: the front wall with its gable on the left, the roof slope
    /// beside it. Every visible surface shows one texel per pixel: the front faces south, and the 45° slopes run
    /// east–west, so the projection only shears them into 1 px diagonal steps.
    /// </summary>
    public static class HouseBuilder
    {
        private const int Size = PixelWorldCamera.PixelsPerUnit;

        // Kit cells as (column, row from the top) of the sheet this prototype uses.
        private static readonly Vector2Int RoofRidge = new(1, 0), RoofSlope = new(1, 1), RoofEave = new(1, 2);
        private static readonly Vector2Int WallTop = new(0, 3), WallMid = new(0, 4), WallBase = new(0, 5);
        private static readonly Vector2Int GableWall = new(8, 2), GableApex = new(8, 1);
        private static readonly Vector2Int DoorTop = new(4, 3), DoorMid = new(4, 4), DoorBase = new(4, 6);
        private static readonly Vector2Int WindowTop = new(5, 4), WindowBottom = new(5, 5);

        public static Texture2D ComposeTexture(Texture2D kit, HouseSpec spec)
        {
            if (!kit.isReadable) throw new ArgumentException($"Building kit '{kit.name}' must be readable.", nameof(kit));
            spec.Validate();
            var half = spec.width / 2;
            var facadeHeight = spec.wallRows + half;
            var texture = new Texture2D((spec.width + spec.depth) * Size, Mathf.Max(facadeHeight, half) * Size,
                TextureFormat.RGBA32, false)
            {
                name = "House",
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixels32(new Color32[texture.width * texture.height]);
            var sheet = kit.GetPixels32();

            // Front wall: base, middle rows and top row; the left and right columns use the kit's edge pieces.
            for (var row = 0; row < spec.wallRows; row++)
            for (var column = 0; column < spec.width; column++)
            {
                var cell = row == 0 ? WallBase : row == spec.wallRows - 1 ? WallTop : WallMid;
                cell.x += column == 0 ? 0 : column == spec.width - 1 ? 2 : 1;
                Copy((kit, sheet), cell, texture, column, row);
            }

            Overlay((kit, sheet), DoorBase, texture, spec.doorColumn, 0);
            Overlay((kit, sheet), DoorMid, texture, spec.doorColumn, 1);
            Overlay((kit, sheet), DoorTop, texture, spec.doorColumn, 2);
            foreach (var column in spec.windowColumns ?? Array.Empty<int>())
            {
                Overlay((kit, sheet), WindowBottom, texture, column, 1);
                Overlay((kit, sheet), WindowTop, texture, column, 2);
            }

            // Gable: plaster everywhere (the mesh cuts the triangle), the vent on the apex.
            for (var row = spec.wallRows; row < facadeHeight; row++)
            for (var column = 0; column < spec.width; column++)
                Copy((kit, sheet), GableWall, texture, column, row);
            CopyPixels((kit, sheet), GableApex, texture, half * Size - Size / 2, (facadeHeight - 1) * Size, true);

            // Roof slope, rotated: texture x runs along the ridge (south to north), texture y from eave to ridge.
            for (var row = 0; row < half; row++)
            for (var column = 0; column < spec.depth; column++)
            {
                var cell = row == 0 ? RoofEave : row == half - 1 ? RoofRidge : RoofSlope;
                cell.x += column == 0 ? -1 : column == spec.depth - 1 ? 1 : 0;
                Copy((kit, sheet), cell, texture, spec.width + column, row);
            }

            texture.Apply(false, true);
            return texture;
        }

        /// <summary>The visible surfaces in world space: front wall, gable, and the west and east roof slopes.</summary>
        public static Mesh BuildMesh(HouseSpec spec, int baseLevel, Texture2D texture)
        {
            spec.Validate();
            var vertices = new System.Collections.Generic.List<Vector3>();
            var normals = new System.Collections.Generic.List<Vector3>();
            var uvs = new System.Collections.Generic.List<Vector2>();
            var triangles = new System.Collections.Generic.List<int>();

            float x0 = spec.origin.x, y0 = spec.origin.y, x1 = x0 + spec.width, y1 = y0 + spec.depth;
            var half = spec.width / 2f;
            var ridgeX = x0 + half;
            float eave = baseLevel + spec.wallRows, ridge = eave + half;
            Vector2 Texel(float x, float y) => new(x * Size / texture.width, y * Size / texture.height);

            // Positions are (x, y, height); height rises towards the camera, along -Z.
            var south = Vector3.down;
            Add(south, (x0, y0, baseLevel, Texel(0, 0)), (x0, y0, eave, Texel(0, spec.wallRows)),
                (x1, y0, eave, Texel(spec.width, spec.wallRows)), (x1, y0, baseLevel, Texel(spec.width, 0)));
            Add(south, (x0, y0, eave, Texel(0, spec.wallRows)), (ridgeX, y0, ridge, Texel(half, spec.wallRows + half)),
                (x1, y0, eave, Texel(spec.width, spec.wallRows)));

            var west = new Vector3(-1, 0, -1).normalized;
            var east = new Vector3(1, 0, -1).normalized;
            float roofU0 = spec.width, roofU1 = spec.width + spec.depth;
            Add(west, (x0, y0, eave, Texel(roofU0, 0)), (ridgeX, y0, ridge, Texel(roofU0, half)),
                (ridgeX, y1, ridge, Texel(roofU1, half)), (x0, y1, eave, Texel(roofU1, 0)));
            Add(east, (x1, y0, eave, Texel(roofU0, 0)), (ridgeX, y0, ridge, Texel(roofU0, half)),
                (ridgeX, y1, ridge, Texel(roofU1, half)), (x1, y1, eave, Texel(roofU1, 0)));

            var mesh = new Mesh { name = "House" };
            mesh.SetVertices(vertices);
            mesh.SetNormals(normals);
            mesh.SetUVs(0, uvs);
            mesh.SetTriangles(triangles, 0);
            mesh.RecalculateBounds();
            return mesh;

            // A triangle or quad as a fan from its first corner.
            void Add(Vector3 normal, params (float x, float y, float height, Vector2 uv)[] corners)
            {
                var first = vertices.Count;
                foreach (var corner in corners)
                {
                    vertices.Add(new Vector3(corner.x, corner.y, -corner.height));
                    normals.Add(normal);
                    uvs.Add(corner.uv);
                }

                for (var i = 1; i < corners.Length - 1; i++)
                {
                    triangles.Add(first);
                    triangles.Add(first + i);
                    triangles.Add(first + i + 1);
                }
            }
        }

        private static void Copy((Texture2D kit, Color32[] sheet) source, Vector2Int cell, Texture2D target, int column, int row) =>
            CopyPixels(source, cell, target, column * Size, row * Size, false);

        private static void Overlay((Texture2D kit, Color32[] sheet) source, Vector2Int cell, Texture2D target, int column, int row) =>
            CopyPixels(source, cell, target, column * Size, row * Size, true);

        /// <summary>Copies one kit cell; overlays keep the target where the piece is transparent.</summary>
        private static void CopyPixels((Texture2D kit, Color32[] sheet) source, Vector2Int cell, Texture2D target, int x, int y,
            bool overlay)
        {
            var kit = source.kit;
            var kitY = kit.height - (cell.y + 1) * Size;
            for (var py = 0; py < Size; py++)
            for (var px = 0; px < Size; px++)
            {
                var color = source.sheet[(kitY + py) * kit.width + cell.x * Size + px];
                if (overlay && color.a < 128) continue;
                target.SetPixel(x + px, y + py, color);
            }
        }
    }
}
