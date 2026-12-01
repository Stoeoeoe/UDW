using System;
using System.Collections.Generic;
using Core.Tile.Vulcanus;
using Core.Tile.Water;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Builds the scenery of a generated world from its maps: ground, cliffs, trees and a house, with their collision. Everything is
    /// placed at <see cref="Origin"/>, the world position of the maps' south-west corner, so collision covers the tiles
    /// where they are drawn, like imported maps' tile colliders. Created objects and assets are owned and destroyed with
    /// <see cref="Dispose"/>.
    /// </summary>
    public sealed class Scenery : IDisposable
    {
        public Vector2 Origin { get; }

        private readonly WorldMaps _maps;
        private readonly Transform _parent;
        private readonly List<UnityEngine.Object> _owned = new();

        public Scenery(WorldMaps maps, Vector2 origin, Transform parent)
        {
            _maps = maps;
            Origin = origin;
            _parent = parent;
        }

        public void Dispose()
        {
            foreach (var owned in _owned) UnityEngine.Object.Destroy(owned);
            _owned.Clear();
        }

        /// <summary>Sample tiles per ground material in the ground sheet.</summary>
        public const int GroundTileVariations = 4;

        /// <summary>
        /// The land, tops and cliff faces, drawn by the land shader from a height field on one flat quad covering the
        /// land's screen area. Tops take the material map and the ground sheet (one row of
        /// <see cref="GroundTileVariations"/> 16 px sample tiles per material, in <see cref="GroundMaterial"/> order from
        /// the top); faces take the cliff sheet (top face on the left half, body face on the right).
        /// </summary>
        /// <returns>The land object.</returns>
        public GameObject CreateLand(TerrainHeightField heights, GroundMaterialMap materials, Texture2D groundTiles,
            Texture2D cliffTiles, Material landMaterial)
        {
            if (heights.Width != _maps.Width * TerrainHeightField.TexelsPerTile
                || heights.Height != _maps.Height * TerrainHeightField.TexelsPerTile)
                throw new ArgumentException("The height field must cover the world maps.", nameof(heights));
            if (materials.Width != _maps.Width * GroundMaterialMap.CellsPerTile
                || materials.Height != _maps.Height * GroundMaterialMap.CellsPerTile)
                throw new ArgumentException("The material map must cover the world maps.", nameof(materials));

            const int size = LowResCamera.PixelsPerUnit;
            if (groundTiles.width != GroundTileVariations * size || groundTiles.height != GroundMaterialMap.MaterialCount * size)
                throw new ArgumentException(
                    $"The ground sheet must hold {GroundTileVariations} tiles for each of the {GroundMaterialMap.MaterialCount} materials.",
                    nameof(groundTiles));

            var heightMap = heights.CreateTexture();
            var materialMap = materials.CreateTexture();
            var material = new Material(landMaterial);
            material.SetTexture("_HeightMap", heightMap);
            material.SetTexture("_MaterialMap", materialMap);
            material.SetTexture("_GroundTiles", groundTiles);
            material.SetTexture("_CliffTiles", cliffTiles);
            material.SetFloat("_TopLevel", heights.TopLevel);

            // Height h shows h higher on screen, so the quad reaches the highest level above the maps' north edge.
            float width = _maps.Width, height = _maps.Height + heights.TopLevel + 1;
            var mesh = new Mesh { name = "Land" };
            mesh.SetVertices(new[] { new Vector3(0, 0), new Vector3(0, height), new Vector3(width, height), new Vector3(width, 0) });
            mesh.SetTriangles(new[] { 0, 1, 2, 0, 2, 3 }, 0);
            mesh.RecalculateBounds();
            _owned.Add(heightMap);
            _owned.Add(materialMap);
            _owned.Add(material);
            _owned.Add(mesh);
            return Create("Land", mesh, material, null);
        }

        /// <summary>
        /// Collision along every cliff taller than one level and around the map. Cliffs one level high have none: a
        /// character may drop down them, and the location's steering stops it walking up them.
        /// </summary>
        public void CreateCliffCollision(TerrainHeightField heights)
        {
            var collision = new GameObject("Cliff collision");
            collision.transform.SetParent(_parent, false);
            collision.transform.position = Origin;
            AddCliffEdges(collision, heights);
        }

        /// <summary>Height of the sea's surface, in levels: one texel below the lowest land, so a beach meets the water.</summary>
        public const float SeaLevel = 1 - 1f / TerrainHeightField.TexelsPerTile;

        /// <summary>How far from land the sea measures its distances, in pixels; further out is open sea.</summary>
        public const float SeaShoreRange = 32;

        /// <summary>
        /// The sea: a flat surface at <see cref="SeaLevel"/> over the whole map, drawn with the World/Ocean shader and an
        /// ocean water profile. Land, all at level 1 or above, hides it through the depth test. A non-zero swell direction
        /// (the map's) replaces the profile's.
        /// </summary>
        public void CreateSea(TerrainHeightField heights, WaterProfile profile, Material oceanMaterial, Vector2 swellDirection)
        {
            profile.Validate();
            if (profile.material.shader.name != WaterProfile.OceanShaderName)
                throw new ArgumentException($"The sea needs an ocean water profile, not '{profile.name}'.", nameof(profile));
            if (profile.oceanBeachSlopePixels > SeaShoreRange || profile.surfPixels * 2 > SeaShoreRange
                || profile.swellShoalPixels > SeaShoreRange || profile.foamWidth > SeaShoreRange
                || (profile.depthEnabled && profile.depthStartPixels + profile.depthBlendPixels > SeaShoreRange))
                throw new ArgumentException(
                    $"Water profile '{profile.name}' reaches further from the shore than the sea's {SeaShoreRange} pixels.", nameof(profile));

            var distances = ShoreDistances.CreateTexture(heights, SeaShoreRange);
            var mesh = new Mesh { name = "Sea" };
            float width = _maps.Width, height = _maps.Height, z = -SeaLevel;
            mesh.SetVertices(new[] { new Vector3(0, 0, z), new Vector3(0, height, z), new Vector3(width, height, z), new Vector3(width, 0, z) });
            mesh.SetTriangles(new[] { 0, 1, 2, 0, 2, 3 }, 0);
            mesh.RecalculateBounds();
            _owned.Add(distances);
            _owned.Add(mesh);

            var properties = new MaterialPropertyBlock();
            profile.Apply(properties, LowResCamera.PixelsPerUnit);
            if (swellDirection != Vector2.zero) profile.ApplySwellDirection(properties, swellDirection);
            properties.SetTexture("_ShoreDistances", distances);
            properties.SetFloat("_ShoreRange", SeaShoreRange);
            Create("Sea", mesh, oceanMaterial, properties);
        }

        /// <summary>Collision along the tile borders between water and land, so nothing walks into the water.</summary>
        public void CreateShoreCollision(IReadOnlyCollection<Vector2Int> water)
        {
            const int scale = TerrainHeightField.TexelsPerTile / CollisionCell;
            var wet = new HashSet<Vector2Int>(water);
            bool Land(Vector2Int tile) =>
                tile.x >= 0 && tile.y >= 0 && tile.x < _maps.Width && tile.y < _maps.Height && !wet.Contains(tile);
            var segments = new List<(Vector2Int a, Vector2Int b)>();
            foreach (var tile in wet)
            {
                var corner = tile * scale;
                if (Land(tile + Vector2Int.left)) segments.Add((corner, corner + Vector2Int.up * scale));
                if (Land(tile + Vector2Int.right)) segments.Add((corner + Vector2Int.right * scale, corner + Vector2Int.one * scale));
                if (Land(tile + Vector2Int.down)) segments.Add((corner, corner + Vector2Int.right * scale));
                if (Land(tile + Vector2Int.up)) segments.Add((corner + Vector2Int.up * scale, corner + Vector2Int.one * scale));
            }

            var collision = new GameObject("Shore collision");
            collision.transform.SetParent(_parent, false);
            collision.transform.position = Origin;
            AddPolylines(collision, segments);
        }

        /// <summary>
        /// A ladder sprite (pivot at its bottom centre, one level tall) leaning on the face above each ladder's foot,
        /// just in front of it.
        /// </summary>
        public void CreateLadders(IGroundHeight ground, Sprite ladder, Material spriteMaterial)
        {
            foreach (var foot in _maps.Ladders)
            {
                var root = new GameObject("Ladder");
                root.transform.SetParent(_parent, false);
                root.transform.position = Origin + new Vector2(foot.x + 0.5f, foot.y + 1 - 0.01f);
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                visual.GetComponent<SpriteRenderer>().sprite = ladder;
                visual.GetComponent<UprightSprite>().Bind(ground, spriteMaterial, Origin);
            }
        }

        public void CreateTrees(IEnumerable<Vector2Int> tiles, IGroundHeight ground, VulcanusObjectAsset tree, Vector2Int groundPixel,
            TreeProxy proxy, Material hybridMaterial)
        {
            var sprite = ComposeObjectSprite(tree, groundPixel);
            var properties = new MaterialPropertyBlock();
            foreach (var tile in tiles)
            {
                var foot = Origin + tile + new Vector2(0.5f, 0.5f);
                var root = new GameObject("Tree");
                root.transform.SetParent(_parent, false);
                root.transform.position = foot;
                // A tree blocks its whole tile.
                root.AddComponent<BoxCollider2D>().size = Vector2.one;
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                var renderer = visual.GetComponent<SpriteRenderer>();
                renderer.sprite = sprite;
                visual.GetComponent<UprightSprite>().Bind(ground, hybridMaterial, Origin);
                renderer.GetPropertyBlock(properties);
                var baseHeight = ground.GroundHeight(tile + new Vector2(0.5f, 0.5f));
                properties.SetVector("_ProxyCenter", new Vector4(foot.x, foot.y, baseHeight + proxy.canopyCenter));
                properties.SetVector("_ProxyRadii", new Vector4(proxy.canopyRadius, proxy.canopyHalfHeight));
                renderer.SetPropertyBlock(properties);
            }
        }

        public void CreateHouse(HouseSpec spec, int level, Texture2D kit, Material houseMaterial)
        {
            var texture = HouseBuilder.ComposeTexture(kit, spec);
            var mesh = HouseBuilder.BuildMesh(spec, level, texture);
            _owned.Add(texture);
            _owned.Add(mesh);
            var properties = new MaterialPropertyBlock();
            properties.SetTexture("_MainTex", texture);
            var house = Create("House", mesh, houseMaterial, properties);
            var footprint = spec.Footprint;
            var collider = house.AddComponent<BoxCollider2D>();
            collider.offset = footprint.center;
            collider.size = footprint.size;
        }

        /// <summary>Levels a house footprint and a one-tile margin to the level under its center.</summary>
        public static int FlattenHouseGround(WorldMaps maps, HouseSpec spec)
        {
            spec.Validate();
            var footprint = spec.Footprint;
            var level = maps.LevelAt(footprint.x + footprint.width / 2, footprint.y + footprint.height / 2);
            for (var y = footprint.yMin - 1; y <= footprint.yMax; y++)
            for (var x = footprint.xMin - 1; x <= footprint.xMax; x++)
            {
                if (x < 0 || y < 0 || x >= maps.Width || y >= maps.Height)
                    throw new InvalidOperationException("The house must stand inside the world with a margin.");
                maps.Levels[maps.Index(x, y)] = level;
            }

            return level;
        }

        /// <summary>Texels per side of the cells collision is traced on.</summary>
        private const int CollisionCell = 4;

        /// <summary>Levels between two neighbouring collision cells above which a cliff is taller than one level.</summary>
        private const float OneLevel = 1.5f;

        /// <summary>
        /// Edges where neighbouring cells of the height field differ by more than one level, and around the map,
        /// following the smoothed outlines in steps of one cell and chained into polylines, one edge collider each.
        /// </summary>
        private void AddCliffEdges(GameObject holder, TerrainHeightField heights)
        {
            int width = heights.Width / CollisionCell, height = heights.Height / CollisionCell;
            float HeightAt(int x, int y) =>
                x < 0 || y < 0 || x >= width || y >= height
                    ? float.NegativeInfinity
                    : heights.Heights[(y * CollisionCell + CollisionCell / 2) * heights.Width + x * CollisionCell + CollisionCell / 2];

            var segments = new List<(Vector2Int a, Vector2Int b)>();
            for (var y = 0; y <= height; y++)
            for (var x = 0; x <= width; x++)
            {
                if (y < height && Solid(HeightAt(x - 1, y), HeightAt(x, y))) segments.Add((new Vector2Int(x, y), new Vector2Int(x, y + 1)));
                if (x < width && Solid(HeightAt(x, y - 1), HeightAt(x, y))) segments.Add((new Vector2Int(x, y), new Vector2Int(x + 1, y)));
            }

            AddPolylines(holder, segments);

            static bool Solid(float a, float b) =>
                float.IsNegativeInfinity(a) != float.IsNegativeInfinity(b) || Mathf.Abs(a - b) > OneLevel;
        }

        /// <summary>Chains cell-border segments into polylines and adds one edge collider per polyline.</summary>
        private static List<EdgeCollider2D> AddPolylines(GameObject holder, List<(Vector2Int a, Vector2Int b)> segments)
        {
            var colliders = new List<EdgeCollider2D>();
            var atPoint = new Dictionary<Vector2Int, List<int>>();
            for (var i = 0; i < segments.Count; i++)
            {
                Touch(segments[i].a, i);
                Touch(segments[i].b, i);
            }

            var used = new bool[segments.Count];
            var line = new List<Vector2Int>();
            for (var start = 0; start < segments.Count; start++)
            {
                if (used[start]) continue;
                used[start] = true;
                line.Clear();
                line.Add(segments[start].a);
                line.Add(segments[start].b);
                Extend(line);
                line.Reverse();
                Extend(line);

                var points = new List<Vector2>();
                for (var i = 0; i < line.Count; i++)
                {
                    // Keep only the corners of the polyline.
                    if (i > 0 && i < line.Count - 1 && line[i] - line[i - 1] == line[i + 1] - line[i]) continue;
                    points.Add((Vector2)line[i] / (TerrainHeightField.TexelsPerTile / CollisionCell));
                }

                var collider = holder.AddComponent<EdgeCollider2D>();
                collider.points = points.ToArray();
                colliders.Add(collider);
            }

            return colliders;

            void Touch(Vector2Int point, int segment)
            {
                if (!atPoint.TryGetValue(point, out var list)) atPoint[point] = list = new List<int>();
                list.Add(segment);
            }

            // Follows unused segments from the last point of the chain until it closes or runs out.
            void Extend(List<Vector2Int> chain)
            {
                while (true)
                {
                    var end = chain[^1];
                    var next = -1;
                    foreach (var candidate in atPoint[end])
                        if (!used[candidate]) { next = candidate; break; }
                    if (next < 0) return;
                    used[next] = true;
                    chain.Add(segments[next].a == end ? segments[next].b : segments[next].a);
                }
            }
        }

        private GameObject Create(string name, Mesh mesh, Material material, MaterialPropertyBlock properties)
        {
            var created = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            created.transform.SetParent(_parent, false);
            created.transform.position = Origin;
            created.GetComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = created.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = material;
            if (properties != null) renderer.SetPropertyBlock(properties);
            return created;
        }

        /// <summary>One sprite from the tiles of a Vulcanus object (row 0 at the top), pivoted on its ground pixel.</summary>
        private Sprite ComposeObjectSprite(VulcanusObjectAsset source, Vector2Int groundPixel)
        {
            const int size = LowResCamera.PixelsPerUnit;
            var texture = new Texture2D(source.WidthTiles * size, source.HeightTiles * size, TextureFormat.RGBA32, false)
            {
                name = source.ObjectId,
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixels32(new Color32[texture.width * texture.height]);
            foreach (var part in source.Tiles)
            {
                var tile = TileSource(source.Tileset, part.tileIndex);
                texture.SetPixels(part.x * size, (source.HeightTiles - 1 - part.y) * size, size, size,
                    tile.Texture.GetPixels(tile.Rect.x, tile.Rect.y, size, size));
            }

            texture.Apply(false, true);
            var sprite = Sprite.Create(texture, new Rect(0, 0, texture.width, texture.height),
                new Vector2((float)groundPixel.x / texture.width, (float)groundPixel.y / texture.height), size, 0,
                SpriteMeshType.FullRect);
            _owned.Add(texture);
            _owned.Add(sprite);
            return sprite;
        }

        private static TileSource TileSource(VulcanusTilesetAsset tileset, int index)
        {
            if (!tileset.TryGetTile(index, out var tile) || !tile.sprite)
                throw new InvalidOperationException($"Tileset '{tileset.TilesetId}' has no sprite for tile {index}.");
            var rect = tile.sprite.textureRect;
            return new TileSource(tile.sprite.texture, new RectInt((int)rect.x, (int)rect.y, (int)rect.width, (int)rect.height));
        }
    }
}
