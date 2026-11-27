using System;
using System.Collections.Generic;
using System.Linq;
using Animancer;
using Character.Animations;
using Core.Tile.Vulcanus;
using UnityEngine;
using VContainer;

namespace Core.PixelWorld
{
    /// <summary>
    /// Proof of concept: generates a world from noise maps, builds its terrain, places upright props, hybrid trees and a
    /// walker moved with WASD, and keeps the camera on the walker.
    /// </summary>
    public sealed class PixelWorldPoc : MonoBehaviour
    {
        [Inject] private WorldMapGenerator _generator;

        [SerializeField] private PixelWorldCamera pixelCamera;

        [Tooltip("An imported Vulcanus island to preview. With no island selected, runs the noise and tree demo.")]
        [SerializeField] private PixelIsland island;

        [SerializeField] private WorldGenerationSettings generation = new()
        {
            seed = 1, width = 96, height = 96, levels = 4, hillSize = 28,
            pathCellSize = 14, pathWidth = 0.08f, patchSize = 6, patchAmount = 0.15f,
        };

        [Header("Tiles")]
        [SerializeField] private VulcanusTilesetAsset tileset;
        [SerializeField] private int[] grassTiles = { 50, 112, 144 };
        [SerializeField] private int[] dirtTiles = { 16 };
        [Tooltip("Readable cliff tiles: the top tile on the left, the body tile on the right.")]
        [SerializeField] private Texture2D cliffTiles;

        [Header("Look")]
        [Tooltip("Material with the PixelWorld/Terrain shader; the atlas is assigned at runtime.")]
        [SerializeField] private Material terrainMaterial;
        [Tooltip("How far, in tiles, a shadow reaches per level of height. Slightly north by default, from a sun almost overhead and a little in front.")]
        [SerializeField] private Vector2 shadowPerLevel = new(0f, 0.3f);
        [Tooltip("Color multiplier for faces turned away from the sun.")]
        [SerializeField] private Color awayTint = new(0.72f, 0.72f, 0.9f);
        [Tooltip("Color multiplier for anything inside a cast shadow.")]
        [SerializeField] private Color shadowTint = new(0.52f, 0.55f, 0.8f);

        [Header("Sprites")]
        [Tooltip("Material with the PixelWorld/Sprite shader.")]
        [SerializeField] private Material spriteMaterial;
        [SerializeField] private MemaoAnimationLibrary walkerAnimations;
        [Tooltip("Walker speed in tiles per second.")]
        [SerializeField, Min(0.1f)] private float walkerSpeed = 4;
        [Tooltip("Readable 16 PPU prop textures; each stands on its bottom edge.")]
        [SerializeField] private Texture2D[] props = Array.Empty<Texture2D>();
        [SerializeField, Min(0)] private int propCount = 12;

        [Header("Trees")]
        [Tooltip("Material with the PixelWorld/HybridSprite shader.")]
        [SerializeField] private Material hybridMaterial;
        [Tooltip("Vulcanus object whose tiles form the tree sprite.")]
        [SerializeField] private VulcanusObjectAsset tree;
        [Tooltip("Pixel of the tree sprite, from its lower-left corner, that stands on the ground (the trunk base).")]
        [SerializeField] private Vector2Int treeGroundPixel = new(16, 16);
        [SerializeField] private TreeProxy treeProxy = new()
        {
            trunkRadius = 0.15f, trunkHeight = 1, canopyRadius = 0.75f, canopyCenter = 2.9f, canopyHalfHeight = 2.15f,
        };
        [SerializeField, Min(0)] private int treeCount = 30;

        [Header("House")]
        [Tooltip("Readable building kit sheet in the standard 16 px kit layout.")]
        [SerializeField] private Texture2D houseKit;
        [Tooltip("Material with the PixelWorld/Lit shader.")]
        [SerializeField] private Material houseMaterial;
        [SerializeField] private HouseSpec house = new()
        {
            origin = new Vector2Int(45, 50), width = 6, depth = 5, wallRows = 3, doorColumn = 3, windowColumns = new[] { 1, 4 },
        };

        private Transform _walker;
        private readonly List<UnityEngine.Object> _owned = new();
        private Material _material;
        private Texture2D _atlas;
        private PixelWorldLook _look;

        private void Start()
        {
            if (!pixelCamera || !terrainMaterial || !spriteMaterial || !walkerAnimations)
                throw new InvalidOperationException("The pixel world preview needs its camera, terrain and sprite materials, and walker animations.");

            if (island)
            {
                PreviewIsland();
                return;
            }

            if (!tileset || !cliffTiles || !hybridMaterial || !tree || !houseKit || !houseMaterial || props.Any(prop => !prop))
                throw new InvalidOperationException("The noise and tree demo needs its tiles, hybrid material, tree and props.");

            var maps = _generator.Generate(generation);
            var sources = grassTiles.Concat(dirtTiles).Select(TileSource)
                .Append(new TileSource(cliffTiles, new RectInt(0, 0, 16, 16)))
                .Append(new TileSource(cliffTiles, new RectInt(16, 0, 16, 16)))
                .ToArray();
            _atlas = TerrainAtlasBuilder.Build(sources, out var rects);
            var uvs = new TerrainTileUvs(
                new Dictionary<WorldGround, Rect[]>
                {
                    [WorldGround.Grass] = rects[..grassTiles.Length],
                    [WorldGround.Dirt] = rects[grassTiles.Length..(grassTiles.Length + dirtTiles.Length)],
                },
                rects[^2], rects[^1]);

            // Trees go into the occluder field before the shadows are baked.
            var center = new Vector2(maps.Width, maps.Height) * 0.5f;
            var random = new System.Random(generation.seed);
            var used = new HashSet<Vector2Int>();
            var houseLevel = FlattenHouseGround(maps, used);
            var treeTiles = PickTiles(maps, center, random, used, treeCount);
            var propTiles = PickTiles(maps, center, random, used, propCount);
            var occluders = new OccluderField(maps);
            foreach (var tile in treeTiles) occluders.AddTree(tile + new Vector2(0.5f, 0.5f), treeProxy);
            occluders.AddHouse(house, houseLevel);
            _look = new PixelWorldLook(maps, occluders, shadowPerLevel, awayTint, shadowTint);
            CreateTerrain(maps, uvs);

            PlaceProps(maps, propTiles, random);
            PlaceTrees(maps, treeTiles);
            CreateHouse(houseLevel);
            _walker = CreateWalker(maps, center);
        }

        private void PreviewIsland()
        {
            var maps = island.CreateMaps();
            var trees = island.Trees;
            if (trees.Count > 0 && (!tileset || !tree || !hybridMaterial || tree.WidthTiles > 2 || tree.HeightTiles > 6 ||
                treeGroundPixel != new Vector2Int(16, 16)))
                throw new InvalidOperationException("Island trees need the preview pine layout and its tileset and material.");
            var swatchColors = new Color32[]
            {
                new(222, 197, 137, 255), // Sand
                new(54, 111, 133, 255),  // Water
                new(106, 166, 119, 255), // Grass
                new(135, 140, 143, 255), // Rock
            };
            const int size = PixelWorldCamera.PixelsPerUnit;
            var stripWidth = size * swatchColors.Length;
            var swatches = new Texture2D(stripWidth, size, TextureFormat.RGBA32, false);
            _owned.Add(swatches);
            var colors = new Color32[stripWidth * size];
            for (var i = 0; i < colors.Length; i++) colors[i] = swatchColors[i % stripWidth / size];
            swatches.SetPixels32(colors);
            swatches.Apply();

            var sources = Enumerable.Range(0, swatchColors.Length)
                .Select(i => new TileSource(swatches, new RectInt(i * size, 0, size, size))).ToList();
            var raisedCoast = island.ArrivalElevation > 1;
            if (raisedCoast)
            {
                if (!cliffTiles) throw new InvalidOperationException("The raised island preview needs its cliff tiles.");
                sources.Add(new TileSource(cliffTiles, new RectInt(0, 0, size, size)));
                sources.Add(new TileSource(cliffTiles, new RectInt(size, 0, size, size)));
            }
            _atlas = TerrainAtlasBuilder.Build(sources, out var rects);
            var uvs = new TerrainTileUvs(new Dictionary<WorldGround, Rect[]>
            {
                [WorldGround.Sand] = new[] { rects[0] },
                [WorldGround.Water] = new[] { rects[1] },
                [WorldGround.Grass] = new[] { rects[2] },
                [WorldGround.Rock] = new[] { rects[3] },
            }, raisedCoast ? rects[^2] : rects[0], raisedCoast ? rects[^1] : rects[0]);
            var camera = pixelCamera.GetComponent<UnityEngine.Camera>();
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = swatchColors[1];
            var occluders = new OccluderField(maps);
            foreach (var tile in trees) occluders.AddTree(tile + new Vector2(0.5f, 0.5f), treeProxy);
            _look = new PixelWorldLook(maps, occluders, shadowPerLevel, awayTint, shadowTint);
            CreateTerrain(maps, uvs);
            if (trees.Count > 0) PlaceTrees(maps, trees);
            _walker = CreateWalker(maps, island.ArrivalCenter, island);
        }

        private void CreateTerrain(WorldMaps maps, TerrainTileUvs uvs)
        {
            _material = new Material(terrainMaterial) { mainTexture = _atlas };
            var terrain = new GameObject("Generated terrain", typeof(MeshFilter), typeof(MeshRenderer));
            var mesh = TerrainMeshBuilder.Build(maps, uvs);
            _owned.Add(mesh);
            terrain.GetComponent<MeshFilter>().sharedMesh = mesh;
            terrain.GetComponent<MeshRenderer>().sharedMaterial = _material;
        }

        private void LateUpdate()
        {
            // Follow the walker's snapped ground point so it stays still on screen while the world moves in texels.
            if (_walker)
                pixelCamera.Focus = (Vector2)Vector2Int.RoundToInt(_walker.position * PixelWorldCamera.PixelsPerUnit)
                                    / PixelWorldCamera.PixelsPerUnit;
        }

        private void OnDestroy()
        {
            Destroy(_material);
            Destroy(_atlas);
            _look?.Dispose();
            foreach (var owned in _owned) Destroy(owned);
        }

        private Transform CreateWalker(WorldMaps maps, Vector2 position, PixelIsland source = null)
        {
            var root = new GameObject("Walker", typeof(PocWalker));
            root.transform.position = position;
            var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(Animator), typeof(AnimancerComponent), typeof(UprightSprite));
            visual.transform.SetParent(root.transform, false);
            var animancer = visual.GetComponent<AnimancerComponent>();
            root.GetComponent<PocWalker>().Bind(animancer, walkerAnimations, walkerSpeed, source ? maps : null, source ? source.Trees : null);
            animancer.Evaluate(); // shows the first idle frame before the sprite is bound
            visual.GetComponent<UprightSprite>().Bind(maps, spriteMaterial);
            return root.transform;
        }

        /// <summary>
        /// Levels the house footprint and a one-tile margin to the level under its center and reserves those tiles.
        /// </summary>
        private int FlattenHouseGround(WorldMaps maps, HashSet<Vector2Int> used)
        {
            house.Validate();
            var footprint = house.Footprint;
            var level = maps.LevelAt(footprint.x + footprint.width / 2, footprint.y + footprint.height / 2);
            for (var y = footprint.yMin - 1; y <= footprint.yMax; y++)
            for (var x = footprint.xMin - 1; x <= footprint.xMax; x++)
            {
                if (x < 0 || y < 0 || x >= maps.Width || y >= maps.Height)
                    throw new InvalidOperationException("The house must stand inside the world with a margin.");
                maps.Levels[maps.Index(x, y)] = level;
                used.Add(new Vector2Int(x, y));
            }

            return level;
        }

        private void CreateHouse(int level)
        {
            var texture = HouseBuilder.ComposeTexture(houseKit, house);
            var mesh = HouseBuilder.BuildMesh(house, level, texture);
            _owned.Add(texture);
            _owned.Add(mesh);
            var houseObject = new GameObject("House", typeof(MeshFilter), typeof(MeshRenderer));
            houseObject.GetComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = houseObject.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = houseMaterial;
            var properties = new MaterialPropertyBlock();
            properties.SetTexture("_MainTex", texture);
            renderer.SetPropertyBlock(properties);
        }

        /// <summary>Picks up to <paramref name="count"/> unused tiles around the center.</summary>
        private static List<Vector2Int> PickTiles(WorldMaps maps, Vector2 center, System.Random random,
            HashSet<Vector2Int> used, int count)
        {
            var tiles = new List<Vector2Int>();
            for (var i = 0; i < count; i++)
            {
                var tile = Vector2Int.FloorToInt(center + new Vector2(random.Next(-20, 21), random.Next(-12, 13)));
                if (tile.x < 0 || tile.y < 0 || tile.x >= maps.Width || tile.y >= maps.Height || !used.Add(tile)) continue;
                tiles.Add(tile);
            }

            return tiles;
        }

        private void PlaceProps(WorldMaps maps, List<Vector2Int> tiles, System.Random random)
        {
            if (props.Length == 0) return;
            var sprites = props.Select(texture =>
            {
                var sprite = Sprite.Create(texture, new Rect(0, 0, texture.width, texture.height), new Vector2(0.5f, 0),
                    PixelWorldCamera.PixelsPerUnit, 0, SpriteMeshType.FullRect);
                _owned.Add(sprite);
                return sprite;
            }).ToArray();

            foreach (var tile in tiles)
            {
                var root = new GameObject("Prop");
                root.transform.position = new Vector3(tile.x + 0.5f, tile.y + 0.5f, 0);
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                visual.GetComponent<SpriteRenderer>().sprite = sprites[random.Next(sprites.Length)];
                visual.GetComponent<UprightSprite>().Bind(maps, spriteMaterial);
            }
        }

        /// <summary>Trees: an upright sprite composed from the Vulcanus object, shaded from the volume of its proxy.</summary>
        private void PlaceTrees(WorldMaps maps, IReadOnlyList<Vector2Int> tiles)
        {
            var sprite = ComposeObjectSprite(tree, treeGroundPixel);
            var properties = new MaterialPropertyBlock();
            foreach (var tile in tiles)
            {
                var ground = tile + new Vector2(0.5f, 0.5f);
                var root = new GameObject("Tree");
                root.transform.position = ground;
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                var renderer = visual.GetComponent<SpriteRenderer>();
                renderer.sprite = sprite;
                visual.GetComponent<UprightSprite>().Bind(maps, hybridMaterial);
                renderer.GetPropertyBlock(properties);
                properties.SetVector("_ProxyCenter", new Vector4(ground.x, ground.y, maps.LevelAt(tile.x, tile.y) + treeProxy.canopyCenter));
                properties.SetVector("_ProxyRadii", new Vector4(treeProxy.canopyRadius, treeProxy.canopyHalfHeight));
                renderer.SetPropertyBlock(properties);
            }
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
                var tile = TileSource(part.tileIndex);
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

        private TileSource TileSource(int index)
        {
            if (!tileset.TryGetTile(index, out var tile) || !tile.sprite)
                throw new InvalidOperationException($"Tileset '{tileset.TilesetId}' has no sprite for tile {index}.");
            var rect = tile.sprite.textureRect;
            return new TileSource(tile.sprite.texture, new RectInt((int)rect.x, (int)rect.y, (int)rect.width, (int)rect.height));
        }
    }
}
