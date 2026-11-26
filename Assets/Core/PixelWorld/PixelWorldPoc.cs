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
    /// Proof of concept: generates a world from noise maps, builds its terrain, places upright props and a walker
    /// moved with WASD, and keeps the camera on the walker.
    /// </summary>
    public sealed class PixelWorldPoc : MonoBehaviour
    {
        [Inject] private WorldMapGenerator _generator;

        [SerializeField] private PixelWorldCamera pixelCamera;

        [SerializeField] private WorldGenerationSettings generation = new()
        {
            seed = 1, width = 96, height = 96, levels = 4, hillSize = 28,
            pathCellSize = 14, pathWidth = 0.08f, patchSize = 6, patchAmount = 0.15f,
        };

        [Header("Tiles")]
        [SerializeField] private VulcanusTilesetAsset tileset;
        [SerializeField] private int[] grassTiles = { 50, 112, 144 };
        [SerializeField] private int[] dirtTiles = { 16 };
        [Tooltip("Readable cliff tiles in palette colors: the top tile on the left, the body tile on the right.")]
        [SerializeField] private Texture2D cliffTiles;

        [Header("Look")]
        [Tooltip("Readable palette: one ramp per row, shades from dark to light.")]
        [SerializeField] private Texture2D palette;
        [Tooltip("Material with the PixelWorld/RampTerrain shader; textures are assigned at runtime.")]
        [SerializeField] private Material terrainMaterial;
        [Tooltip("How far, in tiles, a shadow reaches per level of height. South-east by default, from a north-west sun.")]
        [SerializeField] private Vector2 shadowPerLevel = new(0.5f, -0.5f);

        [Header("Sprites")]
        [Tooltip("Material with the PixelWorld/RampSprite shader.")]
        [SerializeField] private Material spriteMaterial;
        [SerializeField] private MemaoAnimationLibrary walkerAnimations;
        [Tooltip("Walker speed in tiles per second.")]
        [SerializeField, Min(0.1f)] private float walkerSpeed = 4;
        [Tooltip("Readable 16 PPU prop textures; each stands on its bottom edge.")]
        [SerializeField] private Texture2D[] props = Array.Empty<Texture2D>();
        [SerializeField, Min(0)] private int propCount = 24;

        private Transform _walker;
        private PixelWorldLook _look;
        private readonly List<UnityEngine.Object> _owned = new();
        private Material _material;
        private Texture2D _atlas;
        private Texture2D _shadows;

        private void Start()
        {
            if (!pixelCamera || !tileset || !cliffTiles || !palette || !terrainMaterial || !spriteMaterial || !walkerAnimations
                || props.Any(prop => !prop))
                throw new InvalidOperationException("The pixel world proof of concept needs its camera, tiles, palette, materials, animations and props.");

            var maps = _generator.Generate(generation);
            var colors = new PixelPalette(palette);
            var sources = grassTiles.Concat(dirtTiles).Select(TileSource)
                .Append(new TileSource(cliffTiles, new RectInt(0, 0, 16, 16)))
                .Append(new TileSource(cliffTiles, new RectInt(16, 0, 16, 16)))
                .ToArray();
            _atlas = TerrainAtlasBuilder.Build(colors, sources, out var rects);
            var uvs = new TerrainTileUvs(
                rects[..grassTiles.Length],
                rects[grassTiles.Length..(grassTiles.Length + dirtTiles.Length)],
                rects[^2], rects[^1]);
            _shadows = TerrainShadowBaker.Bake(maps, shadowPerLevel);
            _look = new PixelWorldLook(colors, _shadows, shadowPerLevel);

            _material = new Material(terrainMaterial);
            _material.SetTexture("_IndexMap", _atlas);

            var terrain = new GameObject("Generated terrain", typeof(MeshFilter), typeof(MeshRenderer));
            terrain.GetComponent<MeshFilter>().sharedMesh = TerrainMeshBuilder.Build(maps, uvs);
            terrain.GetComponent<MeshRenderer>().sharedMaterial = _material;

            var center = new Vector2(maps.Width, maps.Height) * 0.5f;
            PlaceProps(maps, center);
            _walker = CreateWalker(maps, center);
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
            _look?.Dispose();
            Destroy(_material);
            Destroy(_atlas);
            Destroy(_shadows);
            foreach (var owned in _owned) Destroy(owned);
        }

        private Transform CreateWalker(WorldMaps maps, Vector2 position)
        {
            var root = new GameObject("Walker", typeof(PocWalker));
            root.transform.position = position;
            var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(Animator), typeof(AnimancerComponent), typeof(UprightSprite));
            visual.transform.SetParent(root.transform, false);
            var animancer = visual.GetComponent<AnimancerComponent>();
            root.GetComponent<PocWalker>().Bind(animancer, walkerAnimations, walkerSpeed);
            animancer.Evaluate(); // shows the first idle frame before the sprite is bound
            visual.GetComponent<UprightSprite>().Bind(maps, _look, spriteMaterial);
            return root.transform;
        }

        /// <summary>Scatters props around the center, each on its own tile.</summary>
        private void PlaceProps(WorldMaps maps, Vector2 center)
        {
            if (props.Length == 0) return;
            var sprites = props.Select(texture =>
            {
                var sprite = Sprite.Create(texture, new Rect(0, 0, texture.width, texture.height), new Vector2(0.5f, 0),
                    PixelWorldCamera.PixelsPerUnit, 0, SpriteMeshType.FullRect);
                _owned.Add(sprite);
                return sprite;
            }).ToArray();

            var random = new System.Random(generation.seed);
            var used = new HashSet<Vector2Int>();
            for (var i = 0; i < propCount; i++)
            {
                var tile = Vector2Int.FloorToInt(center + new Vector2(random.Next(-20, 21), random.Next(-12, 13)));
                if (tile.x < 0 || tile.y < 0 || tile.x >= maps.Width || tile.y >= maps.Height || !used.Add(tile)) continue;
                var root = new GameObject("Prop");
                root.transform.position = new Vector3(tile.x + 0.5f, tile.y + 0.5f, 0);
                var visual = new GameObject("Visual", typeof(SpriteRenderer), typeof(UprightSprite));
                visual.transform.SetParent(root.transform, false);
                visual.GetComponent<SpriteRenderer>().sprite = sprites[random.Next(sprites.Length)];
                visual.GetComponent<UprightSprite>().Bind(maps, _look, spriteMaterial);
            }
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
