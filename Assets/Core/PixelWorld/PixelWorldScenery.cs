using System;
using System.Collections.Generic;
using Core.Tile.Vulcanus;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>
    /// Builds the scenery of a pixel world from its maps: ground, cliffs, trees and a house, with their collision. Everything is
    /// placed at <see cref="Origin"/>, the world position of the maps' south-west corner, so collision covers the tiles
    /// where they are drawn, like imported maps' tile colliders. Created objects and assets are owned and destroyed with
    /// <see cref="Dispose"/>.
    /// </summary>
    public sealed class PixelWorldScenery : IDisposable
    {
        public Vector2 Origin { get; }

        private readonly WorldMaps _maps;
        private readonly Transform _parent;
        private readonly List<UnityEngine.Object> _owned = new();

        public PixelWorldScenery(WorldMaps maps, Vector2 origin, Transform parent)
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

        /// <summary>The tile tops, colored by the ground shader from the material map.</summary>
        public void CreateGround(GroundMaterialMap materials, IReadOnlyList<GroundMaterialColors> colors, Material groundMaterial)
        {
            if (materials.Width != _maps.Width * GroundMaterialMap.CellsPerTile
                || materials.Height != _maps.Height * GroundMaterialMap.CellsPerTile)
                throw new ArgumentException("The material map must cover the world maps.", nameof(materials));

            var fills = new Vector4[GroundMaterialMap.MaterialCount];
            var rims = new Vector4[GroundMaterialMap.MaterialCount];
            var defined = new bool[GroundMaterialMap.MaterialCount];
            foreach (var entry in colors)
            {
                var index = (int)entry.material;
                if (defined[index]) throw new ArgumentException($"Ground material {entry.material} has two colors.", nameof(colors));
                defined[index] = true;
                fills[index] = ShaderColor(entry.color);
                rims[index] = ShaderColor(entry.rim);
            }

            var missing = Array.IndexOf(defined, false);
            if (missing >= 0) throw new ArgumentException($"Ground material {(GroundMaterial)missing} has no color.", nameof(colors));

            var map = materials.CreateTexture();
            var material = new Material(groundMaterial);
            material.SetTexture("_MaterialMap", map);
            material.SetVectorArray("_MaterialColors", fills);
            material.SetVectorArray("_MaterialRims", rims);
            var mesh = TerrainMeshBuilder.BuildGround(_maps);
            _owned.Add(map);
            _owned.Add(material);
            _owned.Add(mesh);
            Create("Ground", mesh, material, null);
        }

        /// <summary>
        /// The south-facing cliff faces, drawn with a cliff sheet (top face on the left half, body face on the right),
        /// and the collision along every level change.
        /// </summary>
        public void CreateCliffs(Texture2D cliffTiles, Material terrainMaterial)
        {
            var material = new Material(terrainMaterial) { mainTexture = cliffTiles };
            var mesh = TerrainMeshBuilder.BuildCliffs(_maps, new Rect(0, 0, 0.5f, 1), new Rect(0.5f, 0, 0.5f, 1));
            _owned.Add(material);
            _owned.Add(mesh);
            var cliffs = Create("Cliffs", mesh, material, null);
            AddCliffEdges(cliffs);
        }

        public void CreateTrees(IEnumerable<Vector2Int> tiles, VulcanusObjectAsset tree, Vector2Int groundPixel, TreeProxy proxy,
            Material hybridMaterial)
        {
            var sprite = ComposeObjectSprite(tree, groundPixel);
            var properties = new MaterialPropertyBlock();
            foreach (var tile in tiles)
            {
                var ground = Origin + tile + new Vector2(0.5f, 0.5f);
                var root = new GameObject("Tree");
                root.transform.SetParent(_parent, false);
                root.transform.position = ground;
                // A tree blocks its whole tile.
                root.AddComponent<BoxCollider2D>().size = Vector2.one;
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                var renderer = visual.GetComponent<SpriteRenderer>();
                renderer.sprite = sprite;
                visual.GetComponent<UprightSprite>().Bind(_maps, hybridMaterial, Origin);
                renderer.GetPropertyBlock(properties);
                properties.SetVector("_ProxyCenter", new Vector4(ground.x, ground.y, _maps.LevelAt(tile.x, tile.y) + proxy.canopyCenter));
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

        /// <summary>
        /// Edges between neighbouring tiles at different levels and around the map. Without ramps a character stays on
        /// the level it stands on and inside the world.
        /// </summary>
        private void AddCliffEdges(GameObject terrain)
        {
            int LevelOrOutside(int x, int y) =>
                x < 0 || y < 0 || x >= _maps.Width || y >= _maps.Height ? int.MinValue : _maps.LevelAt(x, y);

            void AddRun(Vector2 start, Vector2 end) =>
                terrain.AddComponent<EdgeCollider2D>().points = new[] { start, end };

            // Horizontal edges below row y, merged along x.
            for (var y = 0; y <= _maps.Height; y++)
            {
                var runStart = -1;
                for (var x = 0; x <= _maps.Width; x++)
                {
                    var edge = x < _maps.Width && LevelOrOutside(x, y - 1) != LevelOrOutside(x, y);
                    if (edge && runStart < 0) runStart = x;
                    if (edge || runStart < 0) continue;
                    AddRun(new Vector2(runStart, y), new Vector2(x, y));
                    runStart = -1;
                }
            }

            // Vertical edges left of column x, merged along y.
            for (var x = 0; x <= _maps.Width; x++)
            {
                var runStart = -1;
                for (var y = 0; y <= _maps.Height; y++)
                {
                    var edge = y < _maps.Height && LevelOrOutside(x - 1, y) != LevelOrOutside(x, y);
                    if (edge && runStart < 0) runStart = y;
                    if (edge || runStart < 0) continue;
                    AddRun(new Vector2(x, runStart), new Vector2(x, y));
                    runStart = -1;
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
            const int size = PixelWorldCamera.PixelsPerUnit;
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

        /// <summary>Colors in vector arrays are not converted to the project's color space like color properties are.</summary>
        private static Vector4 ShaderColor(Color color) =>
            QualitySettings.activeColorSpace == ColorSpace.Linear ? color.linear : color;

        private static TileSource TileSource(VulcanusTilesetAsset tileset, int index)
        {
            if (!tileset.TryGetTile(index, out var tile) || !tile.sprite)
                throw new InvalidOperationException($"Tileset '{tileset.TilesetId}' has no sprite for tile {index}.");
            var rect = tile.sprite.textureRect;
            return new TileSource(tile.sprite.texture, new RectInt((int)rect.x, (int)rect.y, (int)rect.width, (int)rect.height));
        }
    }
}
